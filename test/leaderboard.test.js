const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const { createLeaderboard } = require('../util/leaderboard');

function setup(streaks, record, saved) {
	const discord = { sent: [], edited: [], error: undefined };
	const redis = { error: undefined };
	const warnings = [];
	const store = new Map(saved ? [['minecraft.leaderboard', saved]] : []);
	const channel = {
		messages: {
			edit: async (id, message) => {
				if (discord.error) throw discord.error;
				discord.edited.push([id, message]);
				return { id };
			}
		},
		send: async message => {
			discord.sent.push(message);
			return { id: `new${discord.sent.length}` };
		}
	};
	const refresh = createLeaderboard({
		config: { ...config, leaderboard_chan_id: '1' },
		discord_client: { channels: { fetch: async () => channel } },
		log: { warn: line => warnings.push(line) },
		redis_client: {
			get: async key => store.get(key) ?? null,
			set: async (key, value) => {
				if (redis.error) throw redis.error;
				store.set(key, value);
			}
		},
		sql_pool: {
			query: async sql => {
				if (streaks instanceof Error) throw streaks;
				return { rows: sql.includes('LIMIT 10') ? streaks : record };
			}
		}
	});
	return { refresh, discord, redis, warnings, store };
}

const embed = message => message.embeds[0].toJSON();

test('one message is posted, then edited only when something changed', async () => {
	const streaks = [{ name: '_Rosie_', streak: 12 }, { name: 'Alex', streak: 1 }];
	const { refresh, discord, store } = setup(streaks, [{ name: 'Captain_Sisko', best: 112 }]);
	await Promise.all([refresh(), refresh()]);
	assert.equal(discord.sent.length, 1);
	assert.equal(embed(discord.sent[0]).title, 'Voting streaks');
	assert.equal(embed(discord.sent[0]).description,
		'1. \\_Rosie\\_, 12 days\n2. Alex, 1 day\n\nRecord: Captain\\_Sisko, 112 days');
	assert.deepEqual(discord.sent[0].allowedMentions, { parse: [] });
	const [button] = discord.sent[0].components[0].toJSON().components;
	assert.deepEqual([button.label, button.url], ['Vote', 'https://l4c.link/vote']);
	assert.equal(store.get('minecraft.leaderboard'), 'new1');

	await refresh();
	assert.equal(discord.edited.length, 0);
	streaks.length = 0;
	await refresh();
	assert.equal(discord.sent.length, 1);
	assert.equal(discord.edited[0][0], 'new1');
	assert.equal(embed(discord.edited[0][1]).description, 'Record: Captain\\_Sisko, 112 days');
});

test('after a restart the old message is edited, and a deleted one is replaced', async () => {
	const { refresh, discord, store } = setup([{ name: 'Alex', streak: 2 }], [{ name: 'Alex', best: 2 }], 'old');
	discord.error = Object.assign(new Error('Service unavailable'), { code: 0 });
	await refresh();
	assert.equal(discord.sent.length, 0);
	discord.error = undefined;
	await refresh();
	assert.equal(discord.edited[0][0], 'old');
	assert.equal(discord.sent.length, 0);

	const gone = setup([{ name: 'Alex', streak: 2 }], [{ name: 'Alex', best: 2 }], 'old');
	gone.discord.error = Object.assign(new Error('Unknown Message'), { code: 10008 });
	await gone.refresh();
	assert.equal(gone.discord.sent.length, 1);
	assert.equal(gone.store.get('minecraft.leaderboard'), 'new1');
	assert.equal(store.get('minecraft.leaderboard'), 'old');
});

test('a message whose id could not be saved is edited, and its id saved later', async () => {
	const { refresh, discord, redis, store } = setup([{ name: 'Alex', streak: 2 }], [{ name: 'Alex', best: 2 }]);
	redis.error = new Error('MISCONF');
	await refresh();
	await refresh();
	assert.equal(discord.sent.length, 1);
	redis.error = undefined;
	await refresh();
	assert.equal(discord.sent.length, 1);
	assert.equal(discord.edited.at(-1)[0], 'new1');
	assert.equal(store.get('minecraft.leaderboard'), 'new1');
});

test('nothing is posted without streaks or without their table', async () => {
	const empty = setup([], []);
	await empty.refresh();
	assert.equal(empty.discord.sent.length, 0);
	const missing = setup(new Error('relation "streaks" does not exist'));
	await missing.refresh();
	assert.equal(missing.discord.sent.length, 0);
	assert.deepEqual(missing.warnings, ['Voting leaderboard not updated: relation "streaks" does not exist']);
});
