const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const HYPE_LAUNCH = Date.UTC(2024, 10, 29);
// https://app.strata-terminal.com/buybacks/hype
const EXACT_FROM = Date.UTC(2026, 5, 24);

export const FUND_INTERVALS = {
  "5m": { ms: HOUR / 12, count: 36 },
  "15m": { ms: HOUR / 4, count: 32 },
  "1h": { ms: HOUR, count: 30 },
  "4h": { ms: HOUR * 4, count: 42 },
  "30D": { ms: DAY, count: 30 },
  All: { ms: DAY, start: HYPE_LAUNCH },
};

export function totalBuys(rows) {
  let usd = 0;
  let size = 0;
  for (const row of rows) {
    if (row.usd == null || row.size == null) return null;
    usd += row.usd;
    size += row.size;
  }
  return { usd, size, average: size ? usd / size : null };
}

export function summarizeBuys(history, start = history?.asOf - DAY) {
  if (!history || start < history.since || start > history.asOf) return null;
  return totalBuys(history.buys.filter((buy) => buy.time >= start));
}

// AQAv2 transfers settle just after UTC midnight. Outside fill coverage, use
// daily totals only for boundaries in that first second, never a partial day.
function paymentWindow(start, end, history, days) {
  if (end == null && !history) return null;
  const since = history?.since ?? Infinity;
  const boundary = (time) => time >= since ? time : time % DAY < 1000 ? time - time % DAY : null;
  let from = boundary(start);
  const to = end == null ? history.asOf + 1 : boundary(end);
  if (from == null || to == null || from >= to) return null;

  const rows = [];
  while (from < to && from < since) {
    const day = days.get(from);
    if (!day || from + DAY > to) return null;
    rows.push(day);
    from += DAY;
  }
  const estimated = rows.length > 0;
  if (from < to) {
    if (to > history.asOf + 1) return null;
    rows.push(...history.buys.filter((buy) => buy.time >= from && buy.time < to));
  }
  const totals = totalBuys(rows);
  return totals && { ...totals, estimated };
}

export function paymentBuybacks(payments, history, archive) {
  const days = new Map(archive?.map((row) => [row.time, row]));
  return (payments ?? []).map((payment, index) => {
    const until = payments[index + 1]?.time;
    return { ...payment, until, buybacks: paymentWindow(payment.time, until, history, days) };
  });
}

// USDC is pooled. Estimate the unspent amount by counting every HYPE buy
// against the latest transfer first, without adding subsequent deposits.
export function estimatePaymentBalance(payment, history) {
  if (!payment?.buybacks || payment.until != null || !history || payment.time > history.asOf) return null;

  const remaining = Math.max(0, payment.amount - payment.buybacks.usd);
  const windowMs = Math.min(DAY, history.asOf - payment.time);
  const recent = windowMs === DAY ? summarizeBuys(history) : payment.buybacks;
  const hourlyRate = recent && windowMs > 0 ? recent.usd * HOUR / windowMs : null;
  const hoursLeft = remaining === 0 ? 0 : hourlyRate > 0 ? remaining / hourlyRate : null;
  return { remaining, windowMs, hourlyRate, hoursLeft };
}

// Prefer fills for entire covered candles and use the archive for older days.
// A partially covered day must never have its fills added to a daily total.
export function attachFundBuys(candles, history, ms, archive) {
  const days = new Map(archive?.map((row) => [row.time, row]));
  const byTime = new Map();
  for (const buy of history?.buys ?? []) {
    const time = Math.floor(buy.time / ms) * ms;
    if (!byTime.has(time)) byTime.set(time, []);
    byTime.get(time).push(buy);
  }
  return candles.map((candle) => {
    if (history && candle.time >= history.since && candle.time <= history.asOf) {
      const buys = byTime.get(candle.time) ?? [];
      return { ...candle, buys, ...totalBuys(buys) };
    }
    const day = ms === DAY && days.get(candle.time);
    return {
      ...candle, buys: null, usd: day?.usd ?? null, size: day?.size ?? null,
      estimated: Boolean(day) && candle.time < EXACT_FROM,
    };
  });
}

// Exchange 1M candles are fixed 30-day periods. Fold daily candles into UTC
// calendar months so the price range and the buybacks cover the same dates.
export function monthlyFundBuys(days) {
  const months = new Map();
  for (const day of days) {
    const date = new Date(day.time);
    const time = Date.UTC(date.getUTCFullYear(), date.getUTCMonth());
    if (!months.has(time)) months.set(time, []);
    months.get(time).push(day);
  }
  return Array.from(months, ([time, rows]) => ({
    time,
    open: rows[0].open,
    high: Math.max(...rows.map((row) => row.high)),
    low: Math.min(...rows.map((row) => row.low)),
    close: rows.at(-1).close,
    days: rows,
    estimated: rows.some((row) => row.estimated),
    ...(totalBuys(rows) ?? { usd: null, size: null }),
  }));
}
