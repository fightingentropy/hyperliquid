import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleLiquidationRequest } from "../../../src/server/liquidations.js";
import { createSqliteD1 } from "../../../src/test-support/sqliteD1.js";
import worker from "./index.ts";
import { DEFAULT_BATCH_SIZE, runSweep } from "./sweep.ts";
import walletList from "./wallets.json";

const NOW = 1_800_000_000_000;
const wallets = ["a", "b", "c", "d", "e"];
let db;
let calls;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  db = createSqliteD1();
  calls = [];
});

afterEach(() => {
  db.sqlite.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function meta(key) {
  return db.sqlite.prepare("SELECT value FROM liq_meta WHERE key = ?").get(key)?.value;
}

function throttle(retryAfter) {
  return new Response(null, {
    status: 429,
    headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });
}

function fakeFetch(reply = () => {}) {
  return async (_url, init) => {
    const call = { ...JSON.parse(init.body), at: Date.now() };
    calls.push(call);
    const response = await reply(call);
    return response ?? Response.json(
      call.type === "allMids" ? { BTC: "70000" } : { time: Date.now(), assetPositions: [] },
    );
  };
}

async function finish(promise) {
  await vi.advanceTimersByTimeAsync(0);
  await vi.runAllTimersAsync();
  return promise;
}

function sweep(reply, options) {
  return finish(runSweep({
    db, wallets, tracked: ["BTC"], batchSize: DEFAULT_BATCH_SIZE,
    fetchImpl: fakeFetch(reply), ...options,
  }));
}

describe("scheduled liquidation sweeps", () => {
  function tick(scheduledTime) {
    return worker.scheduled({ scheduledTime }, { DB: db, BATCH_SIZE: "210" });
  }

  it("paces a full list, ignores duplicate deliveries and stays within the API freshness window", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    vi.stubGlobal("fetch", fakeFetch());
    const ticks = Math.ceil(walletList.addresses.length / DEFAULT_BATCH_SIZE);
    for (let i = 0; i < ticks; i++) {
      const scheduled = NOW + i * 60_000;
      // A late delivery must not block the next on-time tick.
      const start = scheduled + (i === 0 ? 8_000 : 0);
      vi.setSystemTime(start);
      const offset = calls.length;
      await finish(Promise.all([tick(scheduled), tick(scheduled)]));
      const batch = calls.slice(offset);
      expect(batch).toHaveLength(176);
      expect(batch[0]).toEqual({ type: "allMids", at: start + 3500 });
      expect(batch.every((call, j) => call.at === start + 3500 + j * 200)).toBe(true);
      expect(JSON.parse(meta("last_run_stats"))).toMatchObject({
        ok: 175, requests: 176, durationMs: 38_500, rateLimited: false,
      });
    }
    expect(new Set(calls.filter(call => call.user).map(call => call.user))).toEqual(new Set(walletList.addresses));
    expect(Number(meta("cursor"))).toBe((ticks * DEFAULT_BATCH_SIZE) % walletList.addresses.length);
    const api = await handleLiquidationRequest(new Request("https://example.test/api/liquidations/BTC"), { coin: "BTC", db });
    expect(await api.json()).toMatchObject({
      walletsChecked: walletList.addresses.length, positionWindowMinutes: 10, sweepDelayed: false,
    });
  });

  it("rejects stale events and redelivery even after the lease expires", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", fakeFetch(() => throttle()));
    await tick(NOW - 60_000);
    expect(meta("sweep_lease")).toBeUndefined();
    await finish(tick(NOW));
    vi.setSystemTime(NOW + 56_000);
    await finish(tick(NOW));
    expect(calls).toHaveLength(1);
  });

  it("discards writes if an invocation stalls beyond its lease", async () => {
    await expect(runSweep({
      db, wallets, tracked: ["BTC"], batchSize: 1, leaseUntil: NOW + 50_000,
      fetchImpl: fakeFetch(() => { vi.setSystemTime(NOW + 61_000); }),
    })).rejects.toThrow("lease expired");
    expect(meta("cursor")).toBeUndefined();
  });
});

describe("Hyperliquid request pacing", () => {
  it("honors a seconds cooldown across runs, probes at reduced volume, then restores normal pacing", async () => {
    const options = { wallets: walletList.addresses };
    const first = await sweep(() => throttle("120"), options);
    expect(first).toMatchObject({ requests: 1, rateLimited: true, retryAt: NOW + 120_000, cursorAfter: 0 });
    expect(Number(meta("rate_limit_until"))).toBe(NOW + 120_000);
    vi.setSystemTime(NOW + 60_000);
    expect(await sweep(undefined, options)).toMatchObject({ requests: 0, rateLimited: true });
    expect(calls).toHaveLength(1);
    expect(Number(meta("last_run_at"))).toBe(NOW);
    expect(meta("last_error")).toContain("429");

    vi.setSystemTime(NOW + 120_000);
    expect(await sweep(undefined, options)).toMatchObject({
      requests: 141, ok: 140, cursorBefore: 0, cursorAfter: 140, durationMs: 35_000, error: null,
    });
    expect(calls[2].user).toBe(walletList.addresses[0]);
    expect(calls[2].at - calls[1].at).toBe(250);
    expect(meta("rate_limit_streak")).toBe("0");
    expect(meta("rate_limit_until")).toBe("0");
    vi.setSystemTime(NOW + 180_000);
    expect(await sweep(undefined, options)).toMatchObject({ requests: 176, ok: 175, durationMs: 35_000 });
  });

  it("waits until the HTTP date if cooldown ends partway through the next tick", async () => {
    const until = NOW + 65_000;
    await sweep(() => throttle(new Date(until).toUTCString()));
    vi.setSystemTime(NOW + 60_000);
    expect(await sweep()).toMatchObject({ ok: wallets.length, rateLimited: false });
    expect(calls[1].at).toBe(until);
  });

  it("increases the fallback cooldown for consecutive 429s and caps it at four minutes", async () => {
    for (const delay of [30, 60, 120, 240, 240]) {
      const until = Date.now() + delay * 1_000;
      const result = await sweep(() => throttle(delay === 30 ? undefined : "invalid"));
      expect(result).toMatchObject({ retryAt: until, requests: 1, cursorAfter: 0 });
      vi.setSystemTime(until);
    }
    expect(meta("rate_limit_streak")).toBe("5");
    expect(await sweep(undefined, { startupDelayMs: 500, budgetMs: 400 })).toMatchObject({ requests: 0 });
    expect(meta("rate_limit_streak")).toBe("5");
  });

  it("stops queued requests and retries after a 429, then resumes at the interrupted wallet", async () => {
    const result = await sweep(({ user }) => {
      if (user === "b") return new Response(null, { status: 503 });
      if (user === "c") return throttle();
    });
    expect(calls.map(c => c.user)).toEqual([undefined, "a", "b", "c"]);
    expect(result).toMatchObject({ attempted: 3, advanced: 1, ok: 1, requests: 4, cursorAfter: 1, rateLimited: true });
    vi.setSystemTime(NOW + 60_000);
    await sweep();
    expect(calls[5].user).toBe("b");
  });

  it("retains the longest server cooldown when in-flight responses arrive out of order", async () => {
    const result = await sweep(async ({ user }) => {
      if (user === "a") {
        await new Promise(resolve => setTimeout(resolve, 500));
        return throttle("10");
      }
      if (user === "c") return throttle("90");
    });
    expect(result).toMatchObject({ requests: 4, attempted: 3, ok: 1, cursorAfter: 0, retryAt: NOW + 90_600 });
  });

  it("never catches up in a burst after a slow response and spaces 5xx retries", async () => {
    const result = await sweep(async ({ type }) => {
      if (type === "allMids") await new Promise(resolve => setTimeout(resolve, 700));
      if (calls.length === 2) return new Response(null, { status: 502 });
    }, { concurrency: 1, batchSize: 2 });
    expect(calls.map(c => [c.user, c.at - NOW])).toEqual([[undefined, 0], ["a", 700], ["a", 900], ["b", 1100]]);
    expect(result).toMatchObject({ requests: 4, attempted: 2, ok: 2, error: null });
  });

  it("bounds timeouts and skips retries beyond the deadline without advancing past them", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const result = await sweep(({ user }) => user ? new Response(null, { status: 503 }) : undefined,
      { concurrency: 1, budgetMs: 350 });
    expect(timeout.mock.calls).toEqual([[350], [150]]);
    expect(result).toMatchObject({ requests: 2, attempted: 1, advanced: 0, cursorAfter: 0 });
    expect(result.error).toContain("time budget");
  });
});
