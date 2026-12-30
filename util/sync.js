const crypto = require('crypto');

// 9 random bytes -> exactly 12 base64url characters (no padding); url-safe
// so the code is easy to type as a Minecraft command argument
const random_code = () => crypto.randomBytes(9).toString('base64url');

// All codes share one Redis key, so two changes at once would lose one
let last = Promise.resolve();
const in_turn = work => last = last.catch(() => {}).then(work);

exports.create_code = (redis_client, id) => in_turn(async () => {
	const code = random_code();
	let codes = JSON.parse(await redis_client.get('discord.synccodes') || '{}');
	codes[id] = { code: code, expires: Date.now() + 30 * 60 * 1000 };
	await redis_client.set('discord.synccodes', JSON.stringify(codes));
	return code;
});

exports.sync_message = async (redis_client, interaction) => {
	await interaction.deferReply({ ephemeral: true });

	const code = await exports.create_code(redis_client, interaction.member.id);
	await interaction.editReply('Go in-game and type `/discord ' + code + '` to sync your account.\n'
		+ 'This code expires in 30 minutes. Your previous codes are now invalid.');
};

exports.expire_tokens = (redis_client) => in_turn(async () => {
	let codes = JSON.parse(await redis_client.get('discord.synccodes') || '{}');

	let expired = [];
	for (let id in codes) {
		if (codes[id]['expires'] < Date.now()) expired.push(id);
	}
	for (let id of expired) {
		delete codes[id];
	}
	await redis_client.set('discord.synccodes', JSON.stringify(codes));
});
