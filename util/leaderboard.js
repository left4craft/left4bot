const {
	ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, RESTJSONErrorCodes, escapeMarkdown
} = require('discord.js');
const { no_mentions } = require('./chat.js');

// Which message to edit, so a restart doesn't post another one
const key = 'minecraft.leaderboard';

const vote = new ActionRowBuilder().addComponents(
	new ButtonBuilder().setURL('https://l4c.link/vote').setLabel('Vote').setStyle(ButtonStyle.Link)
);

const days = (n) => n === 1 ? '1 day' : `${n} days`;
const entry = (name, n) => `${escapeMarkdown(name)}, ${days(n)}`;

async function render(sql_pool) {
	const { rows: top } = await sql_pool.query(
		'SELECT name, streak FROM streaks WHERE streak > 0 AND until > now() ORDER BY streak DESC, name LIMIT 10'
	);
	const { rows: [record] } = await sql_pool.query(
		'SELECT name, best FROM streaks WHERE best > 0 ORDER BY best DESC, name LIMIT 1'
	);
	const lines = top.map((row, i) => `${i + 1}. ${entry(row.name, row.streak)}`);
	if (record) lines.push(`\nRecord: ${entry(record.name, record.best)}`);
	return lines.join('\n').trim();
}

/*
Keeps one Discord message with the longest voting streaks up to date.
*/
function createLeaderboard({ config, discord_client: client, log, redis_client, sql_pool }) {
	let shown, id;

	async function refresh() {
		const text = await render(sql_pool);
		if (!text || text === shown) return;

		const channel = await client.channels.fetch(config.leaderboard_chan_id);
		const message = {
			embeds: [new EmbedBuilder().setColor(config.color.success).setTitle('Voting streaks').setDescription(text)],
			components: [vote],
			allowedMentions: no_mentions
		};
		id ??= await redis_client.get(key);
		const edited = id && await channel.messages.edit(id, message).catch(error => {
			if (error.code !== RESTJSONErrorCodes.UnknownMessage) throw error;
		});
		if (!edited) id = (await channel.send(message)).id;
		await redis_client.set(key, id);
		shown = text;
	}

	// While Redis is down its commands wait, so refreshes would pile up and each post a message.
	let pending;
	return () => pending ??= refresh()
		.catch(error => log.warn(`Voting leaderboard not updated: ${error.message}`))
		.finally(() => { pending = undefined; });
}

module.exports = { createLeaderboard };
