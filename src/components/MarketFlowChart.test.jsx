// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import MarketFlowChart from "./MarketFlowChart";

it("restores both the price line and its axis when returning to interval mode", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    return { width: 860, height: this.classList.contains("recharts-legend-wrapper") ? 34 : 360 };
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const data = [60, 62, 61].map((closePrice, i) => ({
    bucketStart: new Date(i * 3_600_000).toISOString(),
    xLabel: String(i),
    closePrice,
    netUsd: (i + 1) * 1_000_000,
    cumNetUsd: (i + 1) * 2_000_000,
  }));
  const show = (mode, price) => act(async () => {
    root.render(
      <MarketFlowChart
        data={data}
        mode={mode}
        chartWindow="24h"
        assetLabel="HYPE"
        seriesVisibility={{ primary: true, price }}
      />,
    );
  });
  const hasPriceLine = () => Boolean(host.querySelector('.recharts-line-curve[stroke="var(--primary)"]'));
  const hasPriceTicks = () => [...host.querySelectorAll("svg text")].some((node) =>
    /^\$\d+(\.\d+)?$/.test(node.textContent),
  );
  try {
    await show("cumulative", true);
    expect([hasPriceLine(), hasPriceTicks()]).toEqual([true, true]);
    await show("cumulative", false);
    expect([hasPriceLine(), hasPriceTicks()]).toEqual([false, false]);
    await show("interval", false);
    expect([hasPriceLine(), hasPriceTicks()]).toEqual([true, true]);
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
