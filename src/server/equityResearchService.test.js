import { describe, expect, it, vi } from "vitest";
import { handleEquityResearchRequest } from "./equityResearchService";

function providerRows({ flat = false } = {}) {
  return Array.from({ length: 100 }, (_, index) => {
    const date = new Date("2025-01-01T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + index);
    const close = flat ? 100 : 100 + index;
    return {
      date: date.toISOString().slice(0, 10),
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      adjusted_close: close,
      volume: 1_000 + index * 10,
    };
  });
}

function request(body, headers = {}) {
  return new Request("https://example.com/api/research/analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function authenticated(options = {}) {
  return { principal: "test-user", ...options };
}

describe("equity research service", () => {
  it("requires an authenticated principal before any provider work", async () => {
    const fetchImpl = vi.fn();
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      { apiToken: "secret-token", fetchImpl },
    );

    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("authentication_required");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the provider token server-side and returns the research contract", async () => {
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      expect(parsed.searchParams.get("api_token")).toBe("secret-token");

      if (parsed.pathname.endsWith("/news")) {
        return Response.json([
          {
            date: "2025-03-20T12:00:00Z",
            title: "Test company update",
            link: "https://example.com/update",
            s: "TEST.US",
          },
        ]);
      }

      return Response.json(
        parsed.pathname.includes("SPY.US") ? providerRows({ flat: true }) : providerRows(),
      );
    });

    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(payload.analysis.ticker).toBe("TEST");
    expect(payload.analysis.value).toBeGreaterThan(0);
    expect(payload.evidence.headlines).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toContain("secret-token");
  });

  it("returns an actionable setup response when the secret is absent", async () => {
    const response = await handleEquityResearchRequest(
      request({ ticker: "TSLA", as_of: "2025-04-10" }),
      authenticated({ apiToken: "" }),
    );
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload.error.code).toBe("provider_not_configured");
  });

  it("rejects cross-origin browser requests", async () => {
    const response = await handleEquityResearchRequest(
      request(
        { ticker: "TSLA", as_of: "2025-04-10" },
        { Origin: "https://attacker.example" },
      ),
      { apiToken: "secret-token" },
    );

    expect(response.status).toBe(403);
  });

  it("treats optional headline failures as warnings", async () => {
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/news")) {
        return new Response("not entitled", { status: 403 });
      }
      return Response.json(
        parsed.pathname.includes("SPY.US") ? providerRows({ flat: true }) : providerRows(),
      );
    });
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.evidence.headlines).toEqual([]);
    expect(payload.warnings[0]).toContain("deterministic score is unaffected");
  });

  it.each([
    ["invalid JSON", () => new Response("not JSON")],
    ["an invalid shape", () => Response.json({})],
    ["an oversized body", () => new Response("[]", { headers: { "Content-Length": "3000000" } })],
  ])("keeps the analysis when news returns %s", async (_name, news) => {
    const fetchImpl = async (url) =>
      url.includes("/news?") ? news() : Response.json(providerRows());
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({ apiToken: "test", fetchImpl }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.evidence.headlines).toEqual([]);
    expect(payload.warnings).toHaveLength(1);
  });

  it("keeps the timeout active after headers and degrades stalled news to a warning", async () => {
    const aborted = vi.fn();
    const fetchImpl = async (url, { signal }) => {
      if (!url.includes("/news?")) return Response.json(providerRows());
      return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener("abort", () => {
            aborted();
            controller.error(signal.reason);
          });
        },
      }));
    };
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({ apiToken: "test", fetchImpl, upstreamTimeoutMs: 5, sleepImpl: async () => {} }),
    );
    expect(response.status).toBe(200);
    expect(aborted).toHaveBeenCalledTimes(2);
    expect((await response.json()).warnings).toHaveLength(1);
  });

  it("shares a single price request when analyzing the benchmark itself", async () => {
    const fetchImpl = vi.fn(async (url) =>
      Response.json(url.includes("/news?") ? [] : providerRows()));
    const response = await handleEquityResearchRequest(
      request({ ticker: "SPY", as_of: "2025-04-10" }),
      authenticated({ apiToken: "test", fetchImpl }),
    );
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("backs off when Retry-After is absent on server and transport errors", async () => {
    let attempt = 0;
    const sleepImpl = vi.fn();
    const fetchImpl = async (url) => {
      if (url.includes("/news?")) return Response.json([]);
      if (url.includes("TEST.US")) {
        attempt += 1;
        if (attempt === 1) return new Response(null, { status: 503 });
        if (attempt === 2) throw new Error("connection lost");
      }
      return Response.json(providerRows());
    };
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({ apiToken: "test", fetchImpl, sleepImpl, randomImpl: () => 0 }),
    );
    expect(response.status).toBe(200);
    expect(sleepImpl.mock.calls).toEqual([[250], [500]]);
  });

  it("enforces the body limit even when Content-Length is absent", async () => {
    const fetchImpl = vi.fn();
    const oversized = new Request("https://example.com/api/research/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ticker: "TSLA",
        as_of: "2025-04-10",
        padding: "x".repeat(5_000),
      }),
    });

    const response = await handleEquityResearchRequest(oversized, authenticated({
      apiToken: "secret-token",
      fetchImpl,
    }));
    const payload = await response.json();

    expect(response.status).toBe(413);
    expect(payload.error.code).toBe("request_too_large");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("treats Cache API failures as non-fatal", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cache = {
      match: vi.fn(async () => {
        throw new Error("cache read failed");
      }),
      put: vi.fn(async () => {
        throw new Error("cache write failed");
      }),
    };
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/news")) {
        return Response.json([]);
      }
      return Response.json(
        parsed.pathname.includes("SPY.US") ? providerRows({ flat: true }) : providerRows(),
      );
    });

    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
        cache,
      }),
    );

    expect(response.status).toBe(200);
    expect(cache.match).toHaveBeenCalledTimes(3);
    expect(cache.put).toHaveBeenCalledTimes(3);
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it("aborts, retries, and reports provider timeouts without exposing details", async () => {
    const fetchImpl = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("timed out", "AbortError")));
    }));
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
        upstreamTimeoutMs: 2,
        sleepImpl: async () => {},
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(502);
    expect(payload.error.code).toBe("provider_timeout");
    expect(JSON.stringify(payload)).not.toContain("AbortError");
    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("rejects provider bodies above the streamed response budget", async () => {
    const fetchImpl = vi.fn(async () => new Response("[]", {
      headers: { "Content-Length": String(2 * 1024 * 1024 + 1) },
    }));
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({ apiToken: "secret-token", fetchImpl }),
    );

    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("provider_response_too_large");
  });

  it("retries 429 responses with bounded backoff and charges every provider attempt", async () => {
    const attempts = new Map();
    const sleepImpl = vi.fn(async () => {});
    const providerControl = {
      beforeCall: vi.fn(async () => {}),
      failure: vi.fn(async () => {}),
      success: vi.fn(async () => {}),
    };
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      const count = (attempts.get(parsed.pathname) ?? 0) + 1;
      attempts.set(parsed.pathname, count);
      if (count === 1) return new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } });
      if (parsed.pathname.endsWith("/news")) return Response.json([]);
      return Response.json(parsed.pathname.includes("SPY.US") ? providerRows({ flat: true }) : providerRows());
    });
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
        sleepImpl,
        providerControl,
      }),
    );

    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    expect(providerControl.beforeCall).toHaveBeenCalledTimes(6);
    // Only the two price calls feed the circuit; the optional news call does not.
    expect(providerControl.failure).toHaveBeenCalledTimes(2);
    expect(providerControl.success).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledTimes(3);
    expect(sleepImpl.mock.calls).toEqual([[0], [0], [0]]);
  });

  it("does not let optional news failures or successes move the provider circuit", async () => {
    const providerControl = {
      beforeCall: vi.fn(async () => {}),
      failure: vi.fn(async () => {}),
      success: vi.fn(async () => {}),
    };
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/news")) return new Response("down", { status: 503 });
      return Response.json(parsed.pathname.includes("SPY.US") ? providerRows({ flat: true }) : providerRows());
    });
    const response = await handleEquityResearchRequest(
      request({ ticker: "TEST", as_of: "2025-04-10" }),
      authenticated({
        apiToken: "secret-token",
        fetchImpl,
        sleepImpl: vi.fn(async () => {}),
        providerControl,
      }),
    );

    expect(response.status).toBe(200);
    expect(providerControl.failure).not.toHaveBeenCalled();
    expect(providerControl.success).toHaveBeenCalledTimes(2);
  });
});
