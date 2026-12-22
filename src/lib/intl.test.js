import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDate, formatNumber } from "./intl";

const TIME = { hour: "2-digit", minute: "2-digit" };

describe("cached Intl formatters", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("matches a fresh formatter for each set of options", () => {
    for (const options of [{ maximumFractionDigits: 0 }, { maximumFractionDigits: 3 }, { notation: "compact" }]) {
      for (const value of [0, -0, 1234.5678, -9_876_543.21, 1e21]) {
        expect(formatNumber(value, "en-US", options)).toBe(new Intl.NumberFormat("en-US", options).format(value));
      }
    }
    expect(formatNumber(1234.5, "de-DE", { maximumFractionDigits: 1 })).toBe("1.234,5");
  });

  it("matches toLocaleString for dates, including invalid ones", () => {
    const options = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
    for (const time of [0, Date.UTC(2026, 0, 5, 12), Date.UTC(2026, 6, 5, 23, 59), null, NaN]) {
      expect(formatDate(time, "en-US", options)).toBe(new Date(time).toLocaleString("en-US", options));
    }
  });

  it("builds a formatter only once", () => {
    const { NumberFormat } = Intl;
    const build = vi.spyOn(Intl, "NumberFormat").mockImplementation(function (...args) {
      return new NumberFormat(...args);
    });
    formatNumber(1, "en-US", { maximumFractionDigits: 7 });
    formatNumber(2, "en-US", { maximumFractionDigits: 7 });
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("follows a change of the computer's time zone", () => {
    const noon = Date.UTC(2026, 0, 5, 12);
    vi.stubEnv("TZ", "UTC");
    expect(formatDate(noon, "en-GB", TIME)).toBe("12:00");
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(formatDate(noon, "en-GB", TIME)).toBe("21:00");
  });

  it("tells apart time zones that agree on one date but not on another", () => {
    // Options of its own, so no formatter from another test is reused.
    const options = { ...TIME, hour12: false };
    const [winter, summer] = [Date.UTC(2026, 0, 5, 12), Date.UTC(2026, 6, 5, 12)];
    vi.stubEnv("TZ", "Europe/London");
    expect(formatDate(winter, "en-GB", options)).toBe("12:00");
    expect(formatDate(summer, "en-GB", options)).toBe("13:00");
    vi.stubEnv("TZ", "Atlantic/Reykjavik");
    expect(formatDate(winter, "en-GB", options)).toBe("12:00");
    expect(formatDate(summer, "en-GB", options)).toBe("12:00");
  });
});
