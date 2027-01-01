// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../api/hyperliquid";
import { fetchMarketFlowBatch } from "../api/marketFlow";
import * as wallet from "../lib/wallet";
import TrackedWalletsPage from "./TrackedWalletsPage";

vi.mock("../hooks/useWallets", () => ({
  useWallets: () => ({ wallets: [{ address: "aaa" }, { address: "bbb" }] }),
}));
vi.mock("../api/marketFlow", () => ({ fetchMarketFlowBatch: vi.fn() }));
vi.mock("../api/hyperliquid", () => ({
  fetchAllClearinghouseStates: vi.fn(),
  fetchClearinghouseState: async () => ({}),
  fetchAllMids: vi.fn(),
  fetchSpotMetaAndAssetCtxs: async () => [{ tokens: [], universe: [] }, []],
  fetchSpotClearinghouseState: async () => ({ balances: [{ coin: "USDC", total: "5" }] }),
  fetchDelegatorSummary: async () => ({ delegated: "1" }),
  fetchAllUserFillsWithTwap: async () => ({ fills: [] }),
  fetchUserFills: async () => [],
  fetchUserNonFundingLedgerUpdates: async () => [],
}));

let host;
let root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
  api.fetchAllClearinghouseStates.mockResolvedValue([]);
  api.fetchAllMids.mockResolvedValue({ HYPE: "20" });
});

afterEach(async () => {
  await act(() => root.unmount());
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openPage(path = "/tracked") {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><TrackedWalletsPage /></MemoryRouter>));
}

function refreshButton() {
  return [...host.querySelectorAll("button")].find((button) => button.textContent === "Refresh");
}

it("excludes wallets whose refresh failed and builds the spot price map once per batch", async () => {
  const prices = vi.spyOn(wallet, "buildSpotPriceMap");
  await openPage();
  expect(host.textContent).toContain("Tracked equity$50");
  expect(prices).toHaveBeenCalledTimes(1);

  api.fetchAllClearinghouseStates.mockImplementation(async ({ user }) => {
    if (user === "aaa") throw new Error("offline");
    return [];
  });
  await act(async () => refreshButton().click());
  await act(async () => vi.runAllTimersAsync());
  expect(host.textContent).toContain("1 of 2 wallets");
  expect(host.textContent).toContain("Totals exclude 1 wallet");
  expect(host.textContent).toContain("Tracked equity$25");
  expect(prices).toHaveBeenCalledTimes(2);
});

it("offers a working retry after pricing fails, without reporting zero equity", async () => {
  api.fetchAllMids.mockRejectedValue(new Error("offline"));
  await openPage();
  await act(async () => vi.runAllTimersAsync());
  expect(host.textContent).toContain("Wallet data unavailable");
  expect(host.textContent).not.toContain("Tracked equity");
  expect(refreshButton().disabled).toBe(false);
  api.fetchAllMids.mockResolvedValue({ HYPE: "20" });
  await act(async () => refreshButton().click());
  expect(host.textContent).toContain("Tracked equity$50");
});

it("can reload a failed leaders list even before any wallets have loaded", async () => {
  fetchMarketFlowBatch.mockRejectedValueOnce(new Error("offline"));
  await openPage("/tracked?view=leaders");
  expect(host.textContent).toContain("Could not load Market Flow leaders");
  expect(refreshButton().disabled).toBe(false);
  fetchMarketFlowBatch.mockResolvedValue({
    topBuys: { top: [{ wallet: "0x" + "1".repeat(40), netUsd: 20, totalUsd: 20, netSize: 1, tradeCount: 1 }] },
  });
  await act(async () => refreshButton().click());
  expect(host.textContent).toContain("1 of 1 wallets loaded");
  expect(host.textContent).toContain("Leaders' equity$5");
});
