// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../api/hyperliquid";
import WalletPage from "./WalletPage";

vi.mock("../components/DeferredMount", () => ({ default: () => null }));
vi.mock("../api/qwantify", () => ({ fetchWalletResolve: async () => null }));
vi.mock("../api/hyperliquid", () => ({
  fetchAllClearinghouseStates: vi.fn(),
  fetchPortfolio: vi.fn(),
  fetchSpotMetaAndAssetCtxs: async () => [{ tokens: [], universe: [] }, []],
  fetchSpotClearinghouseState: vi.fn(),
  fetchSubAccounts: async () => [],
  fetchDelegatorSummary: async () => ({ delegated: "0" }),
  fetchAllMids: async () => ({ HYPE: "30" }),
  fetchUserNonFundingLedgerUpdates: vi.fn(),
  fetchAllUserFills: async () => [],
  fetchTwapHistory: vi.fn(),
}));

let root;
let host;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  api.fetchAllClearinghouseStates.mockResolvedValue([]);
  api.fetchSpotClearinghouseState.mockResolvedValue({ balances: [{ coin: "USDC", total: "25" }] });
  api.fetchPortfolio.mockResolvedValue([
    ["perpAllTime", { accountValueHistory: [[1, "75"]] }],
    ["allTime", { pnlHistory: [[1, "20"]] }],
  ]);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function openWallet(digit) {
  // Keep successful requests in the real resource cache isolated between tests.
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[`/wallets/0x${digit.repeat(40)}`]}>
        <Routes>
          <Route path="/wallets/:address" element={<WalletPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

async function click(label) {
  const button = [...host.querySelectorAll("button")].find((node) => node.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button.click());
}

it("keeps wallet tabs available on positions failure and retries only failed overview requests", async () => {
  api.fetchAllClearinghouseStates.mockRejectedValueOnce(new Error("DEX unavailable"));
  api.fetchPortfolio.mockRejectedValueOnce(new Error("Portfolio unavailable"));
  await openWallet("1");
  expect(host.textContent).toContain("Account overview incomplete");
  expect(host.textContent).toContain("Account composition unavailable");
  expect(host.textContent).toContain("DEX unavailable");
  expect(host.textContent).not.toContain("$0.00");
  expect(host.textContent).not.toContain("Neutral");
  await click("Holdings");
  expect(host.textContent).toContain("USDC");
  await click("Retry");
  expect(host.textContent).toContain("$100.00");
  expect(host.textContent).toContain("+$20.00");
  expect(api.fetchAllClearinghouseStates).toHaveBeenCalledTimes(2);
  expect(api.fetchPortfolio).toHaveBeenCalledTimes(2);
  expect(api.fetchSpotClearinghouseState).toHaveBeenCalledTimes(1);
});

it("does not present partial totals while holdings are loading or unavailable", async () => {
  let fail;
  api.fetchSpotClearinghouseState.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await openWallet("2");
  expect(host.textContent).toContain("Total EquityLoading…");
  expect(host.textContent).toContain("+$20.00");
  await act(async () => fail(new Error("Failed to fetch spot balances")));
  expect(host.textContent).toContain("Total Equity—");
  expect(host.textContent).toContain("Spot value —");
  await click("Retry");
  expect(host.textContent).toContain("Total Equity$100.00");
});

it("paginates ledger entries and keeps unknown amounts distinct from zero", async () => {
  api.fetchUserNonFundingLedgerUpdates.mockResolvedValue([
    { time: 1, hash: "unknown", delta: { type: "other" } },
    ...Array.from({ length: 50 }, (_, index) => ({
      time: index + 2, hash: String(index), delta: { type: "deposit", usdc: "5000" },
    })),
  ]);
  await openWallet("3");
  await click("Transactions");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(50);
  expect(host.querySelector("tbody tr").textContent).toContain("USDC5,000");
  await click("Next");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(host.querySelector("tbody td:last-child").textContent).toBe("—");
  await click("Prev");
  expect(host.textContent).toContain("Page 1 of 2");
});

it("leaves position details and the view picker visible at desktop breakpoints", async () => {
  api.fetchAllClearinghouseStates.mockResolvedValue([
    { state: { assetPositions: [{ position: { coin: "HYPE", szi: "1", positionValue: "30" } }] } },
  ]);
  await openWallet("4");
  for (const view of ["Cards", "Details", "Table"]) {
    await click(view);
    const card = host.querySelector(".qf-positions-card");
    const symbol = [...card.querySelectorAll("span")].find((node) => node.textContent === "HYPE");
    expect(symbol).toBeDefined();
    expect(symbol.closest('[class~="sm:hidden"]')).toBeNull();
    expect(card.querySelector('[class~="sm:hidden"] button')).toBeNull();
  }
});

it("reports and retries unavailable TWAP history without reporting zero orders", async () => {
  api.fetchTwapHistory.mockRejectedValueOnce(new Error("No response")).mockResolvedValue([]);
  await openWallet("5");
  await click("Trades");
  expect(host.textContent).toContain("TWAPs unavailable");
  expect(host.textContent).not.toContain("0 TWAPs");
  await click("Retry");
  expect(host.textContent).toContain("0 TWAPs");
});
