import { afterEach, expect, it, vi } from "vitest";
import { handleFundHistoryRequest } from "./fundHistory.js";

const request = (method = "GET") => new Request("https://example.com/api/fund-history?upstream=ignored", {
  method, headers: { Cookie: "local=true" },
});
const sample = { day: "2026-12-29", native: 12.34, usd: 800 };

function mockHistory(daily) {
  const mock = vi.fn(async () => Response.json({
    refreshed_at: "2027-01-01T23:59:00Z",
    tokens: [{ id: "other" }, { id: "hype", daily }],
  }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("preserves gaps and genuine zero days, excluding the incomplete day even across midnight", async () => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 2) });
  const mock = mockHistory([
    { day: "2027-01-01", native: 0, usd: 0 },
    { day: "2026-12-31", native: 0, usd: 0 },
    sample,
  ]);
  const response = await handleFundHistoryRequest(request());
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=600");
  expect(await response.json()).toEqual([
    { time: Date.UTC(2026, 11, 29), size: 12.34, usd: 800 },
    { time: Date.UTC(2026, 11, 31), size: 0, usd: 0 },
  ]);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe("https://api.strata-terminal.com/api/buybacks/overview");
  expect(init.redirect).toBe("manual");
  expect(init.headers).toBeUndefined();
  expect(await (await handleFundHistoryRequest(request("HEAD"))).text()).toBe("");
  expect((await handleFundHistoryRequest(request("POST"))).status).toBe(405);
  expect(mock).toHaveBeenCalledTimes(2);
});

it.each([
  { usd: null }, { native: -1 }, { day: "2024-11-28" }, { day: "2026-02-30" }, { day: "2027-01-03" }, sample,
])("does not cache invalid or duplicate days %o", async (overrides) => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 1) });
  mockHistory([sample, { ...sample, day: "2026-12-30", ...overrides }]);
  const response = await handleFundHistoryRequest(request());
  expect(response.status).toBe(502);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
