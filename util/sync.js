const crypto = require('crypto');

// 9 random bytes -> exactly 12 base64url characters (no padding); url-safe
// so the code is easy to type as a Minecraft command argument
const random_code = () => crypto.randomBytes(9).toString('base64url');

exports.sync_message = async (redis_client, interaction) => {
	const code = random_code();

	await interaction.deferReply({ ephemeral: true });

	let codes = JSON.parse(await redis_client.get('discord.synccodes') || '{}');
	codes[interaction.member.id] = { code: code, expires: Date.now() + 30 * 60 * 1000 };
	await redis_client.set('discord.synccodes', JSON.stringify(codes));
	await interaction.editReply('Go in-game and type `/discord ' + code + '` to sync your account.\n'
		+ 'This code expires in 30 minutes. Your previous codes are now invalid.');
};

exports.expire_tokens = async (redis_client) => {
	let codes = JSON.parse(await redis_client.get('discord.synccodes') || '{}');

	let expired = [];
	for (let id in codes) {
		if (codes[id]['expires'] < Date.now()) expired.push(id);
	}
	for (let id of expired) {
		delete codes[id];
	}
	await redis_client.set('discord.synccodes', JSON.stringify(codes));
};
