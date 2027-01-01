import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, summarizeBuys } from "../lib/assistanceFund";
import { ASSISTANCE_FUND } from "../lib/usdcRevenue";
import { createFundBuysLoader, fetchFundDay } from "./fundBuys";
import { fetchRecentUserFills, fetchUserFillsByTime } from "./hyperliquid";

vi.mock("./hyperliquid", async (importOriginal) => ({
  ...await importOriginal(),
  fetchRecentUserFills: vi.fn(),
  fetchUserFillsByTime: vi.fn(),
}));

const now = Date.UTC(2027, 0, 1);
const week = 7 * DAY;
const fill = { coin: "@107", side: "B", tid: "1", time: now, px: "70.25", sz: "2", hash: "0xabc" };

describe("Assistance Fund buys", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now });
    fetchRecentUserFills.mockResolvedValue({ fills: [fill], fillsFrom: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("keeps only valid spot HYPE buys in the week, newest first", async () => {
    fetchRecentUserFills.mockResolvedValueOnce({
      fills: [
        { ...fill, tid: 2, time: now - week },
        { ...fill, tid: 3, time: now - week - 1 },
        { ...fill, tid: 4, coin: "HYPE" },
        { ...fill, tid: 5, side: "A" },
        { ...fill, tid: 6, px: "unknown" },
        { ...fill, tid: 7, sz: "0" },
        fill,
      ],
      fillsFrom: null,
    });
    const result = await createFundBuysLoader()();
    expect(fetchRecentUserFills).toHaveBeenCalledWith({ user: ASSISTANCE_FUND, startTime: now - week, maxPages: 1 });
    expect(result).toEqual({
      since: now - week,
      asOf: now,
      buys: [
        { time: now, price: 70.25, size: 2, usd: 140.5, hash: fill.hash, tid: 1 },
        { time: now - week, price: 70.25, size: 2, usd: 140.5, hash: fill.hash, tid: 2 },
      ],
    });
  });

  it("merges overlapping fills by trade ID, retains late fills and expires old buys", async () => {
    const load = createFundBuysLoader();
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [fill, { ...fill, tid: 2, time: now - week }], fillsFrom: null });
    await load();
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockResolvedValueOnce([
      { ...fill, tid: 3, time: now - 5_000 },
      { ...fill, tid: 1 },
      { ...fill, tid: 4, time: now + 10_000 },
    ]);
    const result = await load();
    expect(fetchUserFillsByTime).toHaveBeenCalledWith({
      user: ASSISTANCE_FUND, startTime: now - 60_000, endTime: now + 20_000,
    });
    expect(result.buys.map((buy) => buy.tid)).toEqual([4, 1, 3]);
    expect(result.since).toBe(now + 20_000 - week);
  });

  it("loads a quiet week before a busy latest page without changing the rolling 24h totals", async () => {
    const load = createFundBuysLoader();
    const latest = Array.from({ length: 2000 }, (_, i) => ({ ...fill, tid: 5000 + i, time: now - 2000 + i }));
    const earlier = Array.from({ length: 2000 }, (_, i) => ({ ...fill, tid: i + 1, time: now - week - 1 + i }));
    const boundary = latest[0];
    fetchRecentUserFills.mockResolvedValueOnce({ fills: latest, fillsFrom: boundary.time });
    fetchUserFillsByTime.mockResolvedValueOnce(earlier).mockResolvedValueOnce([
      earlier.at(-1), { ...fill, tid: 3000, time: now - DAY }, boundary,
    ]);
    const result = await load();
    expect(fetchUserFillsByTime.mock.calls.map(([params]) => params)).toEqual([
      { user: ASSISTANCE_FUND, startTime: now - week - DAY, endTime: boundary.time },
      { user: ASSISTANCE_FUND, startTime: earlier.at(-1).time, endTime: boundary.time },
    ]);
    expect(result.since).toBe(now - week);
    expect(result.buys).toHaveLength(4000);
    expect(result.buys.at(-1).time).toBe(now - week);
    expect(summarizeBuys(result).size).toBe(2001 * 2);

    vi.advanceTimersByTime(600_000);
    fetchUserFillsByTime.mockResolvedValueOnce([]);
    expect((await load()).buys).toHaveLength(2001);
    expect(fetchUserFillsByTime).toHaveBeenCalledTimes(3);
  });

  it("keeps all retained days without reporting a complete week when the exchange cuts it short", async () => {
    const first = { ...fill, tid: 2, time: now - 4 * DAY };
    const latest = { ...fill, tid: 3, time: now - 2 * DAY };
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [latest, fill], fillsFrom: latest.time });
    fetchUserFillsByTime.mockResolvedValueOnce([first, latest]);
    const result = await createFundBuysLoader()();
    expect(result.since).toBe(first.time);
    expect(summarizeBuys(result, now - week)).toBeNull();
    expect(summarizeBuys(result).size).toBe(2);
  });

  it("keeps the rolling day after a weekly timeout and recovers the week on the next poll", async () => {
    const load = createFundBuysLoader();
    const oldest = { ...fill, tid: 2, time: now - 8 * 3_600_000 };
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [oldest, fill], fillsFrom: oldest.time });
    fetchUserFillsByTime.mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce([{ ...fill, tid: 3, time: now - DAY }, oldest]);
    const result = await load();
    expect(fetchUserFillsByTime).toHaveBeenCalledWith({
      user: ASSISTANCE_FUND, startTime: now - DAY, endTime: oldest.time,
    });
    expect(result.since).toBe(now - DAY);
    expect(result.buys.map((buy) => buy.tid)).toEqual([1, 2, 3]);
    expect(summarizeBuys(result)).toEqual({ usd: 421.5, size: 6, average: 70.25 });

    vi.advanceTimersByTime(600_000);
    fetchUserFillsByTime.mockResolvedValueOnce([fill]).mockResolvedValueOnce([
      { ...fill, tid: 4, time: now - week }, { ...fill, tid: 3, time: now - DAY }, oldest,
    ]);
    const recovered = await load();
    expect(recovered.since).toBe(Date.now() - week);
    expect(recovered.buys.map((buy) => buy.tid)).toEqual([1, 2, 3]);
    expect(summarizeBuys(recovered).usd).toBe(281);
    expect(fetchUserFillsByTime.mock.lastCall[0].endTime).toBe(oldest.time);
  });

  it("keeps 24h totals unavailable if the older pages never reach the latest trades", async () => {
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [fill], fillsFrom: now });
    const page = Array.from({ length: 2000 }, (_, i) => ({ ...fill, tid: i + 2, time: now - DAY + i }));
    fetchUserFillsByTime.mockResolvedValue(page);
    const result = await createFundBuysLoader()();
    expect(fetchUserFillsByTime).toHaveBeenCalledTimes(4);
    expect(result.buys).toHaveLength(1);
    expect(result.since).toBe(now);
    expect(summarizeBuys(result)).toBeNull();
  });

  it("retries a partial day from the last successful poll after a failed refresh", async () => {
    const load = createFundBuysLoader();
    const oldest = { ...fill, time: now - 1_000 };
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [oldest], fillsFrom: oldest.time });
    fetchUserFillsByTime.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const initial = await load();
    expect(summarizeBuys(initial)).toBeNull();
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockRejectedValueOnce(new Error("offline"));
    await expect(load()).rejects.toThrow("offline");
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([oldest]);
    const result = await load();
    expect(fetchUserFillsByTime).toHaveBeenCalledWith({
      user: ASSISTANCE_FUND, startTime: now - 60_000, endTime: now + 40_000,
    });
    expect(result).toEqual({ buys: initial.buys, since: now + 40_000 - DAY, asOf: now + 40_000 });
  });

  it("reloads history after a full incremental page or a long pause", async () => {
    const load = createFundBuysLoader();
    await load();
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockResolvedValueOnce(Array(2000).fill(fill)).mockResolvedValue([]);
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [fill], fillsFrom: now });
    expect((await load()).since).toBe(now);
    vi.advanceTimersByTime(3_600_000);
    expect((await load()).since).toBe(Date.now() - week);
    expect(fetchRecentUserFills).toHaveBeenCalledTimes(3);
    expect(fetchUserFillsByTime).toHaveBeenCalledTimes(3);
  });

  it("only drills into old days when HYPE/USDC fills match both archived amounts", async () => {
    const day = { time: now, size: 2, usd: 140.5 };
    fetchUserFillsByTime.mockResolvedValue([fill, { ...fill, tid: 2, coin: "@207" }]);
    expect(await fetchFundDay(day)).toHaveLength(1);
    expect(fetchUserFillsByTime).toHaveBeenCalledWith({
      user: ASSISTANCE_FUND, startTime: now, endTime: now + 86_400_000 - 1,
    });
    expect(await fetchFundDay({ ...day, usd: 145 })).toBeNull();
    expect(await fetchFundDay({ ...day, size: 3 })).toBeNull();
  });
});
