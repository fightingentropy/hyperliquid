import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSISTANCE_FUND } from "../lib/usdcRevenue";
import { createFundBuysLoader, fetchFundDay } from "./fundBuys";
import { fetchRecentUserFills, fetchUserFillsByTime } from "./hyperliquid";

vi.mock("./hyperliquid", () => ({
  USER_FILLS_PAGE_SIZE: 2000,
  fetchRecentUserFills: vi.fn(),
  fetchUserFillsByTime: vi.fn(),
}));

const now = Date.UTC(2027, 0, 1);
const week = 7 * 86_400_000;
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
    expect(fetchRecentUserFills).toHaveBeenCalledWith({ user: ASSISTANCE_FUND, startTime: now - week });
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

  it("keeps partial coverage and the last successful poll through a failed refresh", async () => {
    const load = createFundBuysLoader();
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [fill], fillsFrom: now - 1_000 });
    const initial = await load();
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
    await expect(load()).rejects.toThrow("offline");
    vi.advanceTimersByTime(20_000);
    expect(await load()).toEqual({ buys: initial.buys, since: now - 1_000, asOf: now + 40_000 });
    expect(fetchUserFillsByTime.mock.lastCall[0].startTime).toBe(now - 60_000);
  });

  it("reloads history after a full incremental page or a long pause", async () => {
    const load = createFundBuysLoader();
    await load();
    vi.advanceTimersByTime(20_000);
    fetchUserFillsByTime.mockResolvedValueOnce(Array(2000).fill(fill));
    fetchRecentUserFills.mockResolvedValueOnce({ fills: [fill], fillsFrom: now });
    expect((await load()).since).toBe(now);
    vi.advanceTimersByTime(3_600_000);
    expect((await load()).since).toBe(Date.now() - week);
    expect(fetchRecentUserFills).toHaveBeenCalledTimes(3);
    expect(fetchUserFillsByTime).toHaveBeenCalledTimes(1);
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
