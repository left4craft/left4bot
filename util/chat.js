exports.no_mentions = { parse: [] };

// Minecraft still formats text after a section sign, so those can't be escaped
const plain = (text) => text.replace(/§/g, '');

// "&&" is a literal ampersand in game
const literal = (text) => plain(text).replace(/&/g, '&&');

/*
Builds the minecraft.chat payload for a Discord message.
*/
exports.discord_chat = (message, content, rank_colors) => {
	const role = message.member.roles.highest.name;
	const name = message.member.displayName;

	return {
		type: 'discord_chat',
		discord_username: message.author.tag,
		timestamp: new Date().getTime(),
		discord_role: plain(role),
		discord_name: plain(name),
		// Older Left4Chat versions only read this
		discord_prefix: `&#7289DA[Discord${rank_colors[role.toLowerCase()] ?? '&7'}${literal(role)}&#7289DA]&r ${literal(name)} &#7289DA&l»&r `,
		discord_id: message.member.id,
		// One line, so the server log's chat marker covers the whole message
		content: plain(content).replace(/\s*\n\s*/g, ' '),
		attachments: message.attachments,
		color: false,
		format: false
	};
};
