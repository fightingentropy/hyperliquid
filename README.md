# Hyperliquid Analytics

I rebuilt a few pages from my site [Qwantify](https://www.qwantify.io) in
React and added a map of liquidation prices for large Hyperliquid wallets.

## Try it

1. Pick a coin and a time period in [Market Flow](https://hyperliquid.erlin.org/market-flow) to see the biggest net buyers and sellers.
2. Paste a wallet address into [Explorer](https://hyperliquid.erlin.org/explorer) to see what it holds and which positions are open.
3. Open the [liquidation map](https://hyperliquid.erlin.org/liquidations) to see where long and short positions would be liquidated as prices move.

The map covers a sample of wallets from Hyperliquid's public leaderboard.
When I built the list, each account held at least $1 million and had traded
in the previous week. A full update takes about five minutes, so positions
can lag behind the price.

I'm not affiliated with Hyperliquid. The site doesn't place trades or give
investment advice.

## Run locally

Use a current release of Node.js 22 and npm. From the root of this repo, run

```sh
npm ci
npm run dev
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/). Market Flow and Explorer use
the same API as Qwantify. You can try both without setting up Cloudflare.

Two pages need extra setup.

- [Liquidation map](docs/liquidations.md) reads from a Cloudflare D1 database that a scheduled Worker fills. The Vite server alone won't have that data.
- [Equity research](docs/research.md) compares a stock with SPY. It needs an EODHD token.

Run `npm test` for the tests or `npm run check` for the full CI checks.
