# Liquidation map

The [map](https://hyperliquid.erlin.org/liquidations) adds up the size of long
and short positions that would be liquidated as the price moves away from the
current mid-price. It uses Hyperliquid's public API directly. The rest of the
site mostly goes through Qwantify.

## What the chart covers

The [list builder](../scripts/liquidations/build-wallet-list.ts) selects
accounts from the public leaderboard with at least $1 million in account
value and some trading volume in the preceding week. It sorts them by account
value and saves the [addresses](../workers/liq-sweeper/src/wallets.json).
The criteria apply when the list is built. A wallet can fall below the
threshold before the next refresh.

The [scheduled Worker](../workers/liq-sweeper/src/index.ts) runs once a minute.
It reads `allMids` once, then requests `clearinghouseState` for up to 175
wallets. A pass through 1,040 wallets normally takes about six minutes.
It stores only [supported coins](../src/lib/liquidationSymbols.js) and skips
positions for which Hyperliquid gives no liquidation price.

The [API](../src/server/liquidations.js) reads the results from D1. For example,
`GET /api/liquidations/HYPE` returns the mid-price and the positions behind
the HYPE chart. Responses can be cached for 60 seconds. The chart labels
the price timestamp and the oldest displayed position snapshot separately.
It flags a price delay after three minutes. The horizontal axis spaces levels
evenly by rank, so the same distance can represent different price changes.

The API excludes position snapshots older than ten minutes. Coverage counts
wallets with a successful snapshot during that window, including accounts
with no open positions. If a wallet request fails or returns malformed data,
the API keeps the previous snapshot until the cutoff.
The Worker also rejects missing or regressing timestamps. An empty list of
positions with a valid timestamp clears that wallet's rows.

## Request pacing and recovery

The Worker waits a random two to five seconds before the first request.
It spaces request starts at least 200 ms apart, including retries, with at
most four requests in flight. A full batch takes about 35 seconds after the
first request. Before retries, its 176 requests cost 352 weight units.
[Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)
allows 1,200 units per minute across all REST traffic from the same IP.

The [sweep](../workers/liq-sweeper/src/sweep.ts) has a 45-second request
budget and allows up to eight seconds per request. It retries transient
failures once. A D1 lease (`sweep_lease`) prevents duplicate or
overlapping runs.

HTTP 429 stops new requests. The Worker honors `Retry-After` in seconds or
as an HTTP date. Without a usable value, consecutive throttled runs trigger
cooldowns of 30, 60, 120 and then 240 seconds. D1 stores the earliest retry
time in `rate_limit_until` (Unix milliseconds) and the count in
`rate_limit_streak`. The next run after cooldown picks up at the first
throttled or skipped wallet, with up to 140 wallets and at least 250 ms
between requests. A successful run restores normal pacing.

## Preview locally

Vite shows a setup message because it has no D1 binding. Use the Pages
runtime to test the API against local D1.

```sh
bun run wrangler d1 migrations apply RESEARCH_CONTROL_DB --local
bun run pages:dev
```

This starts the site with the local database. It doesn't run the scheduled
Worker. A new database returns HTTP 503 until a sweep has written prices
to it. For a populated chart, use the [hosted map](https://hyperliquid.erlin.org/liquidations).

## Deploy

The Pages project is called `hl-stats`. The [Pages config](../wrangler.toml)
binds the database as `RESEARCH_CONTROL_DB`. The [Worker config](../workers/liq-sweeper/cloudflare.config.ts)
binds the same database as `DB`. For your own deployment, use your database
in both files and change the project name in the `pages:deploy` script.

Apply the [migrations](../migrations) to the remote database first. Choose a
Workers plan that allows 176 outbound requests per run plus retries and D1 calls.

```sh
bun run wrangler d1 migrations apply RESEARCH_CONTROL_DB --remote
bun run liq:dry-run
bun run liq:deploy
```

The dry run builds the Worker without uploading it. The last command deploys
it. On my Pages project, pushing to `main` deploys the site. For a manual
deploy, `bun run pages:build` writes to `.cloudflare/pages`, and
`bun run pages:deploy` builds and publishes.

## Refresh the wallet list

```sh
bun run liq:wallets
git diff --stat workers/liq-sweeper/src/wallets.json
bun run liq:deploy
```

The first command downloads the leaderboard. If you have a local copy, use
`bun run liq:wallets --input leaderboard.json` instead. The Worker picks up
the new list when you redeploy and resumes at the cursor stored in D1.
It records the list's selection date and discards rows for removed wallets.
Retained positions still count toward coverage by wallet address. Wallets
without positions count after their next successful check. These fields use the existing
`liq_meta` table. Deploy the Worker and Pages changes together so the map
can show the new coverage data.

## If the numbers stop changing

Check `last_run_at` and `last_error` in `liq_meta`. The `last_run_stats` JSON
records `requests` (including retries), `durationMs`, the wallet `limit` and
`retryAt`. A run skipped during cooldown leaves these values unchanged.
The cursor can advance over failed wallets, so
`last_full_cycle_at` marks a pass through the list. Use the API's
`walletsChecked` and `walletsTracked` values to assess current coverage.

The Worker replaces a wallet's rows in `liq_positions` after a successful
read and writes the latest mid-prices to `liq_prices`. At the end of each
pass it drops positions older than two hours. If the API keeps returning
503, check that both services use the same database, migration 0002 has
run and the selected coin has a row in `liq_prices`.
