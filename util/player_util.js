/**
 * Player lookups against PlanetScale Postgres.
 *
 * Schema notes the queries depend on:
 *  - discord_users.uuid is a native `uuid` column and discord_users.discordid
 *    is `bigint`; litebans_* / nicky store uuids as dashed varchar(36), so
 *    discord_users.uuid must be cast ::text when compared or returned.
 *  - litebans `active` is bit(1), not an integer: compare against B'1'.
 *  - litebans `until` is epoch milliseconds; 0/negative means permanent.
 */

const EPOCH_MS = '(extract(epoch from now()) * 1000)::bigint';

// discordid is bigint: a non-numeric parameter would make the cast fail
// server-side, so anything non-numeric is mapped to the impossible id 0.
const as_discord_id = (input) => /^\d+$/.test(input) ? input : '0';

/*
Resolves a Minecraft username, uuid, Discord id, or Discord mention to a uuid.
Returns the uuid string, or null if nothing matched.
*/
exports.get_uuid = async (input, pool, log) => {
	input = input.trim();

	try {
		// step 1: exact username match
		let res = await pool.query('SELECT uuid FROM litebans_history WHERE name = $1 LIMIT 1', [input]);
		if (res.rows[0] !== undefined) return res.rows[0].uuid;

		// step 2: exact discord id match
		res = await pool.query('SELECT uuid::text AS uuid FROM discord_users WHERE discordid = $1', [as_discord_id(input)]);
		if (res.rows[0] !== undefined) return res.rows[0].uuid;

		// step 3: exact uuid match
		res = await pool.query('SELECT uuid FROM litebans_history WHERE uuid = $1 LIMIT 1', [input]);
		if (res.rows[0] !== undefined) return res.rows[0].uuid;

		// step 4: discord mention (<@id> or <@!id>)
		let mention = input.slice(2, -1);
		if (mention.startsWith('!')) mention = mention.slice(1);

		res = await pool.query('SELECT uuid::text AS uuid FROM discord_users WHERE discordid = $1', [as_discord_id(mention)]);
		if (res.rows[0] !== undefined) return res.rows[0].uuid;

		return null;
	} catch (err) {
		log.error(err);
		return null;
	}
};

/*
Returns the user's info in an object with the following format:

{
    username: string
    online: boolean
    muted: boolean
    banned: boolean
    history_url: string
    nick: string|null
}

if user not found, returns null
*/
exports.get_player_info = async (uuid, pool, redis_client, log) => {
	try {
		// step 1: get most recent username
		const name_res = await pool.query('SELECT name FROM litebans_history WHERE uuid = $1 ORDER BY date DESC LIMIT 1', [uuid]);
		if (name_res.rows[0] === undefined) return null;

		// step 2: get online status
		let online = false;
		const players = JSON.parse(await redis_client.get('minecraft.players') || '[]');
		for (const player of players) {
			if (player.uuid === uuid) online = true;
		}

		// step 3: get muted / banned status
		const muted_res = await pool.query(
			`SELECT reason FROM litebans_mutes WHERE uuid = $1 AND (until < 1 OR until > ${EPOCH_MS}) AND active = B'1' LIMIT 1`, [uuid]);
		const banned_res = await pool.query(
			`SELECT reason FROM litebans_bans WHERE uuid = $1 AND (until < 1 OR until > ${EPOCH_MS}) AND active = B'1' LIMIT 1`, [uuid]);

		const nick_res = await pool.query('SELECT nick FROM nicky WHERE uuid = $1', [uuid]);

		return {
			username: name_res.rows[0].name,
			online: online,
			muted: muted_res.rows[0] !== undefined,
			banned: banned_res.rows[0] !== undefined,
			history_url: require('../config.js').litebans_base_url + uuid,
			nick: nick_res.rows[0] === undefined ? null : nick_res.rows[0].nick.replace(/§[0-9A-FK-ORa-fk-or]/g, '').replace(/&[0-9A-FK-ORa-fk-or]/g, '') // strip color codes
		};
	} catch (err) {
		log.error(err);
		return null;
	}
};
