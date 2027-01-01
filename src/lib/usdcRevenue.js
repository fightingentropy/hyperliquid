// https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/aligned-quote-assets
// The first active UTC snapshot is Aug 27. Days 1–30 pay on day 38 (Oct 3).
export const USDC_INTEREST_START = Date.UTC(2026, 7, 27);
export const USDC_INTEREST_ACCOUNT = "0x5000000000000000000000000000000000000000";
export const ASSISTANCE_FUND = "0xfefefefefefefefefefefefefefefefefefefefe";
const DAY = 86_400_000;
const PERIOD = 30 * DAY;
const DUE_OFFSET = PERIOD - DAY + 8 * DAY;

const TRADING_FEES = ["Perp Fees", "Spot Fees", "Outcome Fees"];
const USDC_YIELD = "AQAv2 - USDC Yields";

export function parseProtocolRevenue(rows, now = Date.now()) {
  const byDay = new Map();
  for (const [seconds, labels] of rows) {
    const time = seconds * 1000;
    if (time < USDC_INTEREST_START || time + DAY > now) continue;

    // DefiLlama already includes an estimate for USDC. Drop that component
    // and use Hyperliquid's exact daily accrual once, regardless of payout date.
    if (!Number.isFinite(labels?.[USDC_YIELD]) ||
        !TRADING_FEES.every((key) => Number.isFinite(labels[key])) ||
        !Object.values(labels).every(Number.isFinite)) continue;

    const trading = TRADING_FEES.reduce((sum, key) => sum + labels[key], 0);
    const other = Object.entries(labels).reduce((sum, [key, amount]) =>
      key === USDC_YIELD || TRADING_FEES.includes(key) ? sum : sum + amount, 0);
    byDay.set(time, { trading, other });
  }
  if (!byDay.size) throw new Error("No complete protocol revenue data.");
  return byDay;
}

// parseUsdcInterest guarantees consecutive UTC days starting at activation.
// Finish on the latest shared date. Never fill missing fees with zero.
export function summarizeRevenueMix(days, byDay, windowDays) {
  if (!byDay) return null;
  const endIndex = days.findLastIndex(({ time }) => byDay.has(time));
  const startIndex = windowDays === "all" ? 0 : endIndex + 1 - windowDays;
  if (endIndex < 0 || startIndex < 0) return null;

  let interest = 0;
  let trading = 0;
  let other = 0;
  for (const day of days.slice(startIndex, endIndex + 1)) {
    const revenue = byDay.get(day.time);
    if (!revenue) return null;
    interest += day.interest;
    trading += revenue.trading;
    other += revenue.other;
  }
  const total = interest + trading + other;
  if (total <= 0) return null;
  return { start: days[startIndex].time, end: days[endIndex].time, total, interest, trading, other };
}

function periodStatus(period, latestDay) {
  if (period.earned === null) return null;
  if (period.end > latestDay) return "Accruing";
  if (period.paid === null) return null;
  // Allow for sub-micro USDC differences when summing decimal strings.
  if (period.earned - period.paid < 0.000001) return "Paid";
  if (period.paid > 0) return "Partial";
  return period.due <= latestDay ? "Due" : "Scheduled";
}

export function parseUsdcInterest(history) {
  const days = history
    .filter((row) => row?.[1]?.active === true)
    .map(([date, entry]) => ({
      time: Date.parse(date),
      // Hyperliquid already reports the protocol's share of interest.
      interest: Number(entry.interest ?? NaN),
      supply: Number(entry.usdcSupply ?? NaN),
      rate: Number(entry.effectiveRate ?? NaN),
    }))
    .sort((a, b) => a.time - b.time);

  // Don't present a truncated history as a lifetime total or mark an
  // incomplete period as fully paid. The polling hook keeps the last good data.
  if (!days.length || days.some((day, i) =>
    day.time !== USDC_INTEREST_START + i * DAY || !Number.isFinite(day.interest)
  )) {
    throw new Error("Incomplete USDC interest history.");
  }
  return days;
}

// Funding the interest account isn't revenue. Only count its USDC sends
// to the fund. A settlement can span days and all system hashes are zero.
export function parseUsdcPayments(ledger) {
  return ledger
    .filter(({ delta }) =>
      delta?.type === "send" && delta.token === "USDC" &&
      delta.user.toLowerCase() === USDC_INTEREST_ACCOUNT &&
      delta.destination.toLowerCase() === ASSISTANCE_FUND
    )
    .map(({ time, delta }) => ({ time, amount: Number(delta.amount) }))
    .filter(({ time, amount }) =>
      Number.isFinite(time) && time >= USDC_INTEREST_START + DUE_OFFSET &&
      Number.isFinite(amount) && amount > 0
    )
    .sort((a, b) => a.time - b.time);
}

export function buildUsdcRevenue(interestDays, payments) {
  const periods = new Map();
  const paidByDay = new Map();
  let earned = interestDays ? 0 : null;
  let paid = payments ? 0 : null;

  function periodFor(time) {
    const index = Math.floor((time - USDC_INTEREST_START) / PERIOD);
    const start = USDC_INTEREST_START + index * PERIOD;
    if (!periods.has(start)) {
      periods.set(start, {
        start,
        end: start + PERIOD - DAY,
        due: start + DUE_OFFSET,
        earned: null,
        paid: payments ? 0 : null,
        lastPayment: null,
        transfers: [],
      });
    }
    return periods.get(start);
  }

  for (const { time, amount } of payments ?? []) {
    const period = periodFor(time - DUE_OFFSET);
    period.paid += amount;
    period.lastPayment = time;
    period.transfers.push({ time, amount });
    paid += amount;
    const day = Math.floor(time / DAY) * DAY;
    paidByDay.set(day, (paidByDay.get(day) ?? 0) + amount);
  }

  let paidToDate = 0;
  const days = (interestDays ?? []).map((day) => {
    const period = periodFor(day.time);
    period.earned = (period.earned ?? 0) + day.interest;
    earned += day.interest;
    paidToDate += paidByDay.get(day.time) ?? 0;
    return { ...day, earned, paid: payments ? paidToDate : null };
  });

  const latest = days.at(-1);
  for (const period of periods.values()) {
    period.status = periodStatus(period, latest?.time);
  }

  return {
    earned,
    paid,
    outstanding: earned === null || paid === null ? null : Math.max(0, earned - paid),
    days,
    periods: [...periods.values()].sort((a, b) => b.start - a.start),
  };
}
