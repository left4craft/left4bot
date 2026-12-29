const { no_mentions } = require('../util/chat.js');

module.exports = {
	channels: ['minecraft.chat'],
	async execute(channel, message, depend) {
		const {
			config,
			discord_client: client,
			log,
			webhook,
		} = depend;

		const minecraft_chat = await client.channels.fetch(config.chat_bridge_chan_id);
		const admin_chat = await client.channels.fetch(config.admin_chan_id);
		const ssonly = await client.channels.fetch(config.socialspy_chan_id);

		// Player text must never ping anyone. One channel failing doesn't stop the others.
		const deliver = (chan, options) => chan.send({ ...options, allowedMentions: no_mentions })
			.catch(e => log.warn(e));
		const send = (chan, content) => deliver(chan, { content });

		const sendToBoth = async (content) => {
			await send(minecraft_chat, content);
			await send(admin_chat, content);
		};

		const strip = (content) => {
			if (!content) return '';
			return content
				.replace(/@(everyone|here)/gmi, '@\u200b$1')
				.replace(/(§|&)[0-9A-FK-ORa-fk-or]/g, '')
				.replace(/&#[0-9A-Fa-f]{6}/g, '');
		};

		// "[user] Nick" -> "[User] Nick"; the backend sends the LuckPerms group
		// name, which is stored lowercase
		const capitalize_rank = (name) => name.replace(/^\[([a-z])/, (m, c) => '[' + c.toUpperCase());

		try {
			// console.log(message);
			message = JSON.parse(message);
			let clean_content = strip(message.content_stripped);

			switch (message.type) {
			case 'chat':
				log.console(`[CHAT IN] ${message.name}: ${clean_content}`);
				deliver(webhook, {
					// crafatar.com shut down; mc-heads takes dashed uuids too
					avatarURL: 'https://mc-heads.net/avatar/' + message.uuid,
					content: clean_content,
					username: capitalize_rank(strip(message.webhook_name))
				});
				send(admin_chat, `[MC] **${strip(message.nick)}** said: \`${clean_content.replace(/`/g, '\\`')}\``);
				break;

			case 'pm':
				log.console(`[PM] ${message.from_name} -> ${message.to_name}: ${clean_content}`);
				send(admin_chat, `[MC:PM] **${message.from_name}** said to **${message.to_name}**: \`${clean_content.replace(/`/g, '\\`')}\``);
				send(ssonly, `**${message.from_name}** to **${message.to_name}** » \`${clean_content.replace(/`/g, '\\`')}\``);
				break;

			case 'afk':
				if (message.afk == true) {
					log.console(`[CHAT IN] ${message.name} is now AFK`);
					sendToBoth(`:exclamation: ${message.name} is now AFK`);
				} else {
					log.console(`[CHAT IN] ${message.name} is no longer AFK`);
					sendToBoth(`:exclamation: ${message.name} is no longer AFK`);
				}
				break;

			case 'join':
				log.console(`[CHAT IN] ${message.name} joined`);
				sendToBoth(`<:plus:429331570625871873> **${message.name} joined**`);
				break;

			case 'leave':
				log.console(`[CHAT IN] ${message.name} left`);
				sendToBoth(`<:minus:429331570583797790> **${message.name} left**`);
				break;

			case 'welcome':
				log.console(`[CHAT IN] ${message.name} joined ${config.name} for the first time!`);
				sendToBoth(`<:l4c:429327878879182849> :tada: **${message.name} joined ${config.name} for the first time!**`);
				break;

			case 'broadcast':
				log.console(`[CHAT IN] ${clean_content}`);
				sendToBoth(`:exclamation: **${clean_content}**`);
				break;

			case 'discord_chat':
				break;

			default:
				log.console(`[CHAT IN] ${clean_content}`);
				sendToBoth(clean_content);
			}

		} catch (e) {
			log.warn(`[RAW?] ${message}`);
			log.warn(e);
			sendToBoth(message);
		}

	}
};
