const { SlashCommandBuilder } = require('discord.js');

module.exports = {
	name: 'realname',
	description: 'Identifies the possible real names of a given search query',
	usage: '<nickname/username/Discord tag/Discord id/uuid>',
	example: 'realname Captain_Sisko',
	getSlashCommandBuilder: () => new SlashCommandBuilder()
		.setName(module.exports.name)
		.setDescription(module.exports.description)
		.addStringOption(option =>
			option.setName('player')
				.setDescription('Enter a Username, Discord Tag, Discord ID, or UUID')
				.setRequired(true)),
	args: true,
	guildOnly: true,
	staffOnly: true,
	async execute(interaction, depend) {

		const {
			config,
			discord_lib: Discord,
			log,
			sql_pool: pool,
			player_util,
			redis_client,
		} = depend;


		const search = interaction.options.getString('player');

		await interaction.deferReply();

		// step 1: try to get uuid from discord tags or perfect username match
		const uuid = await player_util.get_uuid(search, pool, log);
		if(uuid === null) {
			// step 2: nickname prefix search
			let uuids = [];
			try {
				const res = await pool.query('SELECT nick, uuid FROM nicky');
				for (let item of res.rows) {
					const nick = item['nick'].replace(/§[0-9A-FK-ORa-fk-or]/g, '').replace(/&[0-9A-FK-ORa-fk-or]/g, ''); // strip color codes
					if(nick.toLowerCase().startsWith(search.toLowerCase())) uuids.push(item['uuid']);
				}
			} catch (err) {
				log.error(err);
			}
			if(uuids.length === 0) {
				await interaction.editReply({embeds: [new Discord.EmbedBuilder()
					.setColor(config.color.fail)
					.setDescription(`\n❌ **Could not find player by \`${search}\`.`
                + ' Please use a nickname, Minecraft username, Minecraft UUID, Discord tag, or Discord user id**')]});
			} else {
				await show_results(interaction, uuids, player_util, pool, redis_client, search, config, log, Discord);
			}
		} else {
			await show_results(interaction, [uuid], player_util, pool, redis_client, search, config, log, Discord);
		}
	}
};

async function show_results(interaction, uuids, player_util, pool, redis_client, search, config, log, Discord) {
	let embed = new Discord.EmbedBuilder()
		.setColor(config.color.success)
		.setTitle('Nickname Search')
		.setDescription(`Players matching ${search}`);

	// show up to the first 3 matches
	for (let i = 0; i < Math.min(uuids.length, 3); i++) {
		const player_data = await player_util.get_player_info(uuids[i], pool, redis_client, log);
		if(player_data === null) continue;
		if(i > 0) embed.addFields({name: '​', value: '​'});
		embed.addFields({name: player_data['username'], value: 'Nickname: ' + player_data['nick']})
			.addFields({name: 'Online (Minecraft)', value: player_data['online'] ? 'Yes' : 'No', inline: true})
			.addFields({name: 'Muted', value: player_data['muted'] ? 'Yes' : 'No', inline: true})
			.addFields({name: 'Banned', value: player_data['banned'] ? 'Yes' : 'No', inline: true});
	}

	if(uuids.length > 3) {
		embed.addFields({name: '​', value: '​'})
			.addFields({name: 'Note', value: `There were ${uuids.length} matches, but only the top 3 are shown.`});
	}

	await interaction.editReply({embeds: [embed]});
}
