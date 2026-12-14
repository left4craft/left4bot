const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

const display = {
	online: { square: '🟩', title: 'is online', color: 0x4CAF50 },
	degraded: { square: '🟨', title: 'has degraded performance', color: 0xF2C94C },
	severe: { square: '🟧', title: 'has severe lag', color: 0xF2994A },
	maintenance: { square: '🟦', title: 'is under maintenance', color: 0x4285F4 },
	offline: { square: '🟥', title: 'is offline', color: 0xD65A49 },
	unknown: { square: '⬜', title: 'status is unknown', color: 0x9099A2 }
};

module.exports = {
	name: 'status',
	description: 'Get server status information',
	usage: '',
	example: 'status',
	getSlashCommandBuilder: () => new SlashCommandBuilder()
		.setName(module.exports.name)
		.setDescription(module.exports.description),
	args: false,
	cooldown: 60,
	guildOnly: true,
	adminOnly: false,
	async execute(interaction, { config, refreshStatus }) {
		await interaction.deferReply();
		const snapshot = await refreshStatus();
		if (!snapshot) {
			return interaction.editReply(`Current server status is unavailable. Check ${config.status_page} for updates.`);
		}

		const { at, proxy, servers } = snapshot;
		const { title, color } = display[proxy.state];
		const description = [];
		if (proxy.players !== undefined && ['online', 'degraded', 'severe'].includes(proxy.state)) {
			const count = proxy.players;
			description.push(`**${count}** ${count === 1 ? 'player is' : 'players are'} online at **${config.ip}**.`);
			if (count) description.push(`Chat with players in <#${config.chat_bridge_chan_id}>.`);
		}
		description.push('Use `/subscribe status` for notifications.',
			`View full system status at [${config.status_page_pretty}](${config.status_page}).`);

		const embed = new EmbedBuilder()
			.setTitle(`${config.name} ${title}`)
			.setURL(config.status_page)
			.setColor(color)
			.setDescription(description.join('\n\n'))
			.setFooter({ text: 'Last checked by Left4Status' })
			.setTimestamp(at);

		for (const { name, state, players, tps, mspt } of servers) {
			const info = [`**Status:** \`${state}\``];
			if (players !== undefined) info.push(`**Players:** \`${players}\``);
			if (tps !== undefined) info.push(`**TPS:** \`${tps}\``);
			if (mspt !== undefined) info.push(`**MSPT:** \`${mspt}\``);
			embed.addFields({ name: `${display[state].square} ${name}`, value: info.join('\n'), inline: true });
		}
		return interaction.editReply({ embeds: [embed] });
	}
};
