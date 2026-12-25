# Infrastructure

Names, ids and URLs only; never secrets. Brief §3, Infrastructure. Free plan only.

| Resource | Name | URL or id | Notes |
| --- | --- | --- | --- |
| GitHub repository | `SamyBishay/reussite` | https://github.com/SamyBishay/reussite | Public: anyone can read the code, the docs and the whole history |
| Cloudflare account | | `e69c9092b483436063434ce38203b853` | workers.dev subdomain `rudolphem` |
| The app | Worker `reussite` (static assets) | https://reussite.rudolphem.workers.dev | Workers Builds from GitHub: `main` deploys, other branches get preview URLs. Config: `wrangler.jsonc` at the root |
| The relay | Worker `d1-reussite` | https://d1-reussite.rudolphem.workers.dev | Deployed by hand: `cd relay && npx wrangler deploy`. Config: `relay/wrangler.jsonc` |
| D1 database | `prod-d1` | `eac5b14c-f7a1-4ea9-9c0f-3ae01cb73bf8` | Relay storage. Migrations: `cd relay && npx wrangler d1 migrations apply prod-d1 --remote` |
| KV namespace | `OAUTH_KV` | `ef4eab1767b3429a8c8d5e4bf42f365b` | Connector sign-ins |
| Workers AI | binding `AI` of the relay | | The model of Split into cards. Free plan: 10,000 neurons a day, then errors, never a bill ([assisted-parsing.md](assisted-parsing.md)) |
| GitHub Actions | `checks` | `.github/workflows/checks.yml` | Typecheck, build, unit tests of the app and the relay, `npm audit`; on each push and once a week. No secret, deploys nothing |
| Custom domain | | | None yet |

## Secrets (names only)

Set with `npx wrangler secret put <NAME>` from `relay/`.

- `CONNECTOR_WRAP_KEY`: 32 random bytes, base64 (`openssl rand -base64 32`). Wraps the space keys the connector holds. Changing it switches every connector off.
- `VAPID_PRIVATE_KEY` (a secret on the deployed relay): the private half of the Web Push signing pair, base64url of the 32-byte scalar. Made once with `node scripts/vapid-keygen.mjs` (prints to the terminal, writes no file); its public half goes in the `VAPID_PUBLIC_KEY` var below and in `.env.production` as `VITE_VAPID_PUBLIC_KEY`. Changing the pair makes every device subscribe again the next time the app is opened. See [push.md](push.md).

## Relay variables and triggers (`relay/wrangler.jsonc`)

Not secrets. Names only here; values in the file.

- `ALLOWED_ORIGINS`, `RELAY_URL`: as for sync and the connector.
- `VAPID_PUBLIC_KEY`: the public half of the pair above (also `VITE_VAPID_PUBLIC_KEY` in `.env.production`).
- `VAPID_SUBJECT`: the relay's https address, the VAPID token's `sub`.
- `PUSH_HOSTS`: the push services a registered endpoint may point at.
- `triggers.crons`: two of the free plan's five. `* * * * *`: sends due notifications, and at minute 0 prunes devices and items of push, calendar feeds not written for 60 days, and the counters of the days that are over. `*/5 * * * *`: the connector's maintenance (one space a run: cut its hot snapshot again, or write its calendar feed again; [connector.md](connector.md), "Maintenance"). `src/index.ts` tells them apart by `controller.cron`, and `MAINTAIN_CRON` in `relay/src/connector/maintain.ts` must equal the second expression (a relay test checks the file).
- D1 keeps encrypted sync batches for seven days after coverage. A space is capped at 16 MiB of decoded batch blobs (about 21.4 MiB as stored base64url text, plus row overhead) and 4,096 batch rows across history and the live tail; the oldest history is dropped first at the cap. Snapshot storage is accounted for separately by the existing per-part limit. Migration 0011 adds coverage timestamps and transactional per-space counters. Apply it to production D1 before deploying the relay.

- `observability`: `{ "enabled": true, "head_sampling_rate": 1 }` turns on Workers logs and invocation metrics (dashboard, the Worker, Observability), so that a request or cron run the free plan stops for CPU (error 1102) can be seen. The relay itself prints nothing personal: two `console.error` calls, with the name of a tool or of an error class (`relay/src/connector/tools.ts`, `relay/src/sync.ts`), never a title, a key, a token or a list. Keep it so.
- **What Cloudflare logs of each request.** With `observability` on, it keeps a line per request for up to 7 days, with the request's address and headers ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), read 25 December 2026). For `/cal/<fid>.ics` the address is the secret that opens the calendar, and the headers can hold the caller's IP. Bodies are not logged. Anyone who can open the Cloudflare account can read these lines. To stop them, add `"logs": { "enabled": true, "invocation_logs": false }`: a request stopped for CPU is still counted in the Worker's metrics, and `npx wrangler tail --status error` shows which one while it happens and stores nothing. A relay test pins the line as it is (`connector.lease.test.ts`, "the two crons") and has to change with it.
- Migration `0008_connector_lease.sql` adds the lease and applied marks to `connector_pending` and `feed_dirty`, `compact_due`, `last_maintained` to `connector` ([connector.md](connector.md), "Applying a confirmation once"). Apply it **before** deploying the relay that uses it: `cd relay && npx wrangler d1 migrations apply prod-d1 --remote`.
- Migration `0012_capture.sql` creates `capture_use` (Split into cards: the day's counts). Apply it **before** deploying the relay that uses it. Optional tuning vars `RATE_CAPTURE_IP_PER_MIN` (10), `CAPTURE_IP_PER_DAY` (60), `CAPTURE_NEURONS_PER_DAY` (9000: keep it under 10,000 if the account ever moves to Workers Paid, where more is billed).
- Migration `0013_rate_days.sql` changes what `rate` counts: a row per key and UTC day, with two new columns, and no address in it ([sync.md](sync.md#relay-endpoints), "How the limits count"). It empties `rate` and the addresses of `capture_use`; both only held counts. Apply it **before** deploying the relay that uses it; the columns have defaults, so the relay in service keeps working in between. Optional tuning vars, all with a default in `relay/src/limits.ts`: `RATE_IP_PER_DAY`, `RATE_SPACE_NEW_PER_DAY`, `NEW_SPACE_MAX_DB_BYTES` (raise it on Workers Paid, where a database may hold 10 GB), `RATE_PAIR_IP_PER_DAY`, `RATE_SIGNIN_IP_PER_MIN`, `RATE_SIGNIN_IP_PER_DAY`, `RATE_SIGNIN_ALL_PER_MIN`, `RATE_SIGNIN_ALL_PER_DAY`, `RATE_INBOX_IP_PER_DAY`, `RATE_PUSH_NEW_IP_PER_DAY`, `RATE_FEED_NEW_IP_PER_DAY`, `RATE_FEED_MISS_PER_DAY`.
- Migration `0005_push.sql` creates `push_devices` and `push_items`.
- Migration `0006_feed.sql` creates `feeds`. No new var or secret; `GET /cal/<fid>.ics` needs no route of its own on the same Worker. Optional tuning vars `RATE_FEED_NEW_IP_PER_MIN`, `RATE_FEED_PUT_PER_MIN`, `RATE_FEED_MISS_PER_MIN`. See [feed.md](feed.md).

## Build settings of the `reussite` Worker (dashboard → Settings → Builds)

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Non-production branch deploy command: `npx wrangler versions upload`
- Root directory: `/`
- The app finds the relay through `VITE_RELAY_URL`, set in `.env.production`.
- `public/_headers` gives every file its HTTP headers: no other site may show the app in a frame (`frame-ancestors 'none'`, `X-Frame-Options`), and a browser may not guess a file's type. Cloudflare reads the file and does not serve it. The rest of the page's policy is the meta tag of `vite.config.ts`, which cannot say who may frame it.
- `VITE_APP_URL` in `.env.production` is the app's own address, used only in the link-preview tags of `index.html` and `/hello/` (`docs/dev/hello.md`).
