import { expect, it } from "vitest";
import { attachFundBuys, DAY, estimatePaymentBalance, monthlyFundBuys, paymentBuybacks, summarizeBuys, totalBuys } from "./assistanceFund";

const hour = 3_600_000;
const history = {
  since: 0, asOf: 25 * hour,
  buys: [
    { time: 2 * hour, usd: 180, size: 3 },
    { time: hour, usd: 80, size: 1 },
    { time: hour - 1, usd: 50, size: 1 },
  ],
};

it("uses a rolling day and a size-weighted price, and can start at a payment", () => {
  expect(summarizeBuys(history)).toEqual({ usd: 260, size: 4, average: 65 });
  expect(summarizeBuys(history, 0).usd).toBe(310);
  expect(summarizeBuys(history, 3 * hour)).toEqual({ usd: 0, size: 0, average: null });
  expect(summarizeBuys(history, -1)).toBeNull();
});

it("splits buybacks at each transfer, including a fill exactly at the next payment only once", () => {
  const payments = [hour, 2 * hour, 3 * hour].map((time) => ({ time, amount: 10 }));
  const periods = paymentBuybacks(payments, history);
  expect(periods).toMatchObject([
    { until: 2 * hour, buybacks: { usd: 80, size: 1, estimated: false } },
    { until: 3 * hour, buybacks: { usd: 180, size: 3, estimated: false } },
    { until: undefined, buybacks: { usd: 0, size: 0, estimated: false } },
  ]);
});

it("estimates time left using only buys since receipt, including idle hours", () => {
  const fills = { ...history, asOf: 5 * hour };
  const [payment] = paymentBuybacks([{ time: hour, amount: 650 }], fills);
  expect(estimatePaymentBalance(payment, fills)).toEqual({
    remaining: 390, windowMs: 4 * hour, hourlyRate: 65, hoursLeft: 6,
  });
  const [next] = paymentBuybacks([{ time: 3 * hour, amount: 650 }], fills);
  expect(estimatePaymentBalance(next, fills)).toMatchObject({ remaining: 650, hourlyRate: 0, hoursLeft: null });
  expect(estimatePaymentBalance({ ...payment, amount: 250 }, fills)).toMatchObject({ remaining: 0, hoursLeft: 0 });
});

it("uses all post-payment buys for the balance and only the last 24h for older payment rates", () => {
  const [payment] = paymentBuybacks([{ time: 0, amount: 440 }], history);
  const estimate = estimatePaymentBalance(payment, history);
  expect(estimate.remaining).toBe(130);
  expect(estimate.windowMs).toBe(DAY);
  expect(estimate.hourlyRate).toBeCloseTo(260 / 24);
  expect(estimate.hoursLeft).toBeCloseTo(12);
  const idle = { ...history, asOf: 27 * hour };
  expect(estimatePaymentBalance(payment, idle)).toMatchObject({ remaining: 130, hourlyRate: 0, hoursLeft: null });
  expect(estimatePaymentBalance(payment, { ...history, since: 2 * hour })).toMatchObject({ hourlyRate: null, hoursLeft: null });
  expect(estimatePaymentBalance({ ...payment, buybacks: null }, history)).toBeNull();
  expect(estimatePaymentBalance(undefined, history)).toBeNull();
});

it("combines whole UTC days with exact recent fills without counting the overlapping day twice", () => {
  const payments = [89, DAY + 13, 3 * DAY + 11].map((time) => ({ time, amount: 10 }));
  const archive = [0, DAY, 2 * DAY].map((time) => ({ time, usd: 50, size: 1 }));
  const fills = {
    since: DAY + hour, asOf: 3 * DAY + hour,
    buys: [DAY + hour, 2 * DAY, 3 * DAY, 3 * DAY + 12].map((time) => ({ time, usd: 120, size: 2 })),
  };
  expect(paymentBuybacks(payments, fills, archive).map((p) => p.buybacks)).toMatchObject([
    { usd: 50, size: 1, estimated: true },
    { usd: 290, size: 5, estimated: true },
    { usd: 120, size: 2, estimated: false },
  ]);
  expect(paymentBuybacks(payments, null, archive)[0].buybacks.usd).toBe(50);
  expect(paymentBuybacks(payments, null, archive).at(-1).buybacks).toBeNull();
  expect(paymentBuybacks(payments, fills, archive.slice(2))[1].buybacks).toBeNull();
  expect(paymentBuybacks([{ time: hour }], fills, archive)[0].buybacks).toBeNull();
});

it("matches fills to UTC candles and distinguishes missing coverage from no buying", () => {
  const candles = [0, hour, 2 * hour, 3 * hour, 26 * hour].map((time) => ({ time }));
  const series = attachFundBuys(candles, { ...history, since: 1 }, hour);
  expect(series.map(({ usd }) => usd)).toEqual([null, 80, 180, 0, null]);
  expect(attachFundBuys(candles, null, hour).every(({ usd }) => usd === null)).toBe(true);
});

it("uses a whole archived day across the fill cutoff and counts the open day only once", () => {
  const start = Date.UTC(2026, 5, 23);
  const archive = [0, 1, 2].map((i) => ({ time: start + i * DAY, size: 3, usd: 150 }));
  const candles = archive.map(({ time }) => ({ time }));
  const series = attachFundBuys(candles, {
    since: start + DAY + hour, asOf: start + 2 * DAY + hour,
    buys: [{ time: start + 2 * DAY, size: 2, usd: 120 }, { time: start + DAY + hour, size: 1, usd: 50 }],
  }, DAY, archive);
  expect(series[0].estimated).toBe(true);
  expect(series[1]).toMatchObject({ estimated: false, buys: null, usd: 150 });
  expect(series[2].buys).toHaveLength(1);
  expect(totalBuys(series)).toEqual({ size: 8, usd: 420, average: 52.5 });
});

it("keeps calendar months aligned with OHLC, including leap days and unavailable amounts", () => {
  const start = Date.UTC(2024, 1, 28);
  const rows = [
    { time: start, open: 5, low: 3, high: 8, close: 4, size: 2, usd: 8, estimated: true },
    { time: start + DAY, open: 4, low: 4, high: 9, close: 7, size: 1, usd: 7 },
    { time: start + 2 * DAY, open: 7, low: 6, high: 8, close: 6, size: null, usd: null },
  ];
  const months = monthlyFundBuys(rows);
  expect(months).toMatchObject([
    { time: Date.UTC(2024, 1), open: 5, low: 3, high: 9, close: 7, size: 3, usd: 15, estimated: true },
    { time: Date.UTC(2024, 2), size: null, usd: null },
  ]);
  expect(months[0].days).toHaveLength(2);
  expect(totalBuys(months)).toBeNull();
});
