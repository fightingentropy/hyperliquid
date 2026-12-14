import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../../vite.config.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function analyze({ enabled = "true", host = "127.0.0.1", peer = "127.0.0.1", origin } = {}) {
  vi.stubEnv("RESEARCH_ALLOW_LOCAL_DEV", enabled);
  vi.stubEnv("EODHD_API_TOKEN", "test");
  const fetchMock = vi.fn(async () => new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetchMock);
  const plugin = config.plugins.find((entry) => entry.name === "equity-research-api-dev");
  const use = vi.fn();
  plugin.configureServer({ middlewares: { use } });
  const [middleware] = use.mock.calls[0];
  const body = JSON.stringify({ ticker: "TEST", as_of: "2025-04-10" });
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    url: "/api/research/analyze",
    method: "POST",
    headers: { host, origin: origin ?? `http://${host}`, "content-type": "application/json" },
    socket: { remoteAddress: peer },
  });
  const res = { setHeader: vi.fn(), end: vi.fn() };
  await middleware(req, res, vi.fn());
  return { error: JSON.parse(res.end.mock.calls[0][0]).error, fetchMock };
}

describe("Vite research adapter", () => {
  it("allows an opted-in direct local request through to the provider", async () => {
    const { error, fetchMock } = await analyze({ host: "localhost" });
    expect(error.code).toBe("provider_access_denied");
    expect(fetchMock).toHaveBeenCalled();
  });

  it.each([
    { enabled: "false" },
    { enabled: "" },
    { host: "example.com" },
    { peer: "192.0.2.4" },
    { origin: "https://example.com" },
  ])("keeps provider access closed for %o", async (options) => {
    const { error, fetchMock } = await analyze(options);
    expect(["authentication_required", "forbidden_origin"]).toContain(error.code);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
