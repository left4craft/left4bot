const {
	ActionRowBuilder, ButtonBuilder, ButtonStyle, CannotSendMessagesToThisUserErrorCodes, DiscordAPIError, MessageFlags
} = require('discord.js');
const { create_code } = require('./sync.js');

const MINUTE = 60000;
const off_text = 'Voting streak reminders off.';
const on_text = 'Voting streak reminders on.';
const down_text = 'Voting streaks are down right now. Try again soon.';

const turn_off = new ButtonBuilder().setCustomId('reminders_off').setLabel('Turn off').setStyle(ButtonStyle.Secondary);
const vote = new ButtonBuilder().setURL('https://l4c.link/vote').setLabel('Vote').setStyle(ButtonStyle.Link);
const buttons = (...list) => [new ActionRowBuilder().addComponents(...list)];

// The vote day, which starts at 08:00 UTC. A streak also ends at 08:00, so this is the last day to save it.
const today = 'floor((extract(epoch FROM now()) - 8 * 3600) / 86400)::integer';
// $1 is who to try again although today is already claimed
const due = `l.discordid = r.discord_id AND s.uuid = l.uuid AND r.state = 'on' AND s.streak > 0
	AND s.until > now() AND s.until <= now() + interval '8 hours'
	AND (r.reminded_for IS DISTINCT FROM ${today} OR r.discord_id = ANY($1::bigint[]))`;

// The check runs just after the 8 hours begin, so 7h 59m is still 8h
const time_left = (minutes) => minutes < 60 ? `${Math.max(1, minutes)}m` : `${Math.floor((minutes + 5) / 60)}h`;

// So a late answer to one request can't undo the next. JavaScript has no microseconds
const same_request = 'date_trunc(\'milliseconds\', asked_at) = $3';

const reason = (error) => error.message || error.code;

/*
Voting streak reminders by DM, for players who asked. Everything is in the streak_reminders table, which the proxy also
writes, so every change checks that the state is still what was read.
*/
function createReminders({ discord_client: client, log, redis_client, sql_pool }) {
	// Pressed the button, until Discord stops taking private replies to it
	const asking = new Map();
	// Discord didn't answer, so the reminder may have arrived: when it was first sent
	const unsure = new Map();

	const query = (text, values) => sql_pool.query({ text, values, query_timeout: 10000 });

	// Discord drops a second message with the same nonce, but only for a few minutes. One try can take a minute.
	function retrying() {
		for (const [id, since] of unsure) if (Date.now() - since > 2 * MINUTE) unsure.delete(id);
		return [...unsure.keys()];
	}

	/*
	Sends what claim() returns. After a failure, release() is told whether Discord refused it, so it can't have arrived.
	Returns false if Discord can't DM this player, which turns their reminders off.
	*/
	async function send(id, state, asked_at, claim, release) {
		let message;
		try {
			// "force" always asks Discord, so if Discord is down this fails before anything is claimed
			const dm = await client.users.createDM(id, { force: true });
			message = await claim();
			if (message) await dm.send({ ...message, enforceNonce: true });
		} catch (error) {
			if (CannotSendMessagesToThisUserErrorCodes.includes(error.code)) {
				// "epoch" is how the proxy knows to tell a player who asked in game
				const { rowCount } = await query(`UPDATE streak_reminders SET state = 'off', asked_at = 'epoch'
					WHERE discord_id = $1 AND state = $2 AND ${same_request}`,
				[id, message ? 'on' : state, asked_at]);
				return !rowCount; // they have asked again since, and that request gets its own answer
			}
			const refused = error instanceof DiscordAPIError;
			if (message) await release(refused);
			if (!refused) throw error;
			log.warn(`Voting reminder not sent: ${reason(error)}`);
		}
		return true;
	}

	async function confirm({ discord_id: id, asked_at }) {
		const reachable = await send(id, 'asked', asked_at, async () => {
			const { rows: [row] } = await query(
				`UPDATE streak_reminders SET state = 'on' WHERE discord_id = $1 AND state = 'asked'
				AND ${same_request.replace('$3', '$2')} RETURNING asked_at`, [id, asked_at]);
			return row && {
				content: on_text,
				components: buttons(turn_off),
				nonce: `${BigInt(id).toString(36)}-${row.asked_at.getTime().toString(36)}`
			};
		}, async refused => {
			if (refused) await query(`UPDATE streak_reminders SET state = 'asked'
				WHERE discord_id = $1 AND state = 'on' AND ${same_request.replace('$3', '$2')}`, [id, asked_at]);
		});
		const interaction = asking.get(id);
		if (reachable || !interaction) return;
		asking.delete(id);
		await interaction.followUp({ content: 'Couldn\'t DM you on Discord.', flags: MessageFlags.Ephemeral });
	}

	async function remind({ discord_id: id, asked_at }) {
		const since = unsure.get(id);
		const started = Date.now();
		await send(id, 'on', asked_at, async () => {
			const { rows: [row] } = await query(`UPDATE streak_reminders r SET reminded_for = ${today}
				FROM discord_users l, streaks s WHERE ${due} AND r.discord_id = $2 AND ${same_request}
				RETURNING r.reminded_for AS day, s.streak, floor(extract(epoch FROM s.until - now()) / 60)::integer AS minutes`,
			[retrying(), id, asked_at]).catch(error => {
				unsure.set(id, since ?? started); // the database may still finish this
				throw error;
			});
			unsure.delete(id);
			return row && {
				content: `Your ${row.streak}-day voting streak ends in ${time_left(row.minutes)}.`,
				components: buttons(vote, turn_off),
				nonce: `${id}-${row.day}`
			};
		}, async refused => {
			if (refused && !since) await query('UPDATE streak_reminders SET reminded_for = NULL WHERE discord_id = $1', [id]);
			else unsure.set(id, since ?? started);
		});
	}

	async function check() {
		for (const [id, { createdTimestamp }] of asking) {
			if (Date.now() - createdTimestamp > 15 * MINUTE) asking.delete(id);
		}
		await query(`UPDATE streak_reminders r SET state = 'off'
			WHERE (state = 'on' OR state = 'asked' AND asked_at < now() - interval '30 minutes')
			AND NOT EXISTS (SELECT FROM discord_users l WHERE l.discordid = r.discord_id)`);

		const asked = await query(`SELECT r.discord_id, r.asked_at FROM streak_reminders r
			JOIN discord_users l ON l.discordid = r.discord_id WHERE r.state = 'asked'`);
		for (const row of asked.rows) await confirm(row);

		const ending = await query(`SELECT r.discord_id, r.asked_at FROM streak_reminders r, discord_users l, streaks s WHERE ${due}`,
			[retrying()]);
		for (const row of ending.rows) await remind(row);
	}

	let running, failed;
	const run = () => running ??= check()
		.then(() => { failed = false; }, error => {
			// Once, not every minute, while the database is down or the table is missing
			if (!failed) log.warn(`Voting reminders not checked: ${reason(error)}`);
			failed = true;
		})
		.finally(() => { running = undefined; });

	// In a DM there is no interaction.member
	async function press(interaction) {
		const id = interaction.user.id;
		const reply = content => interaction.followUp({ content, flags: MessageFlags.Ephemeral });
		try {
			await interaction.deferUpdate();
			if (interaction.customId === 'reminders_off') {
				await query('UPDATE streak_reminders SET state = \'off\' WHERE discord_id = $1', [id]);
				await interaction.editReply({ content: off_text, components: [] });
				return;
			}

			const { rowCount: was_on } = await query(`UPDATE streak_reminders r SET state = 'off'
				FROM discord_users l WHERE l.discordid = r.discord_id AND r.discord_id = $1 AND r.state = 'on'`, [id]);
			if (was_on) {
				await reply(off_text);
				return;
			}

			// Not if the minute check or another press just turned them on, as that sends the DM
			const { rows: [row] } = await query(`INSERT INTO streak_reminders AS r (discord_id, state, asked_at)
				VALUES ($1, 'asked', now()) ON CONFLICT (discord_id) DO UPDATE SET state = 'asked', asked_at = now()
				WHERE r.state <> 'on' OR NOT EXISTS (SELECT FROM discord_users l WHERE l.discordid = r.discord_id)
				RETURNING r.discord_id, r.asked_at,
					EXISTS (SELECT FROM discord_users l WHERE l.discordid = r.discord_id) AS linked`, [id]);
			asking.set(id, interaction);
			if (!row) return;
			if (row.linked) await confirm(row).catch(async error => {
				// Discord didn't answer. They are on, or the next check turns them on
				const { rowCount: still_on } = await query(
					'SELECT FROM streak_reminders WHERE discord_id = $1 AND state <> \'off\'', [id]);
				if (!still_on) throw error;
				log.warn(`Voting reminders button failed: ${reason(error)}`);
				await reply(on_text);
			});
			else await reply(`Type \`/discord ${await create_code(redis_client, id)}\` in game.`);
		} catch (error) {
			log.warn(`Voting reminders button failed: ${reason(error)}`);
			await reply(down_text).catch(() => {});
		}
	}

	return { press, run };
}

module.exports = { createReminders };
