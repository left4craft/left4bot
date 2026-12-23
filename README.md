# Left4Bot

Left4Craft's Discord bot.

## Left4Status

`/status`, the server category and Discord presence use the same `v1/status` snapshot. The proxy supplies the network state and total player count. The category refreshes every minute. A failed read or a snapshot at least 150 seconds old shows unknown status.

Copy any missing settings from [env.txt](env.txt) into the bot's private environment.

| Variable | Value |
| --- | --- |
| `LEFT4STATUS_API_URL` | Leave empty for automatic discovery. You can also set it to `https://status.left4craft.com/status-config.json` or the read API base URL from the stack output `ApiUrl`. |
| `LEFT4STATUS_HEARTBEAT_URL` | Full HTTPS `HeartbeatEndpoint` output including `/v1/heartbeat`. |
| `LEFT4STATUS_SECRET` | The bot's own signing key. Generate 64 random hex characters and store the same literal string in the SSM SecureString `/left4status-v3/plugins/left4bot`. Keep this separate from Discord tokens and game server keys. |

Deploy Left4Status first, then restart Left4Bot. Without a valid endpoint and signing key, the bot logs a warning and skips heartbeats. Public status reads still work.

After connecting to Discord, the bot reports readiness immediately and every 30 seconds. A disconnected or reconnecting shard reports `stalled`. On SIGINT or SIGTERM the bot attempts a final `stopped` report. Check the Discord section at `/services/left4bot/` on the status site after the next monitor run.

Use Node 24 and run `npm ci`, `npm test` and `npm run lint` for local checks. Tests use simulated Discord and HTTP calls.
