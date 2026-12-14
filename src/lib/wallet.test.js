import { describe, expect, it } from "vitest";
import {
  buildCompositionSlices,
  buildHoldingsSnapshot,
  buildPositionSnapshot,
  buildSpotPriceMap,
  buildTransactionRows,
  buildWalletMetrics,
  resolveHypeMid,
} from "./wallet";

describe("wallet model builders", () => {
  it("aggregates position exposure without losing side or funding data", () => {
    const snapshot = buildPositionSnapshot([
      {
        dex: "",
        state: {
          marginSummary: {
            accountValue: "100",
            totalNtlPos: "20",
          },
          withdrawable: "80",
          assetPositions: [
            {
              position: {
                coin: "HYPE",
                szi: "2",
                positionValue: "20",
                entryPx: "8",
                unrealizedPnl: "3",
                returnOnEquity: "0.1",
                cumFunding: { sinceOpen: "-0.5" },
                liquidationPx: "5",
                leverage: { value: "3" },
                marginUsed: "7",
              },
            },
          ],
        },
      },
    ]);

    expect(snapshot.longExposureUsd).toBe(20);
    expect(snapshot.shortExposureUsd).toBe(0);
    expect(snapshot.positions[0]).toMatchObject({
      coin: "HYPE",
      side: "LONG",
      markPrice: 10,
      fundingUsd: 0.5,
    });
  });

  it("keeps unknown realized percentage deltas as null", () => {
    const metrics = buildWalletMetrics({
      portfolio: {},
      holdingsSnapshot: {
        totalValueUsd: 0,
      },
      stakingSummary: {},
      hypeMid: 0,
      positionSnapshot: buildPositionSnapshot([]),
    });

    expect(metrics.realizedDelta24hPct).toBeNull();
    expect(metrics.realizedDelta7dPct).toBeNull();
    expect(metrics.realizedAllTimeUsd).toBeNull();
    expect(metrics.realizedDelta24hUsd).toBeNull();
    expect(metrics.perpsEquityUsd).toBeNull();
    expect(metrics.totalEquityUsd).toBeNull();
    expect(buildCompositionSlices(metrics)).toEqual([]);
  });

  it("distinguishes missing holdings and positions from verified zero balances", () => {
    const portfolio = {
      perpAllTime: { accountValueHistory: [[1, "75"], [2, null]] },
      allTime: { pnlHistory: [[1, "0"]] },
    };
    const partial = buildWalletMetrics({ portfolio });
    expect(partial).toMatchObject({
      perpsEquityUsd: 75, realizedAllTimeUsd: 0,
      spotUsd: null, stakedUsd: null, totalEquityUsd: null,
      effectiveLeverage: null, marginUsedUsd: null, marginUsedPct: null, biasLabel: null,
    });
    expect(buildCompositionSlices(partial)).toEqual([]);

    const complete = buildWalletMetrics({
      portfolio,
      positionSnapshot: buildPositionSnapshot([]),
      holdingsSnapshot: { totalValueUsd: 0 },
      stakingSummary: { delegated: "0" },
      hypeMid: 30,
    });
    expect(complete).toMatchObject({ totalEquityUsd: 75, effectiveLeverage: 0, marginUsedPct: 0 });
    expect(buildCompositionSlices(complete).map((slice) => slice.percent)).toEqual([0, 0, 100]);
  });

  it("prices named and indexed spot pairs with either raw metadata or a shared price map", () => {
    const spotMetaAndAssetCtxs = [
      {
        tokens: [{ index: 0, name: "USDC" }, { index: 1, name: "PURR" }, { index: 2, name: "HYPE" }],
        universe: [
          { index: 0, name: "PURR/USDC", tokens: [1, 0] },
          { index: 107, name: "@107", tokens: [2, 0] },
        ],
      },
      [{ coin: "@107", midPx: "35" }, { coin: "PURR/USDC", midPx: "0.25" }],
    ];
    const spotState = { balances: [{ coin: "PURR", total: "12" }, { coin: "HYPE", total: "2" }] };
    const prices = buildSpotPriceMap(spotMetaAndAssetCtxs);
    const snapshot = buildHoldingsSnapshot({ spotState, spotMetaAndAssetCtxs });
    expect(snapshot.totalValueUsd).toBe(73);
    expect(buildHoldingsSnapshot({ spotState, prices })).toEqual(snapshot);
  });
});

describe("wallet transaction amounts", () => {
  it("reads USDC deposits and withdrawals and sorts newest first", () => {
    const rows = buildTransactionRows([
      { time: 1, delta: { type: "deposit", usdc: "1000" } },
      { time: 2, delta: { type: "withdraw", usdc: "400.25" } },
    ]);
    expect(rows).toMatchObject([
      { type: "withdraw", token: "USDC", amount: 400.25, usdValue: 400.25 },
      { type: "deposit", token: "USDC", amount: 1000, usdValue: 1000 },
    ]);
  });

  it("keeps missing or invalid quantities distinct from real zeroes and dollar valuations", () => {
    expect(buildTransactionRows([
      { time: 4, delta: { type: "spotTransfer", token: "HYPE", usdcValue: "20" } },
      { time: 3, delta: { type: "deposit", usdc: "  " } },
      { time: 2, delta: { type: "send", amount: "10abc" } },
      { time: 1, delta: { type: "withdraw", usdc: "0" } },
    ])).toMatchObject([
      { token: "HYPE", amount: null, usdValue: 20 },
      { amount: null, usdValue: null },
      { amount: null, usdValue: null },
      { amount: 0, usdValue: 0 },
    ]);
  });
});

describe("resolveHypeMid", () => {
  it("returns the HYPE mid price", () => {
    expect(resolveHypeMid({ HYPE: "42.5" })).toBe(42.5);
  });

  it("throws instead of valuing staked HYPE at zero when the price is missing", () => {
    expect(() => resolveHypeMid({})).toThrow("HYPE price is unavailable");
    expect(() => resolveHypeMid(null)).toThrow("HYPE price is unavailable");
    expect(() => resolveHypeMid({ HYPE: "0" })).toThrow("HYPE price is unavailable");
  });
});
