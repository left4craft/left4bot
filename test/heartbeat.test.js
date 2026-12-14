const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { Collection, Status } = require('discord.js');
const { startHeartbeat } = require('../util/heartbeat');

const env = {
	LEFT4STATUS_HEARTBEAT_URL: 'https://ingest.invalid/v1/heartbeat',
	LEFT4STATUS_SECRET: 'a'.repeat(64)
};

test('signs immediately and every 30 seconds, follows Discord connectivity and stops cleanly', async t => {
	t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1700000000000 });
	const requests = [];
	const shard = { status: Status.Ready };
	const stop = startHeartbeat({
		discord_client: { isReady: () => true, ws: { shards: new Collection([[0, shard]]) } },
		log: { warn: t.mock.fn() },
		fetch: async (url, options) => {
			requests.push({ url: String(url), ...options });
			return new Response(null, { status: 204 });
		}
	}, env);
	assert.equal(requests.length, 1);
	shard.status = Status.Reconnecting;
	t.mock.timers.tick(29999);
	assert.equal(requests.length, 1);
	t.mock.timers.tick(1);
	shard.status = Status.Ready;
	t.mock.timers.tick(30000);
	await stop();
	t.mock.timers.tick(60000);
	assert.equal(requests.length, 4);
	let last = 0;
	for (const [i, req] of requests.entries()) {
		assert.equal(req.method, 'POST');
		assert.equal(req.url, env.LEFT4STATUS_HEARTBEAT_URL);
		assert.ok(req.signal instanceof AbortSignal);
		assert.equal(req.headers['X-Left4Status-Signature'],
			createHmac('sha256', env.LEFT4STATUS_SECRET).update(req.body).digest('hex'));
		const sample = JSON.parse(req.body);
		assert.ok(sample.timestamp > last);
		last = sample.timestamp;
		assert.deepEqual(sample, {
			version: 1, server: 'left4bot', timestamp: last, state: ['ready', 'stalled', 'ready', 'stopped'][i]
		});
	}
});

test('bad configuration disables sending and failures never expose the key or stop future samples', async t => {
	t.mock.timers.enable({ apis: ['setInterval'] });
	const warnings = [];
	let attempts = 0;
	const deps = {
		discord_client: { isReady: () => false },
		log: { warn: message => warnings.push(message) },
		fetch: async () => {
			if (++attempts === 1) throw new Error(env.LEFT4STATUS_SECRET);
			return new Response(null, { status: 403 });
		}
	};
	assert.equal(startHeartbeat(deps, {}), undefined);
	assert.equal(startHeartbeat(deps, { ...env, LEFT4STATUS_HEARTBEAT_URL: 'http://example.invalid/v1/heartbeat' }), undefined);
	assert.equal(attempts, 0);
	const stop = startHeartbeat(deps, env);
	t.mock.timers.tick(30000);
	await stop();
	assert.equal(attempts, 3);
	assert.match(warnings.join(' '), /failed.*403/);
	assert.ok(!warnings.join(' ').includes(env.LEFT4STATUS_SECRET));
});
