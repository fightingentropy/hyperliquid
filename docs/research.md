# Equity research

I brought the stock research page over from the AI Hedge Fund project. It
compares one stock with SPY, shows how much each factor contributed to the
score and lists the dates of the underlying data. You can include recent
headlines. The browser keeps a local history of your runs.

## Run locally

Copy the example file if you don't already have a `.dev.vars` file.

```sh
cp .dev.vars.example .dev.vars
```

Set `EODHD_API_TOKEN` and explicitly enable `RESEARCH_ALLOW_LOCAL_DEV=true`
in `.dev.vars`, then run `bun run dev` and open
[Research](http://127.0.0.1:4173/research). Vite reads both settings at startup.
It accepts a local identity only for direct loopback requests to `localhost`
or `127.0.0.1`. Keep the token out of Git.

To test the Pages Function with local D1, run

```sh
bun run wrangler d1 migrations apply RESEARCH_CONTROL_DB --local
bun run pages:dev
```

The Pages preview uses the same local opt-in on `localhost` and `127.0.0.1`.
Leave it unset in production.

## Configure Cloudflare Pages

The [research endpoint](../functions/api/research/analyze.ts) checks the
Cloudflare Access token before it calls EODHD. Credentials stay on the server.

1. Set up a Cloudflare Access application for the site. Set the Pages variables
   `CF_ACCESS_TEAM_DOMAIN` (for example, `https://your-team.cloudflareaccess.com`)
   and `CF_ACCESS_AUD` (the application's audience tag).
2. Bind D1 as `RESEARCH_CONTROL_DB` and apply the [research migration](../migrations/0001_research_control.sql)
   with `bun run wrangler d1 migrations apply RESEARCH_CONTROL_DB --remote`.
3. Store the token as a Pages secret, then deploy. My project is called
   `hl-stats`. Substitute your project name here and in the deploy script
   if you're hosting your own copy.

```sh
bun run wrangler pages secret put EODHD_API_TOKEN --project-name=hl-stats
bun run pages:deploy
```

D1 tracks daily requests per user and IP, plus the total calls to EODHD.
Adjust `RESEARCH_USER_DAILY_LIMIT`, `RESEARCH_IP_DAILY_LIMIT` and
`RESEARCH_PROVIDER_DAILY_BUDGET` to change those limits. Repeated upstream
failures pause provider calls briefly.

## Test the model

Each saved result includes the model version and a SHA-256 hash of the
definition. In `market-factor-v2` the published weights match the ones the
scorer uses. The previous version recorded them incorrectly.

Run the walk-forward evaluator separately for historical tests across many
stocks. It uses only observations available at each point in time and rejects
delistings that omit the terminal return.

```sh
bun run research:validate point-in-time-input.json report.json
```

The [test fixture](../src/lib/equityResearchWalkForward.test.js) shows the
required `observations` and `folds` arrays. You can also set `transactionCostBps`,
`bootstrapSamples` and `bootstrapSeed`.

The report includes performance relative to the benchmark before and after
costs, turnover, information coefficient, rank stability, calibration, market
regimes, sensitivity to factor weights and a bootstrap confidence interval.

The test data is synthetic. It checks the calculations. The model stays
labelled `unvalidated_hypothesis` pending a review using licensed historical
data that includes companies that delisted.
