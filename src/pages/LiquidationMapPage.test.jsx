import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { usePollingResource } from "../hooks/usePollingResource";
import LiquidationMapPage from "./LiquidationMapPage";

vi.mock("../hooks/usePollingResource", () => ({ usePollingResource: vi.fn() }));

function renderMap(snapshot, error = null) {
  usePollingResource.mockReturnValue({
    data: {
      price: 20,
      asOf: Date.now(),
      walletsTracked: 5,
      walletsChecked: 5,
      positionWindowMinutes: 10,
      sampledAt: Date.UTC(2026, 10, 1),
      rows: [{ size: 10, liquidationPrice: 15, updateTime: Date.now() - 60_000 }],
      ...snapshot,
    },
    error,
  });
  return renderToStaticMarkup(<LiquidationMapPage />);
}

describe("liquidation map freshness", () => {
  it("distinguishes price, position times, sample date and rank spacing", () => {
    const html = renderMap({ walletsChecked: 4 });
    expect(html).toContain("Price updated");
    expect(html).toContain("Oldest position snapshot");
    expect(html).toContain("2026");
    expect(html).toContain("4 of 5 wallets checked in the past 10 minutes");
    expect(html).toContain("Wallet updates may be incomplete");
    expect(html).toContain("Price levels are evenly spaced by rank");
    expect(html).not.toContain("The price feed is delayed");
  });

  it("does not display expired positions or a false zero on a failed refresh", () => {
    const old = Date.now() - 20 * 60_000;
    const html = renderMap({
      asOf: old,
      rows: [{ size: 10, liquidationPrice: 15, updateTime: old }],
    }, new Error("refresh failed"));
    expect(html).toContain("The price feed is delayed");
    expect(html).toContain("No liquidation map data");
    expect(html).not.toContain("0 HYPE");
    expect(html).not.toContain("5 of 5 wallets checked");
  });
});
