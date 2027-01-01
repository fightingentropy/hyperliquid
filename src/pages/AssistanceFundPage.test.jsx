// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import AssistanceFundPage from "./AssistanceFundPage";
import { ASSISTANCE_FUND, USDC_INTEREST_ACCOUNT } from "../lib/usdcRevenue";

it("drills into a candle, excludes reserved USDC and keeps buys through a failed refresh", async () => {
  const start = Date.UTC(2027, 0, 1);
  const hour = 3_600_000;
  vi.useFakeTimers({ now: start + 2 * hour });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback) { this.callback = callback; }
    observe() { this.callback([{ contentRect: { width: 800, height: 400 } }]); }
    disconnect() {}
  });
  const fill = { coin: "@107", side: "B", sz: "2", px: "50" };
  const responses = {
    userFills: [
      { ...fill, tid: 1, time: start },
      { ...fill, tid: 2, time: start + hour, sz: "3" },
    ],
    candleSnapshot: [start, start + hour].map((t) => ({ t, o: "49", c: "51", l: "49", h: "51" })),
    openOrders: [{ ...fill, limitPx: "49.5" }],
    spotClearinghouseState: { balances: [{ coin: "USDC", total: "900", hold: "99" }] },
    userNonFundingLedgerUpdates: [{
      time: start + 1, delta: {
        type: "send", token: "USDC", user: USDC_INTEREST_ACCOUNT, destination: ASSISTANCE_FUND, amount: "500",
      },
    }],
  };
  vi.stubGlobal("fetch", async (_url, init) => {
    const { type } = JSON.parse(init.body);
    return responses[type] ? Response.json(responses[type]) : new Response(null, { status: 503 });
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MemoryRouter><AssistanceFundPage /></MemoryRouter>));
    expect([...host.querySelectorAll(".af-summary dd")].map((cell) => cell.textContent))
      .toEqual(["$250", "5.00", "$50.00", "$801"]);
    expect(host.querySelector(".af-wallet").textContent).toContain("Buybacks since payment$150.00");
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);

    const marker = host.querySelector(".af-marker text");
    await act(async () => marker.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(host.querySelector(".af-trades h2").textContent).toContain("$150.00");
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);

    await act(async () => vi.advanceTimersByTimeAsync(599_999));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(host.querySelector('[role="alert"]').textContent).toContain("buys");
    expect(host.querySelector("tbody").textContent).toContain("$150.00");
    responses.userFillsByTime = [{ ...fill, tid: 3, time: start + 2 * hour }];
    await act(async () => vi.advanceTimersByTimeAsync(600_000));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector(".af-summary dd").textContent).toBe("$350");
    await act(async () => host.querySelector(".af-clear").click());
    expect(host.querySelectorAll("tbody tr")).toHaveLength(3);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
