const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const { discord_chat } = require('../util/chat');
const subscriber = require('../subscribers/chat');

const build = (role, name, content = 'hi') => discord_chat({
	author: { tag: 'rosie' },
	member: { id: '1', displayName: name, roles: { highest: { name: role } } }
}, content, config.rank_colors);

test('Discord names and roles are sent plain, and literal in the prefix', () => {
	const chat = build('Patron', '&4&lOwner §cR&D&');
	assert.equal(chat.discord_role, 'Patron');
	assert.equal(chat.discord_name, '&4&lOwner cR&D&');
	assert.equal(chat.discord_prefix, '&#7289DA[Discord&cPatron&#7289DA]&r &&4&&lOwner cR&&D&& &#7289DA&l»&r ');
	assert.match(build('R&4', 'Rosie').discord_prefix, /\[Discord&7R&&4&#7289DA\]/);
});

test('Discord messages reach the game on one line without color or format', () => {
	const chat = build('User', 'Rosie', 'one \n two §4red');
	assert.equal(chat.content, 'one two 4red');
	assert.equal(chat.color, false);
	assert.equal(chat.format, false);
});

test('messages from the game never ping anyone', async () => {
	const sent = [];
	// Every send fails too, which must not stop the next one.
	const channel = {
		send: async options => {
			sent.push(options);
			throw new Error('Discord said no');
		}
	};
	const depend = {
		config,
		discord_client: { channels: { fetch: async () => channel } },
		log: { console() {}, warn() {} },
		webhook: channel
	};
	const ping = '<@1> <@&2> @everyone';
	const messages = [
		{ type: 'chat', nick: ping },
		{ type: 'pm', from_name: ping, to_name: ping },
		{ type: 'afk', name: ping, afk: true },
		{ type: 'afk', name: ping },
		{ type: 'join', name: ping },
		{ type: 'leave', name: ping },
		{ type: 'welcome', name: ping },
		{ type: 'broadcast' },
		{ type: 'raw' }
	].map(message => JSON.stringify({ content_stripped: ping, ...message }));
	for (const message of [...messages, ping]) {
		await subscriber.execute('minecraft.chat', message, depend);
	}
	await new Promise(setImmediate);
	assert.equal(sent.length, 20);
	for (const options of sent) {
		assert.match(options.content, /<@1>/);
		assert.deepEqual(options.allowedMentions, { parse: [] });
	}
});
