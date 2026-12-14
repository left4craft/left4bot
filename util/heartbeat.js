const { createHmac } = require('node:crypto');
const { Status } = require('discord.js');

function startHeartbeat({ discord_client: client, fetch, log }, env = process.env) {
	const endpoint = URL.parse(env.LEFT4STATUS_HEARTBEAT_URL);
	const secret = env.LEFT4STATUS_SECRET;
	if (endpoint?.protocol !== 'https:' || endpoint.pathname !== '/v1/heartbeat' || !secret || secret.length < 32) {
		log.warn('Left4Status heartbeat disabled. Check LEFT4STATUS_HEARTBEAT_URL and LEFT4STATUS_SECRET.');
		return;
	}

	let timestamp = 0;
	async function send(state) {
		// A shutdown report must supersede any in-flight heartbeat.
		timestamp = Math.max(Date.now(), timestamp + 1);
		const body = JSON.stringify({ version: 1, server: 'left4bot', timestamp, state });
		const signature = createHmac('sha256', secret).update(body, 'utf8').digest('hex');
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'X-Left4Status-Signature': signature },
				body,
				redirect: 'error',
				signal: AbortSignal.timeout(5000)
			});
			if (response.status !== 204) log.warn(`Left4Status heartbeat rejected (HTTP ${response.status})`);
			await response.body?.cancel();
		} catch (error) {
			log.warn(`Left4Status heartbeat failed (${error.name})`);
		}
	}

	function report() {
		// isReady() can stay true while an individual shard reconnects.
		const ready = client.isReady() && client.ws.shards.size > 0
			&& client.ws.shards.every(shard => shard.status === Status.Ready);
		return send(ready ? 'ready' : 'stalled');
	}

	report();
	const timer = setInterval(report, 30000);
	return () => {
		clearInterval(timer);
		return send('stopped');
	};
}

module.exports = { startHeartbeat };
