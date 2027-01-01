import { ASSISTANCE_FUND } from "../lib/usdcRevenue";
import { DAY, totalBuys } from "../lib/assistanceFund";
import { fetchAllUserFills, fetchRecentUserFills, fetchUserFillsByTime, USER_FILLS_PAGE_SIZE } from "./hyperliquid";
import { requestJson } from "./request";

export const HYPE_SPOT = "@107";
export const HISTORY_MS = 7 * DAY;
const OVERLAP_MS = 60_000;
const RELOAD_AFTER_MS = 3_600_000;

function normalizeBuy(fill) {
  if (fill?.coin !== HYPE_SPOT || fill.side !== "B" || fill.tid == null) return null;
  const tid = Number(fill.tid);
  const time = Number(fill.time);
  const price = Number(fill.px);
  const size = Number(fill.sz);
  const usd = price * size;
  if (!Number.isSafeInteger(tid) || !Number.isFinite(time) ||
      !(price > 0 && size > 0) || !Number.isFinite(usd)) return null;
  return { time, price, size, usd, hash: fill.hash, tid };
}

export async function fetchFundHistory() {
  const rows = await requestJson("/api/fund-history");
  if (!Array.isArray(rows) || !rows.length) throw new Error("Missing Assistance Fund archive.");
  return rows;
}

// The exchange's retention limit may cut through a day. Only show the
// individual trades if they account for the entire published daily amount.
export async function fetchFundDay(day) {
  const batch = await fetchUserFillsByTime({
    user: ASSISTANCE_FUND, startTime: day.time, endTime: day.time + DAY - 1,
  });
  const buys = batch.map(normalizeBuy).filter(Boolean).sort((a, b) => b.time - a.time);
  const { size, usd } = totalBuys(buys);
  return Math.abs(size - day.size) < 0.001 && Math.abs(usd - day.usd) < 0.01 ? buys : null;
}

export function createFundBuysLoader() {
  let snapshot = null;

  return async function loadFundBuys() {
    const asOf = Date.now();
    const startTime = asOf - HISTORY_MS;
    const previous = snapshot;
    let since = startTime;
    let fills;
    const buysById = new Map();

    // Re-read a short overlap for delayed fills. A full page may leave a gap
    // before the newest buys, so rebuild the window in that case.
    if (previous && asOf - previous.asOf < RELOAD_AFTER_MS) {
      const batch = await fetchUserFillsByTime({
        user: ASSISTANCE_FUND,
        startTime: previous.asOf - OVERLAP_MS,
        endTime: asOf,
      });
      if (!Array.isArray(batch)) throw new Error("Invalid Assistance Fund fills.");
      if (batch.length < USER_FILLS_PAGE_SIZE) {
        fills = batch;
        since = Math.max(startTime, previous.since);
        for (const buy of previous.buys) {
          if (buy.time >= since) buysById.set(buy.tid, buy);
        }
      }
    }

    if (!fills) {
      const recent = await fetchRecentUserFills({ user: ASSISTANCE_FUND, startTime });
      fills = recent.fills;
      since = recent.fillsFrom ?? startTime;
    }

    // The weekly request budget can leave us with less than a day. Fill just
    // that gap, retrying on later polls until we reach the inclusive boundary.
    const dayStart = asOf - DAY;
    if (since > dayStart) {
      const earlier = await fetchAllUserFills({
        user: ASSISTANCE_FUND,
        startTime: dayStart,
        maxPages: 4, // Up to 10,000 retained fills including the latest 2,000.
        fetchPage: (params) => fetchUserFillsByTime({ ...params, endTime: since }),
      });
      if (earlier.some((fill) => Number(fill.time) === since)) {
        fills = earlier.concat(fills);
        since = dayStart;
      }
    }

    for (const fill of fills) {
      const buy = normalizeBuy(fill);
      if (buy && buy.time >= since && buy.time <= asOf) buysById.set(buy.tid, buy);
    }
    const buys = [...buysById.values()].sort((a, b) => b.time - a.time);
    const result = { buys, since, asOf };
    if (!snapshot || asOf >= snapshot.asOf) snapshot = result;
    return result;
  };
}
