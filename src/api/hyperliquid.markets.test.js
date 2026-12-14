import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function markets(coins, markPx = 100) {
  return Response.json([
    { universe: coins.map((name) => ({ name })) },
    coins.map(() => ({ markPx, dayNtlVlm: 100 })),
  ]);
}

const candles = [0, 1, 2, 3].map((t) => ({ t, c: 100 + t }));

describe("market data freshness and coverage", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T13:17:26Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("preserves the source timestamp and renews both DEXes on the 15-second tick", async () => {
    const { fetchWatchMarkets, fetchRelativeStrengthMarkets } = await import("./hyperliquid");
    let price = 101;
    const fetch = vi.fn(async (_url, init) =>
      markets([JSON.parse(init.body).dex ? "xyz:NVDA" : "BTC"], price),
    );
    vi.stubGlobal("fetch", fetch);
    const fetchedAt = Date.now();
    await fetchRelativeStrengthMarkets();
    price = 102;
    vi.advanceTimersByTime(5_000);
    const cached = await fetchWatchMarkets();
    expect(cached.asOf).toBe(fetchedAt);
    expect(cached.markets.map((market) => market.markPx)).toEqual([101, 101]);
    vi.advanceTimersByTime(10_000);
    const fresh = await fetchWatchMarkets();
    expect(fresh.asOf).toBe(fetchedAt + 15_000);
    expect(fresh.markets.map((market) => market.markPx)).toEqual([102, 102]);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("flags an unavailable TradFi feed and retries it without discarding crypto prices", async () => {
    const { fetchWatchMarkets } = await import("./hyperliquid");
    let unavailable = true;
    const fetch = vi.fn(async (_url, init) => {
      if (!JSON.parse(init.body).dex) return markets(["BTC"]);
      return unavailable ? new Response(null, { status: 503 }) : markets(["xyz:NVDA"]);
    });
    vi.stubGlobal("fetch", fetch);
    expect(await fetchWatchMarkets()).toMatchObject({ tradfiUnavailable: true, markets: [{ symbol: "BTC" }] });
    unavailable = false;
    expect(await fetchWatchMarkets()).toMatchObject({
      tradfiUnavailable: false,
      markets: [{ symbol: "BTC" }, { symbol: "NVDA" }],
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("shares hourly candles across charts while refreshing the open candle after one minute", async () => {
    const { fetchRelativeStrengthUniverse, fetchWatchSparklines, fetchHourlyCandles } = await import("./hyperliquid");
    const requests = [];
    vi.stubGlobal("fetch", async (_url, init) => {
      const { type, req } = JSON.parse(init.body);
      if (type === "metaAndAssetCtxs") return markets(["BTC", "HYPE"]);
      requests.push(req);
      return Response.json(candles);
    });
    await fetchRelativeStrengthUniverse({ chartWindow: "24h" });
    vi.advanceTimersByTime(500);
    await fetchRelativeStrengthUniverse({ chartWindow: "24h", benchmarkSymbol: "BTC" });
    await fetchWatchSparklines(["BTC", "HYPE"]);
    expect(requests).toHaveLength(2);
    expect(requests[0].startTime).toBe(Date.parse("2026-02-28T13:00:00Z"));
    vi.advanceTimersByTime(59_500);
    await fetchHourlyCandles({ coin: "BTC", chartWindow: "24h" });
    expect(requests).toHaveLength(3);
  });

  it("bounds concurrent custom-model requests and lists missing or incomplete candles", async () => {
    const { fetchRelativeStrengthUniverse } = await import("./hyperliquid");
    const symbols = Array.from({ length: 24 }, (_, index) => `T${index}`);
    let concurrent = 0;
    let peak = 0;
    vi.stubGlobal("fetch", async (_url, init) => {
      const { type, req } = JSON.parse(init.body);
      if (type === "metaAndAssetCtxs") return markets(symbols);
      concurrent++;
      peak = Math.max(peak, concurrent);
      await Promise.resolve();
      concurrent--;
      if (req.coin === "T0") return new Response(null, { status: 429 });
      return Response.json(req.coin === "T1" ? candles.slice(0, 2) : candles);
    });
    const includedSymbols = [...symbols, "DELISTED"];
    const result = await fetchRelativeStrengthUniverse({ includedSymbols });
    expect(peak).toBe(6);
    expect(result.requestedSymbols).toEqual(includedSymbols);
    expect(result.missingSymbols).toEqual(["T0", "T1", "DELISTED"]);
    expect(result.assets.map((asset) => asset.symbol)).toEqual(symbols.slice(2));
    await expect(fetchRelativeStrengthUniverse({ includedSymbols: ["T0", "T1"] })).rejects.toThrow("candles");
    await expect(fetchRelativeStrengthUniverse({ includedSymbols: ["DELISTED"] })).rejects.toThrow("candles");
  });

  it("retries missing listings and short HTTP 200 results without refetching valid history", async () => {
    const { fetchRelativeStrengthUniverse } = await import("./hyperliquid");
    const includedSymbols = ["BTC", "ETH", "SOL"];
    let recovered = false;
    const requests = [];
    vi.stubGlobal("fetch", async (_url, init) => {
      const { type, req } = JSON.parse(init.body);
      requests.push(req?.coin ?? type);
      if (type === "metaAndAssetCtxs") return markets(recovered ? includedSymbols : ["BTC", "ETH"]);
      return Response.json(!recovered && req.coin === "ETH" ? candles.slice(0, 2) : candles);
    });
    const partial = await fetchRelativeStrengthUniverse({ includedSymbols });
    expect(partial.missingSymbols).toEqual(["ETH", "SOL"]);
    expect(requests).toEqual(["metaAndAssetCtxs", "BTC", "ETH"]);
    recovered = true;
    requests.length = 0;
    const complete = await fetchRelativeStrengthUniverse({ includedSymbols, retryMissing: true });
    expect(complete.missingSymbols).toEqual([]);
    expect(complete.assets.map((asset) => asset.symbol)).toEqual(includedSymbols);
    expect(requests).toEqual(["metaAndAssetCtxs", "ETH", "SOL"]);
    requests.length = 0;
    await fetchRelativeStrengthUniverse({ includedSymbols });
    expect(requests).toEqual([]);
  });

  it("retries all missing candles after a complete failure", async () => {
    const { fetchRelativeStrengthUniverse } = await import("./hyperliquid");
    let recovered = false;
    vi.stubGlobal("fetch", async (_url, init) => {
      if (JSON.parse(init.body).type === "metaAndAssetCtxs") return markets(["BTC"]);
      return Response.json(recovered ? candles : [{ t: 0, c: 0 }, ...candles]);
    });
    await expect(fetchRelativeStrengthUniverse()).rejects.toThrow("candles");
    recovered = true;
    expect((await fetchRelativeStrengthUniverse({ retryMissing: true })).missingSymbols).toEqual([]);
  });
});
