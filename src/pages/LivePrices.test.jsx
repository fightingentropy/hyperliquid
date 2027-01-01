// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { fetchAllMids, fetchWatchMarkets } from "../api/hyperliquid";
import TeamDistributionPage from "./TeamDistributionPage";
import WatchPage from "./WatchPage";

it("requests fresh Watchlist and Team prices on mount and at 15s even with a warm cache", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const host = document.createElement("div");
  const root = createRoot(host);
  let price = 100;
  const requests = [];
  vi.stubGlobal("fetch", async (url, init) => {
    if (url.startsWith("/api/team-wallets")) return Response.json({ months: [], tokenMidPriceUsd: 80 });
    const { type, dex } = JSON.parse(init.body);
    if (type === "candleSnapshot") return Response.json([]);
    requests.push(dex || type);
    if (type === "allMids") {
      return price ? Response.json({ HYPE: price }) : new Response(null, { status: 503 });
    }
    return Response.json([
      { universe: [{ name: dex ? "xyz:NVDA" : "HYPE" }] },
      [{ markPx: price }],
    ]);
  });

  try {
    await Promise.all([fetchWatchMarkets(), fetchAllMids()]);
    requests.length = 0;
    price = 101;
    await act(async () => root.render(<MemoryRouter><WatchPage /><TeamDistributionPage /></MemoryRouter>));
    expect(requests.sort()).toEqual(["allMids", "metaAndAssetCtxs", "xyz"]);
    expect(host.querySelector("tbody").textContent).toContain("101");
    expect(host.querySelector(".qf-team-status").textContent).toContain("101");

    await act(async () => vi.advanceTimersByTimeAsync(14_900));
    // A different consumer has just refreshed the shared cache.
    await Promise.all([fetchWatchMarkets({ forceRefresh: true }), fetchAllMids({ forceRefresh: true })]);
    requests.length = 0;
    price = 102;
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(requests.sort()).toEqual(["allMids", "metaAndAssetCtxs", "xyz"]);
    expect(host.querySelector("tbody").textContent).toContain("102");
    expect(host.querySelector(".qf-team-status").textContent).toContain("102");

    price = null;
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(host.querySelector(".qf-team-status").textContent).toContain("live price unavailable");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
