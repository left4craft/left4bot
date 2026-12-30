const test = require('node:test');
const assert = require('node:assert/strict');
const { Client, SnowflakeUtil } = require('discord.js');
const { Pool } = require('pg');
const config = require('../config');
const { createReminders } = require('../util/reminders');
const sync = require('../util/sync');
const welcome = require('../commands/welcome');

const rosie = '900000000000000001';
const alex = '900000000000000002';
const uuid = id => `00000000-0000-0000-0000-000000000${id.slice(-3)}`;

const turn_off = { type: 2, custom_id: 'reminders_off', label: 'Turn off', style: 2 };
const vote = { type: 2, url: 'https://l4c.link/vote', label: 'Vote', style: 5 };
const shown = message => message.components[0].components.map(button => {
	const { emoji, ...rest } = button;
	assert.equal(emoji, undefined);
	return rest;
});

/*
A bot with the real discord.js, whose requests end here. discord.dms holds the messages players got, and discord.tries counts
the attempts, as Discord drops repeats.
*/
function start(sql_pool, discord = { tries: 0, dms: [], replies: [], edits: [], nonces: new Map() }) {
	const warnings = [];
	const codes = new Map();
	const answer = (status, body) => Response.json(body, { status });
	const client = new Client({
		intents: [],
		rest: {
			makeRequest: async (url, { method, body }) => {
				const path = new URL(url).pathname.replace('/api/v10', '');
				const data = body && JSON.parse(body);
				const failure = await discord.fail?.(path, data);
				if (failure instanceof Error) throw failure;
				if (failure) return answer(403, { code: failure, message: `Discord ${failure}` });

				if (path === '/users/@me/channels') {
					return answer(200, { id: `7${data.recipient_id}`, type: 1, recipients: [{ id: data.recipient_id, username: 'player' }] });
				}
				if (path.endsWith('/callback')) {
					assert.equal(data.type, 6); // answered before any database work
					return new Response(null, { status: 204 });
				}
				const message = { id: String(discord.dms.length + 1), channel_id: '1', ...data };
				if (path.startsWith('/webhooks/')) {
					(method === 'PATCH' ? discord.edits : discord.replies).push(data);
					return answer(200, message);
				}
				const to = path.match(/^\/channels\/7(\d+)\/messages$/)[1];
				assert.equal(data.enforce_nonce, true);
				assert.ok(data.nonce.length <= 25, data.nonce);
				discord.tries++;
				if (!discord.nonces.has(data.nonce)) {
					discord.nonces.set(data.nonce, message);
					discord.dms.push({ to, ...data });
				}
				if (discord.lost?.()) throw new Error('socket hang up');
				return answer(200, discord.nonces.get(data.nonce));
			}
		}
	});
	client.rest.setToken('token');
	const reminders = createReminders({
		discord_client: client,
		log: { warn: line => warnings.push(line) },
		redis_client: { get: async key => codes.get(key) ?? null, set: async (key, value) => codes.set(key, value) },
		sql_pool
	});

	let press;
	client.on('interactionCreate', interaction => {
		assert.ok(interaction.isButton());
		assert.equal(interaction.member === null, interaction.customId === 'reminders_off');
		press = reminders.press(interaction);
	});
	const click = (customId, id) => {
		const user = { id, username: 'player' };
		client.actions.InteractionCreate.handle({
			id: SnowflakeUtil.generate().toString(), application_id: '2', token: 'token', type: 3, version: 1,
			entitlements: [], app_permissions: '0', authorizing_integration_owners: {},
			data: { custom_id: customId, component_type: 2 }, message: { id: '3', channel_id: '4' },
			...(customId === 'reminders_off' ? { user } : { guild_id: '5', member: { user, roles: [], permissions: '0' } })
		});
		return press;
	};
	return { ...reminders, click, codes, discord, warnings };
}

test('the welcome message has the button beside "Sync Minecraft Account"', async () => {
	const sent = [];
	const channel = { send: async message => sent.push(message) };
	await welcome.execute({
		client: { channels: { fetch: async () => channel }, user: { avatarURL: () => undefined } },
		channel,
		deferReply: async () => {},
		editReply: async () => {},
		member: { displayName: 'Alex' },
		user: { avatarURL: () => undefined }
	}, { config, discord_lib: require('discord.js') });
	const row = sent.find(message => message.components).components[0].toJSON();
	assert.deepEqual(row.components.map(button => [button.custom_id, button.label]),
		[['sync', 'Sync Minecraft Account'], ['reminders', 'Voting streak reminders']]);
});

test('without the table or the database there is one log line and nothing is sent', async () => {
	const error = new Error('relation "streak_reminders" does not exist');
	const bot = start({ query: async () => { throw error; } });
	await bot.run();
	const { message } = error;
	error.message = 'server login has been failing';
	await bot.run();
	error.message = message;
	assert.deepEqual(bot.warnings, ['Voting reminders not checked: relation "streak_reminders" does not exist']);
	await bot.click('reminders', rosie);
	await bot.click('reminders_off', rosie);
	assert.deepEqual(bot.warnings.slice(1), Array(2).fill('Voting reminders button failed: relation "streak_reminders" does not exist'));
	assert.deepEqual(bot.discord.replies.map(reply => reply.content), Array(2).fill('Voting streaks are down right now. Try again soon.'));
	assert.deepEqual([bot.discord.dms, bot.discord.edits], [[], []]);
});

// Needs an empty Postgres on this machine, with the password "test".
const port = process.env.TEST_POSTGRES_PORT;
test('with Postgres', { skip: !port && 'TEST_POSTGRES_PORT is not set' }, async t => {
	const pool = new Pool({ host: '127.0.0.1', port, user: 'postgres', password: 'test', max: 5 });
	t.after(() => pool.end());

	const row = async id => (await pool.query('SELECT state, reminded_for FROM streak_reminders WHERE discord_id = $1', [id])).rows[0];
	const state = async id => (await row(id))?.state;
	const link = id => pool.query('INSERT INTO discord_users (uuid, discordID) VALUES ($1, $2)', [uuid(id), id]);
	const set = (id, value, ago = '0 minutes') => pool.query(`INSERT INTO streak_reminders VALUES ($1, $2, now() - $3::interval)
		ON CONFLICT (discord_id) DO UPDATE SET state = $2, asked_at = now() - $3::interval`, [id, value, ago]);
	const streak = (id, days, left) => pool.query(`INSERT INTO streaks VALUES ($1, $2, now() + $3::interval)
		ON CONFLICT (uuid) DO UPDATE SET streak = $2, until = now() + $3::interval`, [uuid(id), days, left]);
	const ending = async (id, left = '7 hours 59 minutes 30 seconds') => {
		await link(id);
		await set(id, 'on');
		await streak(id, 12, left);
	};
	const check = (name, fn) => t.test(name, async t => {
		await pool.query(`DROP TABLE IF EXISTS discord_users, streaks, streak_reminders;
			CREATE TABLE discord_users (uuid uuid PRIMARY KEY, nick varchar(64), discordID bigint UNIQUE);
			CREATE TABLE streaks (uuid uuid PRIMARY KEY, streak integer NOT NULL, until timestamptz NOT NULL);
			CREATE TABLE streak_reminders (
				discord_id bigint PRIMARY KEY,
				state text NOT NULL CHECK (state IN ('off', 'asked', 'on')),
				asked_at timestamptz NOT NULL,
				reminded_for integer
			)`);
		await fn(t);
	});

	await check('linked: the button turns reminders on, and off again', async () => {
		const bot = start(pool);
		await link(rosie);
		await bot.click('reminders', rosie);
		assert.equal(await state(rosie), 'on');
		assert.equal(bot.discord.dms.length, 1);
		assert.equal(bot.discord.dms[0].to, rosie);
		assert.equal(bot.discord.dms[0].content, 'Voting streak reminders on.');
		assert.deepEqual(shown(bot.discord.dms[0]), [turn_off]);
		assert.deepEqual(bot.discord.replies, []);

		await bot.click('reminders', rosie);
		assert.equal(await state(rosie), 'off');
		assert.equal(bot.discord.replies[0].content, 'Voting streak reminders off.');
		assert.equal(bot.discord.replies[0].flags, 64);

		await bot.click('reminders', rosie);
		assert.equal(bot.discord.dms.length, 2);
		await bot.click('reminders_off', rosie);
		assert.equal(await state(rosie), 'off');
		assert.equal(bot.discord.edits[0].content, 'Voting streak reminders off.');
		assert.deepEqual(bot.discord.edits[0].components, []);
		assert.deepEqual(bot.warnings, []);
	});

	await check('not linked: the button gives a sync code, and linking turns reminders on', async () => {
		const bot = start(pool);
		await bot.click('reminders', rosie);
		const { code } = JSON.parse(bot.codes.get('discord.synccodes'))[rosie];
		assert.equal(bot.discord.replies[0].content, `Type \`/discord ${code}\` in game.`);
		assert.equal(bot.discord.replies[0].flags, 64);
		await bot.run();
		assert.equal(await state(rosie), 'asked');
		assert.equal(bot.discord.dms.length, 0);

		await bot.click('reminders', rosie);
		assert.notEqual(JSON.parse(bot.codes.get('discord.synccodes'))[rosie].code, code);

		await link(rosie);
		await Promise.all([bot.run(), start(pool, bot.discord).run()]);
		assert.equal(await state(rosie), 'on');
		assert.equal(bot.discord.tries, 1);
	});

	await check('requests expire with their code, and an account that is no longer linked is turned off', async () => {
		const bot = start(pool);
		await set(rosie, 'asked', '29 minutes');
		await set(alex, 'on');
		await bot.run();
		assert.equal(await state(rosie), 'asked');
		assert.equal(await state(alex), 'off');
		await set(rosie, 'asked', '31 minutes');
		await bot.run();
		assert.equal(await state(rosie), 'off');
		// The bot was down, but they had linked
		await link(alex);
		await set(alex, 'asked', '3 days');
		await bot.run();
		assert.equal(await state(alex), 'on');
	});

	for (const code of [50007, 50278]) {
		await check(`${code}: they are told where they asked, and reminders are off`, async () => {
			const bot = start(pool);
			bot.discord.fail = path => path.endsWith('/messages') && code;
			await bot.click('reminders', rosie);
			await link(rosie);
			await bot.run();
			assert.equal(await state(rosie), 'off');
			assert.equal(bot.discord.replies[1].content, 'Couldn\'t DM you on Discord.');
			assert.equal(bot.discord.replies[1].flags, 64);

			await ending(alex);
			bot.discord.fail = path => path === '/users/@me/channels' && code;
			await bot.run();
			assert.equal(await state(alex), 'off');
			assert.equal(bot.discord.replies.length, 2);
			const { rowCount } = await pool.query('SELECT FROM streak_reminders WHERE asked_at = \'epoch\'');
			assert.equal(rowCount, 2);
			assert.deepEqual(bot.warnings, []);
		});
	}

	await check('a reminder is sent once, also by two bots at once and after a restart', async () => {
		const bot = start(pool);
		await ending(rosie);
		await ending(alex, '59 minutes 30 seconds');
		const other = start(pool, bot.discord);
		await Promise.all([bot.run(), other.run(), bot.run()]);
		await bot.run();
		await start(pool, bot.discord).run();
		assert.equal(bot.discord.tries, 2);
		const dms = bot.discord.dms.toSorted((a, b) => BigInt(a.to) < BigInt(b.to) ? -1 : 1);
		assert.deepEqual(dms.map(dm => dm.content), [
			'Your 12-day voting streak ends in 8h.',
			'Your 12-day voting streak ends in 59m.'
		]);
		assert.deepEqual(shown(dms[0]), [vote, turn_off]);
		assert.equal(dms[0].nonce, `${rosie}-${(await row(rosie)).reminded_for}`);
		assert.equal((await row(rosie)).reminded_for, Math.floor((Date.now() / 1000 - 8 * 3600) / 86400));

		// Off and on again on the same day
		await bot.click('reminders', rosie);
		await bot.click('reminders', rosie);
		await bot.run();
		assert.equal(bot.discord.dms.length, 3);

		// The last one was yesterday
		await pool.query('UPDATE streak_reminders SET reminded_for = reminded_for - 1 WHERE discord_id = $1', [rosie]);
		await bot.run();
		assert.equal(bot.discord.tries, 4);
		assert.deepEqual([...bot.warnings, ...other.warnings], []);
	});

	await check('nobody else gets one', async () => {
		const bot = start(pool);
		await ending(rosie, '8 hours 1 minute');
		await bot.run();
		await streak(rosie, 12, '-1 minute');
		await bot.run();
		await streak(rosie, 0, '1 hour');
		await bot.run();
		await streak(rosie, 12, '1 hour');
		await set(rosie, 'off');
		await bot.run();
		assert.equal(bot.discord.dms.length, 0);
	});

	await check('Discord refuses or is down: it is sent once Discord works', async () => {
		const bot = start(pool);
		await ending(rosie);
		bot.discord.fail = path => path.endsWith('/messages') && 40003;
		await bot.run();
		assert.equal((await row(rosie)).reminded_for, null);
		bot.discord.fail = () => new Error('connect ECONNREFUSED');
		await bot.run();
		await bot.run();
		assert.equal((await row(rosie)).reminded_for, null);
		bot.discord.fail = undefined;
		await bot.run();
		assert.equal(bot.discord.dms.length, 1);
		assert.deepEqual(bot.warnings,
			['Voting reminder not sent: Discord 40003', 'Voting reminders not checked: connect ECONNREFUSED']);
	});

	await check('no answer: the same message is tried again for a few minutes, then never', async t => {
		const bot = start(pool);
		await ending(rosie);
		bot.discord.lost = () => true;
		await bot.run();
		await bot.run();
		assert.equal(bot.discord.tries, 2);
		// Refused now, but the first one may have arrived
		bot.discord.fail = path => path.endsWith('/messages') && 40003;
		await bot.run();
		assert.notEqual((await row(rosie)).reminded_for, null);
		bot.discord.fail = undefined;
		const now = Date.now;
		t.after(() => { Date.now = now; });
		Date.now = () => now() + 121000;
		await bot.run();
		assert.equal(bot.discord.tries, 2);
		assert.equal(bot.discord.dms.length, 1);

		await pool.query('UPDATE streak_reminders SET reminded_for = NULL');
		bot.discord.nonces.clear();
		await bot.run();
		bot.discord.lost = undefined;
		await bot.run();
		await bot.run();
		assert.equal(bot.discord.tries, 4);
	});

	await check('turned off while the bot is sending: it stays off', async () => {
		const bot = start(pool);
		const press_off = when => async path => {
			if (path.endsWith(when)) await set(rosie, 'off');
			return path.endsWith('/messages') && 40003;
		};
		await link(rosie);
		await set(rosie, 'asked');
		bot.discord.fail = press_off('/channels');
		await bot.run();
		assert.equal(await state(rosie), 'off');
		await set(rosie, 'asked');
		bot.discord.fail = press_off('/messages');
		await bot.run();
		assert.equal(await state(rosie), 'off');
		await set(rosie, 'on');
		await streak(rosie, 12, '1 hour');
		bot.discord.fail = press_off('/channels');
		await bot.run();
		assert.equal(await state(rosie), 'off');
		assert.equal((await row(rosie)).reminded_for, null);
		assert.equal(bot.discord.dms.length, 0);

		// Asked again while a reminder failed: the new request gets its own answer
		await set(rosie, 'on');
		bot.discord.fail = async path => {
			if (path.endsWith('/messages')) await set(rosie, 'asked');
			return path.endsWith('/messages') && 50007;
		};
		await bot.run();
		assert.equal(await state(rosie), 'asked');
	});

	await check('pressed while the bot is turning them on: one DM, and a failure is still answered', async () => {
		let before_asking;
		const bot = start({
			query: async query => {
				if (query.text.startsWith('INSERT')) await before_asking?.();
				return pool.query(query);
			}
		});
		await link(rosie);
		await set(rosie, 'asked');
		before_asking = bot.run;
		await bot.click('reminders', rosie);
		assert.equal(await state(rosie), 'on');
		assert.equal(bot.discord.tries, 1);

		await set(rosie, 'asked');
		let checked, pressed;
		before_asking = () => new Promise(claimed => {
			bot.discord.fail = async path => {
				if (!path.endsWith('/messages')) return;
				claimed();
				await pressed;
				return 50007;
			};
			checked = bot.run();
		});
		pressed = bot.click('reminders', rosie);
		await pressed;
		await checked;
		assert.equal(await state(rosie), 'off');
		assert.deepEqual(bot.discord.replies.map(reply => reply.content), ['Couldn\'t DM you on Discord.']);
		assert.deepEqual(bot.warnings, []);
	});

	await check('on, but no longer linked: the button gives a sync code', async () => {
		const bot = start(pool);
		await set(rosie, 'on');
		await bot.click('reminders', rosie);
		assert.equal(await state(rosie), 'asked');
		assert.match(bot.discord.replies[0].content, /^Type `\/discord /);
	});

	await check('pressed while Discord does not answer: they are on, so they are not told to press again', async () => {
		const bot = start(pool);
		await link(rosie, 'Rosie');
		bot.discord.fail = async path => { if (path.endsWith('/messages')) throw new Error('socket hang up'); };
		await bot.click('reminders', rosie);
		assert.equal((await row(rosie)).state, 'on');
		assert.deepEqual(bot.discord.replies.map(reply => reply.content), ['Voting streak reminders on.']);
	});

	await check('a vote while the bot is sending stops the reminder', async () => {
		const bot = start(pool);
		await ending(rosie);
		bot.discord.fail = async path => {
			if (path.endsWith('/channels')) await streak(rosie, 12, '20 hours');
		};
		await bot.run();
		assert.equal(bot.discord.dms.length, 0);
		assert.equal((await row(rosie)).reminded_for, null);
	});
});

test('the sync button gives the same kind of code', async () => {
	const store = new Map();
	const redis = { get: async key => store.get(key) ?? null, set: async (key, value) => store.set(key, value) };
	let reply;
	await sync.sync_message(redis, {
		member: { id: rosie }, deferReply: async () => {}, editReply: async text => { reply = text; }
	});
	const { code, expires } = JSON.parse(store.get('discord.synccodes'))[rosie];
	assert.match(reply, new RegExp(`type \`/discord ${code}\` to sync`));
	assert.ok(expires > Date.now() + 29 * 60000);
});

test('two codes asked for at once are both kept', async () => {
	const store = new Map();
	const later = () => new Promise(resolve => setImmediate(resolve));
	const redis = {
		get: async key => { await later(); return store.get(key) ?? null; },
		set: async (key, value) => { await later(); store.set(key, value); }
	};
	const [first, second] = await Promise.all([sync.create_code(redis, rosie), sync.create_code(redis, alex), sync.expire_tokens(redis)]);
	const codes = JSON.parse(store.get('discord.synccodes'));
	assert.deepEqual([codes[rosie].code, codes[alex].code], [first, second]);
});

test('old codes expiring do not take a new one with them', async () => {
	const store = new Map();
	let write;
	const written = new Promise(resolve => write = resolve);
	const redis = { get: async key => store.get(key) ?? null, set: async (key, value) => store.set(key, value) };
	const slow = { ...redis, set: async (key, value) => { await written; store.set(key, value); } };
	const creating = sync.create_code(slow, rosie);
	const expiring = sync.expire_tokens({ ...redis, set: async (key, value) => { await creating; store.set(key, value); } });
	await new Promise(resolve => setImmediate(resolve));
	write();
	const code = await creating;
	await expiring;
	assert.equal(JSON.parse(store.get('discord.synccodes'))[rosie].code, code);
});
