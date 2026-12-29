import { describe, expect, it } from "vitest";
import {
  buildUsdcRevenue,
  parseProtocolRevenue,
  parseUsdcInterest,
  parseUsdcPayments,
  summarizeRevenueMix,
} from "./usdcRevenue";

const interestAccount = "0x5000000000000000000000000000000000000000";
const fund = "0xfefefefefefefefefefefefefefefefefefefefe";
const depositor = "0x8536a52900b5e7b23b08d6dcc50fd5689b5e270c";
const start = Date.parse("2026-08-27");

function history(days) {
  return Array.from({ length: days + 1 }, (_, i) => [
    new Date(start + (i - 1) * 86_400_000).toISOString().slice(0, 10),
    { active: i > 0, interest: "500000", usdcSupply: "5000000000", effectiveRate: "0.0365" },
  ]);
}

function transfer(date, amount, overrides = {}) {
  return {
    time: Date.parse(date),
    hash: "0x" + "0".repeat(64),
    delta: {
      type: "send", user: interestAccount, destination: fund, token: "USDC", nonce: 0,
      amount: String(amount), ...overrides,
    },
  };
}

describe("USDC reserve revenue", () => {
  it("counts only active days and schedules payment eight days after each 30-day period", () => {
    const { days, periods, earned } = buildUsdcRevenue(parseUsdcInterest(history(31)), []);

    expect(days).toHaveLength(31);
    expect(days[0]).toMatchObject({ time: start, interest: 500_000, supply: 5e9, rate: 0.0365 });
    expect(earned).toBe(15_500_000);
    expect(periods).toMatchObject([
      { start: Date.parse("2026-09-26"), earned: 500_000, status: "Accruing" },
      {
        start, end: Date.parse("2026-09-25"), due: Date.parse("2026-10-03"),
        earned: 15_000_000, paid: 0, status: "Scheduled", lastPayment: null,
      },
    ]);
  });

  it("combines split payouts with identical system hashes and excludes deposits and unrelated sends", () => {
    const payments = parseUsdcPayments([
      transfer("2026-10-03", 2),
      transfer("2026-10-03", 15_000_001, { user: depositor, destination: interestAccount }),
      transfer("2026-10-04", 14_999_998),
      transfer("2026-10-04", 1, { token: "LIQD" }),
      transfer("2026-10-04", 4, { destination: depositor }),
      transfer("2026-11-02", 3.25),
    ]);
    const result = buildUsdcRevenue(parseUsdcInterest(history(70)), payments);

    expect(result).toMatchObject({ earned: 35_000_000, paid: 15_000_003.25, outstanding: 19_999_996.75 });
    expect(result.days[37].paid).toBe(2);
    expect(result.days[38].paid).toBe(15_000_000);
    expect(result.periods).toMatchObject([
      { status: "Accruing", paid: 0 },
      { status: "Partial", paid: 3.25, due: Date.parse("2026-11-02") },
      { status: "Paid", paid: 15_000_000, lastPayment: Date.parse("2026-10-04") },
    ]);
  });

  it("keeps earned interest visible when the ledger is unavailable", () => {
    const result = buildUsdcRevenue(parseUsdcInterest(history(30)), null);
    expect(result).toMatchObject({ earned: 15_000_000, paid: null, outstanding: null });
    expect(result.periods[0]).toMatchObject({ paid: null, status: null });
  });

  it("does not fill in missing interest or drop payments if the history is incomplete", () => {
    expect(() => parseUsdcInterest(history(30).slice(2))).toThrow(/incomplete/i);
    const result = buildUsdcRevenue(null, parseUsdcPayments([transfer("2026-10-04", 123)]));
    expect(result).toMatchObject({ earned: null, paid: 123, outstanding: null });
    expect(result.periods[0]).toMatchObject({ earned: null, status: null });
  });
});

describe("share of protocol revenue", () => {
  const days = parseUsdcInterest(history(4));
  function fees(day, extra = {}) {
    return [days[day].time / 1000, {
      "Perp Fees": 900_000,
      "Spot Fees": 80_000,
      "Outcome Fees": 20_000,
      "Order Priority Fees": 100_000,
      "AQAv2 - USDC Yields": 499_995,
      ...extra,
    }];
  }

  it("matches complete UTC days and replaces the estimated USDC yield exactly once", () => {
    const byDay = parseProtocolRevenue([
      fees(0), fees(1), fees(2, { "Spot Deployment Auction Burns": 25_000 }), fees(3),
    ], days[3].time + 1);
    const mix = summarizeRevenueMix(days, byDay, 2);
    expect(mix).toEqual({
      start: days[1].time, end: days[2].time,
      interest: 1_000_000, trading: 2_000_000, other: 225_000, total: 3_225_000,
    });
    expect(summarizeRevenueMix(days, byDay, "all").total).toBe(4_825_000);
  });

  it("never reports a full window when a date or a required fee category is missing", () => {
    const byDay = parseProtocolRevenue([fees(0), fees(1, { "Spot Fees": null }), fees(2)], days[3].time);
    expect(summarizeRevenueMix(days, byDay, 1).end).toBe(days[2].time);
    expect(summarizeRevenueMix(days, byDay, 2)).toBeNull();
    expect(summarizeRevenueMix(days, byDay, "all")).toBeNull();
    expect(summarizeRevenueMix(days, byDay, 7)).toBeNull();
    expect(() => parseProtocolRevenue([], days[3].time)).toThrow(/no complete/i);
  });
});
