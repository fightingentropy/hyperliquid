// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import ActiveTwapsCard from "./ActiveTwapsCard";

it("windows the sorted orders, resets scroll on filter and pauses countdowns offscreen", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  let intersect;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback) { intersect = (isIntersecting) => callback([{ isIntersecting }]); }
    observe() {}
    disconnect() {}
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const rows = Array.from({ length: 300 }, (_, index) => ({
      hash: String(index), token: "BTC", amount: 1, value: index + 1,
      segment: index === 0 ? "spot" : "perp",
      end: Date.now() + 60_000, durationMs: 60_000, user: "0x123",
    }));
    await act(async () => root.render(<MemoryRouter><ActiveTwapsCard rows={rows} /></MemoryRouter>));
    const table = host.querySelector("table");
    const viewport = table.parentElement;
    expect(table.getAttribute("aria-rowcount")).toBe("301");
    expect(table.querySelectorAll("tbody a")).toHaveLength(20);
    expect(table.textContent).toContain("$300.00");
    await act(async () => {
      intersect(false);
      vi.advanceTimersByTime(10_000);
    });
    expect(table.textContent).toContain("$300.00");
    await act(async () => intersect(true));
    expect(table.textContent).toContain("$250.00");
    await act(async () => {
      viewport.scrollTop = 44 * 290;
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(table.querySelector('[aria-rowindex="301"]')).not.toBeNull();
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Spot").click());
    expect(viewport.scrollTop).toBe(0);
    expect(table.querySelectorAll("tbody a")).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(50_000));
    expect(table.querySelectorAll("tbody a")).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
