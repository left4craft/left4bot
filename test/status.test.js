const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const { createStatusMonitor } = require('../util/status');
const command = require('../commands/status');

const api = 'https://read.invalid/';
function setup(t, response, override) {
	const category = { name: '', setName: t.mock.fn(name => { category.name = name; }) };
	const user = { presence: { status: 'idle' }, setStatus: status => { user.presence.status = status; } };
	const requests = [];
	const log = { warn: t.mock.fn(), error: t.mock.fn() };
	const refreshStatus = createStatusMonitor({
		config: { ...config, status_api_url: override },
		discord_client: { user, channels: { fetch: async () => category } },
		log,
		fetch: async (url, { signal }) => {
			assert.ok(signal instanceof AbortSignal);
			requests.push(String(url));
			return String(url).endsWith('/status-config.json') ? Response.json({ api }) : response();
		}
	});
	const execute = async () => {
		let deferred = false;
		const interaction = {
			deferReply: async () => { deferred = true; },
			editReply: async reply => {
				assert.ok(deferred);
				return reply.embeds?.[0].toJSON() ?? reply;
			}
		};
		return command.execute(interaction, { config, refreshStatus });
	};
	return { category, user, requests, log, execute, refreshStatus };
}

test('the command and scheduled updates share discovery, proxy counts and snapshot time', async t => {
	const at = Date.now() - 30000;
	const services = [
		{ id: 'website', state: 'online' },
		{ id: 'survival', state: 'degraded', players: 0, tps: 17.8, mspt: 0 },
		{ id: 'proxy', state: 'online', players: 1 },
		{ id: 'partygames', state: 'maintenance' },
		{ id: 'left4bot', state: 'online' }
	];
	const { execute, refreshStatus, requests, user, category } = setup(t, () => Response.json({ at, services }));
	const [embed] = await Promise.all([execute(), refreshStatus()]);
	assert.equal(embed.title, 'Left4Craft is online');
	assert.equal(embed.timestamp, new Date(at).toISOString());
	assert.match(embed.description, /\*\*1\*\* player is online/);
	assert.equal(embed.fields.length, 3);
	assert.match(embed.fields[0].value, /degraded.*Players.*0.*TPS.*17\.8.*MSPT.*0/s);
	assert.match(embed.fields[2].name, /Party Games/);
	assert.doesNotMatch(embed.fields[2].value, /Players|TPS/);
	assert.equal(user.presence.status, 'online');
	assert.equal(category.name, 'online with 1 player');
	await refreshStatus();
	assert.equal(category.setName.mock.callCount(), 1);
	assert.deepEqual(requests, [config.status_page + '/status-config.json', api + 'v1/status', api + 'v1/status']);
});

test('proxy states stay distinct and missing counts are never shown as zero', async t => {
	const proxy = { id: 'proxy', state: 'offline' };
	const { execute, category, user, requests } = setup(t, () => Response.json({ at: Date.now(), services: [proxy] }), api);
	for (const state of ['offline', 'unknown', 'maintenance', 'degraded', 'severe', 'online']) {
		proxy.state = state;
		const embed = await execute();
		assert.match(embed.title, new RegExp(state));
		assert.doesNotMatch(embed.description, /players are online/);
		assert.doesNotMatch(embed.fields[0].value, /Players/);
		assert.match(category.name, new RegExp(state));
		assert.equal(user.presence.status, state === 'offline' ? 'dnd' : state === 'online' ? 'online' : 'idle');
	}
	assert.ok(requests.every(url => url === api + 'v1/status'));
});

test('stale, malformed or unavailable status resolves the deferred reply without declaring an outage', async t => {
	const services = [{ id: 'proxy', state: 'online', players: 12 }];
	for (const response of [
		() => Response.json({ at: Date.now() - 150000, services }),
		() => Response.json({ at: Date.now(), services: [] }),
		() => new Response('invalid'),
		() => new Response(null, { status: 503 }),
		() => { throw new Error('timeout'); }
	]) {
		const { execute, category, user } = setup(t, response);
		assert.match(await execute(), /unavailable.*status.left4craft.org/);
		assert.equal(category.name, 'status unknown (/status)');
		assert.equal(user.presence.status, 'idle');
	}
});
