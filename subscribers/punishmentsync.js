const { no_mentions } = require('../util/chat.js');

module.exports = {
	channels: ['minecraft.punish'],

	async execute(channel, message, depend) {

		const {
			config,
			discord_client: client,
			log,
			sql_pool: pool,
		} = depend;

		const guild = client.guilds.cache.get(config.guild_id);
		const muted = config.special_ranks['muted'];

		// step 1: get list of punished discord ids.
		// discord_users.uuid is a native uuid, litebans stores dashed varchar:
		// compare as text. discordid is bigint, so cast to text to keep
		// precision (JS numbers can't hold snowflakes).
		const query = `
			SELECT discordid::text AS discordid FROM discord_users WHERE uuid::text IN (
				SELECT uuid FROM litebans_mutes
					WHERE (until < 1 OR until > (extract(epoch from now()) * 1000)::bigint) AND active = B'1'
				UNION
				SELECT uuid FROM litebans_bans
					WHERE (until < 1 OR until > (extract(epoch from now()) * 1000)::bigint) AND active = B'1'
			)`;

		let ids = [];
		try {
			const res = await pool.query(query);
			res.rows.forEach(e => ids.push(e.discordid));
		} catch (err) {
			log.error(err);
			// bail rather than treat a query failure as "nobody is punished",
			// which would unmute everyone
			return;
		}

		guild.members.fetch().then(members => {
			members.forEach(member => {
				if (ids.includes(member.id) && member.roles.cache.get(muted) === undefined) {
					log.console('Muted ' + member.id);
					member.roles.set([muted]);

					const muted_chan = client.channels.fetch(config.muted_channel_id);
					muted_chan.then(chan => {
						chan.send(`<@${member.id}>, you have been muted in Discord because of an in-game punishment.`);
					});
				} else if (!ids.includes(member.id) && member.roles.cache.get(muted) !== undefined) {
					member.roles.remove([muted]);

					const muted_chan = client.channels.fetch(config.muted_channel_id);
					muted_chan.then(chan => {
						chan.send({
							content: `${member.displayName}'s punishment has expired.`,
							allowedMentions: no_mentions
						});
					});

					const support_chan = client.channels.fetch(config.support_channel_id);
					support_chan.then(chan => {
						chan.send(`<@${member.id}>, your punishment has expired, so you have been unmuted from the Discord server. You will need to rejoin the Minecraft server to regain your Discord rank.`);
					});
				}
			});
		});
	}
};
