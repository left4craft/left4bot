// v1/status returns IDs, not display names or service types.
const minecraft = {
	proxy: 'Velocity',
	hub: 'Hub',
	survival: 'Survival',
	creative: 'Creative',
	partygames: 'Party Games'
};
const states = ['online', 'degraded', 'severe', 'maintenance', 'offline', 'unknown'];
const freshness = 150000;

function parseStatus({ at, services }) {
	const age = Date.now() - at;
	if (!Number.isSafeInteger(at) || age >= freshness || age < -60000 || !Array.isArray(services)) {
		throw new Error('Stale or invalid status snapshot');
	}
	const servers = services
		.filter(s => typeof s?.id === 'string' && Object.hasOwn(minecraft, s.id))
		.map(s => ({
			id: s.id,
			name: minecraft[s.id],
			state: states.includes(s.state) ? s.state : 'unknown',
			players: Number.isSafeInteger(s.players) && s.players >= 0 ? s.players : undefined,
			tps: Number.isFinite(s.tps) ? s.tps : undefined,
			mspt: Number.isFinite(s.mspt) ? s.mspt : undefined
		}));
	if (new Set(servers.map(s => s.id)).size !== servers.length) throw new Error('Duplicate server reading');
	const proxy = servers.find(s => s.id === 'proxy');
	if (!proxy) throw new Error('Missing proxy reading');
	return { at, proxy, servers };
}

function categoryName({ state, players }) {
	if (state === 'online') {
		if (players === undefined) return 'server is online';
		return `online with ${players} ${players === 1 ? 'player' : 'players'}`;
	}
	if (state === 'maintenance') return 'server maintenance (/status)';
	if (state === 'unknown') return 'status unknown (/status)';
	if (state === 'severe') return 'severe lag (/status)';
	if (state === 'degraded') return 'degraded performance (/status)';
	return 'server is offline (/status)';
}

function createStatusMonitor({ config, discord_client: client, fetch, log }) {
	let statusUrl;
	let renaming = false;

	async function read(url) {
		const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error(`HTTP ${response.status} from ${url.origin}${url.pathname}`);
		}
		return response.json();
	}

	async function resolveStatusUrl() {
		const site = new URL(config.status_page);
		const source = config.status_api_url ? new URL(config.status_api_url) : site;
		// The website publishes the read Lambda's URL in a separate configuration file.
		if (source.href === site.href) source.pathname = '/status-config.json';
		if (source.pathname.endsWith('/status-config.json')) {
			const published = await read(source);
			if (!published?.api) throw new Error('Missing API URL in status-config.json');
			return new URL('/v1/status', published.api);
		}
		return new URL('/v1/status', source);
	}

	async function updateDiscord(proxy = { state: 'unknown' }) {
		const presence = proxy.state === 'online' ? 'online' : proxy.state === 'offline' ? 'dnd' : 'idle';
		if (client.user.presence.status !== presence) client.user.setStatus(presence);

		// Discord may queue a rename for several minutes. Don't stack up obsolete counts.
		if (renaming) return;
		renaming = true;
		try {
			const category = await client.channels.fetch(config.status_cat_id);
			const name = categoryName(proxy);
			if (category.name !== name) await category.setName(name);
		} finally {
			renaming = false;
		}
	}

	async function refreshStatus() {
		let snapshot;
		try {
			statusUrl ??= await resolveStatusUrl();
			snapshot = parseStatus(await read(statusUrl));
		} catch (error) {
			statusUrl = undefined;
			log.warn(`Left4Status unavailable: ${error.message}`);
		}
		// A slow or failed Discord rename must not delay the slash command.
		updateDiscord(snapshot?.proxy).catch(error => log.error(error));
		return snapshot;
	}

	// A slash command can arrive during a scheduled poll.
	let pending;
	return () => pending ??= refreshStatus().finally(() => { pending = undefined; });
}

module.exports = { createStatusMonitor };
