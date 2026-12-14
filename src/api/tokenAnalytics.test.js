import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGenesisInfo, fetchHolderDistribution } from "./tokenAnalytics";

describe("Token Analytics refresh", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([fetchGenesisInfo, fetchHolderDistribution])("bypasses and replaces cached %s data", async (request) => {
    let version = 0;
    const fetch = vi.fn(async () => Response.json({ version: ++version }));
    vi.stubGlobal("fetch", fetch);
    expect(await request("HYPE")).toEqual({ version: 1 });
    expect(await request("HYPE")).toEqual({ version: 1 });
    expect(await request("HYPE", { forceRefresh: true })).toEqual({ version: 2 });
    expect(await request("HYPE")).toEqual({ version: 2 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].cache).toBe("no-cache");
  });
});
