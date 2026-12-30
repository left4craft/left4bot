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

## Voting streaks

One message shows the ten longest voting streaks and the record. Set `leaderboard_chan_id` in [config.js](config.js) to turn it on. The bot needs View Channel, Send Messages and Embed Links there. It reads the `streaks` table, which left4web's `006_votes.sql` creates, and keeps the message's id in Redis as `minecraft.leaderboard`. Delete the message and it posts a new one at the next change.

The bot also DMs players who asked, 8 hours before their streak ends. They turn reminders on with the button from `/welcome` or with `/streak` in game. The `streak_reminders` table, also from `006_votes.sql`, says who asked and which day they were last reminded for. After an update that changes the buttons, run `/welcome` again and delete the old copy.

## Development

Use Node 24 and run `npm ci`, `npm test` and `npm run lint` for local checks. Tests use simulated Discord and HTTP calls.

The reminder tests also need an empty Postgres, and are skipped without one:

```sh
docker run --rm -d --name reminders-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:54330:5432 postgres:17-alpine
until docker exec reminders-test pg_isready -qh 127.0.0.1; do sleep 1; done
TEST_POSTGRES_PORT=54330 npm test
docker rm -f reminders-test
```
