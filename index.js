/**
 * @name left4bot
 * @author eartharoid, Captain_Sisko
 * @license MIT
 */

require('dotenv').config();
const fs = require('fs');
const emojis = require('./emojis.json');
const emoji = require('node-emoji');
const Discord = require('discord.js');
const client = new Discord.Client({
	intents: [
		Discord.GatewayIntentBits.Guilds,
		Discord.GatewayIntentBits.DirectMessages,
		Discord.GatewayIntentBits.GuildMessages,
		Discord.GatewayIntentBits.GuildMembers,
		Discord.GatewayIntentBits.MessageContent
	],
	partials: [Discord.Partials.Channel]
});

const redis = require('redis');
const mc_util = require('minecraft-server-util');

const config = require('./config.js');
const player_util = require('./util/player_util.js');
const sync = require('./util/sync.js');

const Logger = require('leekslazylogger');
const log = new Logger({
	name: config.name,
	maxAge: 3,
	debug: config.debug
});

client.commands = new Discord.Collection();
const cooldowns = new Discord.Collection();

const chat_bridge = new Discord.WebhookClient({ id: config.chat_webhook_id, token: process.env.CHAT_WEBHOOK_TOKEN });

const redis_options = {
	socket: {
		host: process.env.REDIS_HOST,
		port: parseInt(process.env.REDIS_PORT, 10)
	},
	password: process.env.REDIS_PASS || undefined
};
const redis_client = redis.createClient(redis_options);
const redis_subscriber = redis.createClient(redis_options);

const { Pool } = require('pg');
const sql_pool = new Pool({
	host: process.env.DB_HOST,
	port: parseInt(process.env.DB_PORT, 10),
	user: process.env.DB_USER,
	password: process.env.DB_PASSWORD,
	database: process.env.DB_NAME,
	// PlanetScale requires TLS; the cert chains to a public CA so the
	// default Node trust store verifies it.
	ssl: { rejectUnauthorized: true },
	max: 5
});

sql_pool.on('error', (error) => {
	log.error(error);
});

// object that can be passed to various commands and subscribers so they don't need to be re-declared every time
const dependencies = {
	fs: fs,
	discord_client: client,
	discord_lib: Discord,
	log: log,
	config: config,
	chat_bridge: chat_bridge,
	redis_client: redis_client,
	sql_pool: sql_pool,
	player_util: player_util,
	fetch: fetch,
	minecraft_server_util: mc_util,
	webhook: chat_bridge
};

redis_client.on('error', (error) => {
	log.error(error);
});

redis_subscriber.on('error', (error) => {
	log.error(error);
});

client.once('clientReady', async () => {
	log.success('Connected to Discord API');
	log.success(`Logged in as ${client.user.tag}`);

	const commands = fs.readdirSync('./commands').filter(file => file.endsWith('.js'));

	for (const file of commands) {
		const command = require(`./commands/${file}`);
		client.commands.set(command.name, command);
		log.console(`[CMD] > Loaded '/${command.name}' command`);
	}

	log.info(`Finished loading ${commands.length} commands`);

	const subscriber_files = fs.readdirSync('./subscribers').filter(file => file.endsWith('.js'));
	var subscribe_channels = [];
	var subscribers = [];

	for (const file of subscriber_files) {
		const sub = require(`./subscribers/${file}`);
		subscribers.push(sub);
		log.console(`[SUB] > Loaded '${sub.channels}' subscriber`);
	}
	log.info(`Finished loading ${subscriber_files.length} subscribers`);

	for (const subscriber of subscribers) {
		for (const channel of subscriber.channels) {
			subscribe_channels.push(channel);
		}
	}

	let channels_set = new Set(subscribe_channels);

	// node-redis v6 attaches the listener per subscription (message first, channel second)
	for (let channel of channels_set) {
		await redis_subscriber.subscribe(channel, (message, chan) => {
			for (const subscriber of subscribers) {
				if (subscriber.channels.includes(chan)) {
					Promise.resolve(subscriber.execute(chan, message, dependencies)).catch(e => log.error(e));
				}
			}
		});
	}

	log.console(log.f(`[SUB] > Subscribed to ${subscribe_channels.length} channels: &9${subscribe_channels.join(', ')}`));

	if (config.log_general) {
		const chan = await client.channels.fetch(config.log_chan_id);
		chan.send({
			embeds: [
				new Discord.EmbedBuilder()
					.setColor(config.color.success)
					.setTitle('Started')
					.setDescription(`✅ **»** Started successfully with **${commands.length} commands** and **${subscribe_channels.length} subscribers** loaded.`)
					.setFooter({ text: config.name, iconURL: client.user.avatarURL() })
					.setTimestamp()
			]
		});
	}

	const updatePresence = () => {
		let num = Math.floor(Math.random() * config.activities.length);
		client.user.setActivity(config.activities[num]);
	};

	updatePresence();
	setInterval(() => {
		updatePresence();
	}, 15000);

	const updateStatusInfo = async () => {
		log.info(`Pinging ${config.ip}`);
		const cat = await client.channels.fetch(config.status_cat_id);
		mc_util.status(config.ip, config.port)
			.then((res) => {
				const online = res.players.online;
				const status = `online with ${online} ${online === 1 ? 'player' : 'players'}`;
				log.console(log.f(`${config.name} is &a${status}`)); // log status - online

				if (cat.name !== status) { // only if it is different
					cat.setName(status);
					log.info('Status has changed, updating status category');
					client.user.setStatus('online'); // green status
				}
			})
			.catch(() => {
				log.console(`${config.name} is &coffline`);

				cat.setName('server is offline (!status)'); // cat name
				client.user.setStatus('dnd'); // red status
			});

	};

	updateStatusInfo();
	setInterval(() => {
		updateStatusInfo();
	}, config.status_update_interval * 1000);

	redis_client.publish('minecraft.punish', 'update').catch(e => log.error(e));
	setInterval(() => {
		redis_client.publish('minecraft.punish', 'update').catch(e => log.error(e));
	}, config.update_punishment_interval * 1000);

	sync.expire_tokens(redis_client).catch(e => log.error(e));
	setInterval(() => {
		sync.expire_tokens(redis_client).catch(e => log.error(e));
	}, config.code_expire_interval * 1000);

});

client.on('interactionCreate', async interaction => {
	// handle button inputs
	if (interaction.isButton()) {
		if (interaction.customId === 'sync') {
			await sync.sync_message(redis_client, interaction);
		}
		return;
	}

	// handle chat inputs
	if (!interaction.isChatInputCommand()) return;
	const command = client.commands.get(interaction.commandName);
	if (!command) {
		await interaction.reply('Error: Command not found.');
		return;
	}

	if (command.guildOnly && interaction.guild === null) {
		await interaction.reply('Sorry, this command can only be used in a server.');
		return;
	}

	// @TODO improve permissions
	if ((command.permission && !interaction.memberPermissions.has(command.permission)) || (command.staffOnly === true && !interaction.member.roles.cache.some(r => config.staff_ranks.includes(r.name.toLowerCase()))) || (command.adminOnly === true && !interaction.member.roles.cache.some(r => config.admin_roles.includes(r.name.toLowerCase())))) {
		await interaction.reply({
			embeds: [new Discord.EmbedBuilder()
				.setColor(config.color.fail)
				.setDescription(`\n❌ **You do not have permission to use the \`${command.name}\` command.**`)]
		});
		return;
	}

	if (!cooldowns.has(command.name)) {
		cooldowns.set(command.name, new Discord.Collection());
	}

	const now = Date.now();
	const timestamps = cooldowns.get(command.name);
	const cooldownAmount = (command.cooldown || config.cooldown) * 1000;

	if (timestamps.has(interaction.member.id)) {
		const expirationTime = timestamps.get(interaction.member.id) + cooldownAmount;

		if (now < expirationTime) {
			const timeLeft = (expirationTime - now) / 1000;
			log.console(`${interaction.member.displayName} attempted to use the '${command.name}' command before the cooldown was over`);
			await interaction.reply({
				embeds: [new Discord.EmbedBuilder()
					.setColor(config.color.fail)
					.setDescription(`❌ **Please do not spam commands.**\nWait ${timeLeft.toFixed(1)} second(s) before reusing the \`${command.name}\` command.`)]
			});
			return;
		}
	}

	timestamps.set(interaction.member.id, now);
	setTimeout(() => timestamps.delete(interaction.member.id), cooldownAmount);

	try {
		log.console(`${interaction.member.displayName} used the '${command.name}' command`);
		await command.execute(interaction, dependencies);
	} catch (error) {
		log.error(`An error occurred whilst executing the '${command.name}' command`);
		log.error(error);
		if (interaction.replied) {
			await interaction.followUp(`❌ An error occurred whilst executing the \`${command.name}\` command.\nThis issue has been reported.`);
		} else {
			await interaction.reply(`❌ An error occurred whilst executing the \`${command.name}\` command.\nThis issue has been reported.`);
		}
	}

});

client.on('messageCreate', async message => {
	if (message.author.bot && (message.author.id !== '836714577474617346')) return;

	const is_linked_channel = message.channel.id === config.chat_bridge_chan_id || message.channel.id === config.admin_chan_id;
	if (is_linked_channel) {
		if (message.content.length > 256) {
			message.reply('your chat message was not sent because the length is >256');
		} else if (message.content.toLowerCase() === 'list') {
			log.console(`${message.author.tag} listed online players`);

			let text = '';
			try {
				const response = await redis_client.get('minecraft.players');
				let players = JSON.parse(response || '[]');
				let player_count = Object.keys(players).length;
				let player_names = players.map(player => player.username);

				switch (player_count) {
				case 0:
					text = 'No players online';
					break;
				case 1:
					text = `There is **${player_count}** player online: \`${player_names.join(', ')}\``;
					break;
				default:
					text = `There are **${player_count}** players online: \`${player_names.join(', ')}\``;
					break;
				}

			} catch (e) {
				log.warn('Could not parse minecraft.players!');
				log.error(e);
				text = 'Failed to parse minecraft.players';
			}

			message.channel.send(text);
			message.delete();
		} else {
			const role = message.member.roles.highest.name;
			const name = message.member.displayName;
			let content = emoji
				.unemojify(message.cleanContent) // replace standard/unicode emojis
				.replace(/<a?(:\S*:)\d{18}>/gm, '$1') // replace custom emoji with their names
				.replace(/:([_a-zA-Z0-9]*):/gm, ($_, $1) => emojis[$1] || $_); // replace some emoji names with other text

			redis_client.publish('minecraft.chat', JSON.stringify({
				type: 'discord_chat',
				discord_username: message.author.tag,
				timestamp: new Date().getTime(),
				discord_prefix: `&#7289DA[Discord${config.rank_colors[role.toLowerCase()]}${role}&#7289DA]&r ${name} &#7289DA&l»&r `,
				discord_id: message.member.id,
				content: content,
				attachments: message.attachments,

				// @TODO Check if rank sufficient to use color and format
				color: true,
				format: true
			})).catch(e => log.error(e));

			log.console(`[CHAT OUT] [${role}] ${name}: ${content}`);

			if (message.channel.id === config.admin_chan_id) {
				chat_bridge.send({
					content: content,
					avatarURL: message.author.displayAvatarURL(),
					username: name
				});
			} else {
				const admin = await client.channels.fetch(config.admin_chan_id);
				admin.send(`[DSC] **${name}** said: \`${content.replace(/`/g, '\\`')}\``);
			}

		}
	} else if (message.channel.id === config.count_chan_id && message.author.id !== client.user.id) {
		if (
			/^\d+!$/.test(message.content.trim()) && // match "123!"
			message.member.roles.cache.some(r => config.admin_roles.includes(r.name.toLowerCase())) // is admin
		) {
			let this_num = parseInt(message.content);
			await redis_client.set('minecraft.countinggame', JSON.stringify({ 'last_num': this_num, 'last_author': message.author.id }));
			return message.react('✅');
		}

		let last_num = 0;
		let last_author = 0;

		try {
			const response = JSON.parse(await redis_client.get('minecraft.countinggame'));
			last_num = response['last_num'];
			last_author = response['last_author'];
		} catch (e) {
			log.warn('Could not parse minecraft.countinggame');
			log.error(e);
		}

		let this_num = parseInt(message.content.split(' ')[0]);
		if (isNaN(this_num) || this_num !== last_num + 1 || last_author === message.author.id) {
			message.delete();
			return;
		} else {
			await redis_client.set('minecraft.countinggame', JSON.stringify({ 'last_num': this_num, 'last_author': message.author.id }));

			if (Math.random() < 0.08) {
				message.reply('You just won $25 in game for counting ' + String(this_num));
				const uuid = await player_util.get_uuid(message.author.id, sql_pool, log);
				if (uuid != null) {
					redis_client.publish('minecraft.console.survival.in', `eco give ${uuid} 25`).catch(e => log.error(e));
				}
			} else if (Math.random() < 0.02) {
				message.reply('You just won $50 in game for counting ' + String(this_num));
				const uuid = await player_util.get_uuid(message.author.id, sql_pool, log);
				if (uuid != null) {
					redis_client.publish('minecraft.console.survival.in', `eco give ${uuid} 50`).catch(e => log.error(e));
				}
			} else if (Math.random() < 0.01) {
				message.reply('You just won a normal crate key in game for counting ' + String(this_num));
				const uuid = await player_util.get_uuid(message.author.id, sql_pool, log);
				if (uuid != null) {
					redis_client.publish('minecraft.console.hub.in', `givecosmetic ${message.member.displayName} 1 0`).catch(e => log.error(e));
				}
			}
		}
	}
});

client.rest.on('rateLimited', limit => {
	log.warn('Rate-limited!');
	log.debug(limit);
});

client.on('error', error => {
	log.warn('Potential error detected\n(likely Discord API connection issue)\n');
	log.error(`Client error:\n${error}`);
});
client.on('warn', (e) => log.warn(e));

client.on('debug', (e) => log.debug(e));

process.on('unhandledRejection', error => {
	log.warn('An error was not caught');
	log.error(`Uncaught error: \n${error.stack}`);
});
process.on('beforeExit', (code) => {
	log.console(log.f('&6Disconnected from Discord API'));
	log.console(`Exiting (${code})`);
});

async function main() {
	// node-redis v6 requires an explicit connect before any command
	await redis_client.connect();
	await redis_subscriber.connect();
	log.success('Connected to Redis');

	await client.login(process.env.DISCORD_BOT_TOKEN);
}

main().catch(error => {
	log.error(error);
	process.exit(1);
});
