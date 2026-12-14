# Liquidation map

The [map](https://hyperliquid.erlin.org/liquidations) adds up the size of long
and short positions that would be liquidated as the price moves away from the
current mid-price. It uses Hyperliquid's public API directly. The rest of the
site mostly goes through Qwantify.

## What the chart covers

The [list builder](../scripts/liquidations/build-wallet-list.mjs) selects
accounts from the public leaderboard with at least $1 million in account
value and some trading volume in the preceding week. It sorts them by account
value and saves the [addresses](../workers/liq-sweeper/src/wallets.json).
The criteria apply when the list is built. A wallet can fall below the
threshold before the next refresh.

The [scheduled Worker](../workers/liq-sweeper/src/index.ts) runs once a minute.
It reads `allMids` once, then requests `clearinghouseState` for the next 210
wallets, four at a time. That's about five minutes for a list of 1,040 wallets.
It stores only [supported coins](../src/lib/liquidationSymbols.js) and skips
positions for which Hyperliquid gives no liquidation price.

The [API](../src/server/liquidations.js) reads the results from D1. For example,
`GET /api/liquidations/HYPE` returns the mid-price and the positions behind
the HYPE chart. Responses can be cached for 60 seconds. The chart labels
the price timestamp and the oldest displayed position snapshot separately.
It flags a price delay after three minutes. The horizontal axis spaces levels
evenly by rank, so the same distance can represent different price changes.

The API excludes position snapshots older than ten minutes, about two normal
passes through the list. Coverage counts wallets with a successful snapshot
during that window, including accounts with no open positions. A failed or
malformed wallet response keeps its previous snapshot until the cutoff.
The worker also rejects missing or regressing timestamps. An empty list of
positions with a valid timestamp clears that wallet's rows.

## Preview locally

Vite shows a setup message because it has no D1 binding. Use the Pages
runtime to test the API against local D1.

```sh
npx wrangler d1 migrations apply RESEARCH_CONTROL_DB --local
npm run pages:dev
```

This starts the site with the local database. It doesn't run the scheduled
Worker. A new database returns HTTP 503 until a sweep has written prices
to it. For a populated chart, use the [hosted map](https://hyperliquid.erlin.org/liquidations).

## Deploy

The Pages project is called `hl-stats`. The [Pages config](../wrangler.toml)
binds the database as `RESEARCH_CONTROL_DB`. The [Worker config](../workers/liq-sweeper/cloudflare.config.ts)
binds the same database as `DB`. For your own deployment, use your database
in both files and change the project name in the `pages:deploy` script.

Apply the [migrations](../migrations) to the remote database first. A full
batch makes 211 requests before retries, so the Worker needs a plan that
allows that many subrequests.

```sh
npx wrangler d1 migrations apply RESEARCH_CONTROL_DB --remote
npm run liq:dry-run
npm run liq:deploy
```

The dry run builds the Worker without uploading it. The last command deploys
it. On my Pages project, pushing to `main` deploys the site. For a manual
deploy, `npm run pages:build` writes to `.cloudflare/pages`, and
`npm run pages:deploy` builds and publishes.

## Refresh the wallet list

```sh
npm run liq:wallets
git diff --stat workers/liq-sweeper/src/wallets.json
npm run liq:deploy
```

The first command downloads the leaderboard. If you have a local copy, use
`npm run liq:wallets -- --input leaderboard.json` instead. The Worker picks up
the new list when you redeploy and resumes at the cursor stored in D1.
It records the list's selection date and discards rows for removed wallets.
Retained positions still count toward coverage by wallet address. Wallets
without positions count after their next successful check. These fields use the existing
`liq_meta` table. Deploy the Worker and Pages changes together so the map
can show the new coverage data.

## If the numbers stop changing

Check `last_run_at`, `last_full_cycle_at`, `last_run_stats` and `last_error` in
`liq_meta`. The [sweep](../workers/liq-sweeper/src/sweep.ts) allows eight
seconds per request and retries transient failures once. HTTP 429 stops
the batch early. The cursor can advance over failed wallets, so
`last_full_cycle_at` marks a pass through the list. Use the API's
`walletsChecked` and `walletsTracked` values to assess current coverage.

The Worker replaces a wallet's rows in `liq_positions` after a successful
read and writes the latest mid-prices to `liq_prices`. At the end of each
pass it drops positions older than two hours. If the API keeps returning
503, check that both services use the same database, migration 0002 has
run and the selected coin has a row in `liq_prices`.
