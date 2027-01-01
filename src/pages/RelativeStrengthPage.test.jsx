// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchRelativeStrengthUniverse } from "../api/hyperliquid";
import RelativeStrengthPage from "./RelativeStrengthPage";

vi.mock("../components/DeferredMount", () => ({ default: ({ children }) => children }));
vi.mock("../api/hyperliquid", () => ({
  fetchRelativeStrengthUniverse: vi.fn(),
  fetchRelativeStrengthMarkets: async () => ({
    markets: ["HYPE", "INIT", "GOLD", "kPEPE"].map((symbol) => ({
      symbol, coin: symbol, marketType: symbol === "GOLD" ? "tradfi" : "crypto",
    })),
  }),
}));

const snapshot = (symbols, missingSymbols = []) => ({
  requestedSymbols: [...symbols, ...missingSymbols],
  missingSymbols,
  assets: symbols.map((symbol) => ({
    symbol,
    points: [100, symbol === "INIT" ? 200 : 105, symbol === "INIT" ? 150 : 103]
      .map((closePrice, timestamp) => ({ closePrice, timestamp })),
  })),
});

let host;
let root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 820, height: 640 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderPage() {
  await act(async () => root.render(<RelativeStrengthPage />));
  await act(async () => vi.dynamicImportSettled());
}

async function click(label) {
  const target = [...host.querySelectorAll("button")].find((node) =>
    [node.textContent, node.getAttribute("aria-label"), node.title].includes(label),
  );
  expect(target, label).toBeDefined();
  await act(async () => target.click());
}

it("hides and focuses local lines without a refetch, then switches to a disjoint single-market model", async () => {
  fetchRelativeStrengthUniverse.mockResolvedValueOnce(snapshot(["HYPE", "INIT"]));
  await renderPage();
  const lines = () => host.querySelectorAll(".recharts-line-curve").length;
  expect(lines()).toBe(2);
  await click("Hide INIT on chart");
  expect(lines()).toBe(1);
  await click("Hide HYPE on chart");
  expect(host.textContent).toContain("All lines are hidden");
  await click("Set INIT as benchmark");
  expect(lines()).toBe(1);
  expect(host.querySelectorAll("article")[1].textContent).toContain("INIT");
  await click("Show all (1 hidden)");
  await click("Hide legend");
  expect(host.querySelector("#relative-strength-ranking").hidden).toBe(true);
  expect(lines()).toBe(2);
  await click("Show legend");
  expect(fetchRelativeStrengthUniverse).toHaveBeenCalledTimes(1);

  await click("Model");
  const select = host.querySelector("select");
  await act(async () => {
    select.value = "GOLD";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Clear");
  const pending = Promise.withResolvers();
  fetchRelativeStrengthUniverse.mockReturnValueOnce(pending.promise);
  await click("Apply model");
  expect(host.querySelectorAll("article")[1].textContent).toContain("Loading");
  expect(fetchRelativeStrengthUniverse).toHaveBeenLastCalledWith(expect.objectContaining({
    benchmarkSymbol: "GOLD", includedSymbols: ["GOLD"],
  }));
  await act(async () => pending.resolve(snapshot(["GOLD"])));
  expect(fetchRelativeStrengthUniverse).toHaveBeenCalledTimes(2);
  expect(host.querySelectorAll("article")[1].textContent).toContain("GOLD");
  expect(host.querySelector("#relative-strength-ranking").textContent).toBe("GOLD+3%");
  expect(lines()).toBe(1);
});

it("shows partial coverage, keeps usable candles on refresh failure and recovers on retry", async () => {
  window.localStorage.setItem("hl-stats.relativeStrengthModel.v1", JSON.stringify({
    chartWindow: "24h", benchmarkSymbol: "INIT", selectedSymbols: ["HYPE", "INIT"],
  }));
  fetchRelativeStrengthUniverse.mockResolvedValueOnce(snapshot(["HYPE"], ["INIT"]))
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce(snapshot(["HYPE", "INIT"]));
  await renderPage();
  expect(host.textContent).toContain("Showing 1 of 2 markets");
  expect(fetchRelativeStrengthUniverse).toHaveBeenLastCalledWith(expect.objectContaining({ retryMissing: false }));
  await click("Retry");
  expect(fetchRelativeStrengthUniverse).toHaveBeenLastCalledWith(expect.objectContaining({ retryMissing: true }));
  expect(host.textContent).toContain("last successful update");
  expect(host.querySelector("#relative-strength-ranking").textContent).toContain("HYPE");
  await click("Retry");
  expect(host.textContent).not.toContain("Missing candles");
  expect(host.querySelectorAll("article")[1].textContent).toContain("INIT");
});

it("preserves mixed-case API symbols when reopening a saved custom model", async () => {
  window.localStorage.setItem("hl-stats.relativeStrengthModel.v1", JSON.stringify({
    benchmarkSymbol: "KPEPE", selectedSymbols: ["HYPE", "KPEPE"],
  }));
  fetchRelativeStrengthUniverse.mockResolvedValue(snapshot(["HYPE", "kPEPE"]));
  await renderPage();
  expect(host.querySelectorAll("article")[1].textContent).toContain("kPEPE");
  await click("Model");
  expect(host.querySelector("select").value).toBe("kPEPE");
  await click("Apply model");
  expect(fetchRelativeStrengthUniverse).toHaveBeenLastCalledWith(expect.objectContaining({
    benchmarkSymbol: "kPEPE", includedSymbols: ["HYPE", "kPEPE"],
  }));
});

it("pins a newly highlighted symbol on the next universe change", async () => {
  fetchRelativeStrengthUniverse.mockResolvedValue(snapshot(["HYPE", "INIT"]));
  await renderPage();
  await click("Set INIT as benchmark");
  expect(fetchRelativeStrengthUniverse).toHaveBeenCalledTimes(1);
  await click("18 assets");
  expect(fetchRelativeStrengthUniverse).toHaveBeenCalledTimes(2);
  expect(fetchRelativeStrengthUniverse).toHaveBeenLastCalledWith(expect.objectContaining({
    benchmarkSymbol: "INIT", limit: 18,
  }));
});
