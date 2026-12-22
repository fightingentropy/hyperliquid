import { describe, expect, it } from "vitest";
import { placeBars } from "./LiquidationBars";

// Expected values read from the elements recharts 3.8 draws for two <Bar>s.
describe("placeBars", () => {
  it("shares 90% of a level between both bars when levels are narrow", () => {
    const { width, short, long } = placeBars(926 / 1_500, 10);
    expect(width).toBeCloseTo(0.2778, 4);
    expect(short).toBeCloseTo(-0.3087, 4);
    expect(long).toBeCloseTo(-0.0309, 4);
  });

  it("uses the full bar size with a gap when they fit", () => {
    expect(placeBars(30, 10)).toEqual({ width: 10, short: -12, long: 2 });
  });

  it("drops the gap before shrinking the bars", () => {
    expect(placeBars(22, 10)).toEqual({ width: 10, short: -10, long: 0 });
  });
});
