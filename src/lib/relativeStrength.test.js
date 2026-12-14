import { describe, expect, it } from "vitest";
import {
  buildRelativeStrengthModel,
  isRelativeStrengthAutoExcluded,
} from "./relativeStrength";

describe("relative-strength model builder", () => {
  it("rebases asset prices and ranks by latest relative change", () => {
    const model = buildRelativeStrengthModel(
      [
        {
          symbol: "SLOW",
          dayNotionalVolume: 100,
          points: [
            { timestamp: 1, closePrice: 100 },
            { timestamp: 2, closePrice: 95 },
          ],
        },
        {
          symbol: "FAST",
          dayNotionalVolume: 50,
          points: [
            { timestamp: 1, closePrice: 100 },
            { timestamp: 2, closePrice: 110 },
          ],
        },
      ],
      "24h",
    );

    expect(model.assets.map((asset) => asset.symbol)).toEqual(["FAST", "SLOW"]);
    expect(model.chartData.at(-1).FAST).toBeCloseTo(10);
    expect(model.chartData.at(-1).SLOW).toBeCloseTo(-5);
  });

  it("flags SNDK as auto-excluded regardless of casing", () => {
    expect(isRelativeStrengthAutoExcluded("SNDK")).toBe(true);
    expect(isRelativeStrengthAutoExcluded(" sndk ")).toBe(true);
    expect(isRelativeStrengthAutoExcluded("HYPE")).toBe(false);
    expect(isRelativeStrengthAutoExcluded("")).toBe(false);
  });

  it("rescales to the visible lines without changing the ranking or colors", () => {
    const assets = [
      { symbol: "INIT", prices: [100, 200, 135] },
      { symbol: "HYPE", prices: [100, 104, 102] },
      { symbol: "BTC", prices: [100, 97, 99] },
    ].map(({ symbol, prices }) => ({
      symbol,
      points: prices.map((closePrice, timestamp) => ({ timestamp, closePrice })),
    }));

    const full = buildRelativeStrengthModel(assets, "7d");
    const filtered = buildRelativeStrengthModel(assets, "7d", new Set(["INIT"]));

    expect(full.domain[1]).toBeGreaterThan(100);
    expect(filtered.assets).toEqual(full.assets);
    expect(filtered.visibleAssets).toEqual(full.assets.slice(1));
    expect(filtered.domain).toEqual([-3.6, 4.6]);

    const single = buildRelativeStrengthModel(assets, "7d", new Set(["INIT", "BTC"]));
    expect(single.visibleAssets.map((asset) => asset.symbol)).toEqual(["HYPE"]);
    expect(single.domain).toEqual([-0.6, 4.6]);
  });
});
