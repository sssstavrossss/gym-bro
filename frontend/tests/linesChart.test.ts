import { describe, expect, it } from "vitest";
import { LINE_COLORS, bandPath, likelyRange, nextFocus, spreadLabels } from "../src/lib/linesChart";
import { NUMBERS } from "../src/lib/trainingNumbers";

describe("linesChart", () => {
  it("draws no more lines than it has colours, and as many as the card allows", () => {
    expect(LINE_COLORS).toHaveLength(NUMBERS.card.lines);
  });

  it("puts the likely range a share of the way to each end", () => {
    expect(likelyRange(100, 90, 120, 0.5)).toEqual({ low: 95, high: 110 });
    expect(likelyRange(100, 90, 120, 1)).toEqual({ low: 90, high: 120 });
  });

  it("closes a band over the highs and back under the lows", () => {
    expect(bandPath([{ x: 0, high: 10, low: 20 }])).toBe("");
    expect(bandPath([{ x: 0, high: 10, low: 20 }, { x: 5, high: 12, low: 18 }])).toBe("M0.0 10.0 L5.0 12.0 L5.0 18.0 L0.0 20.0 Z");
  });

  it("keeps end labels apart and inside the plot, moving them as little as it can", () => {
    // Far apart: each stays at its line's end.
    expect(spreadLabels([20, 70, 120], 14, 140)).toEqual([20, 70, 120]);
    // Two on top of each other: the later one goes under.
    expect(spreadLabels([50, 50], 14, 140)).toEqual([50, 64]);
    // In any order.
    expect(spreadLabels([60, 50], 14, 140)).toEqual([64, 50]);
    // At the bottom, the run is pushed up.
    expect(spreadLabels([138, 136, 139], 14, 140)).toEqual([119, 105, 133]);
    // At the top, down.
    expect(spreadLabels([0], 14, 140)).toEqual([7]);
  });

  it("picks a line from the key, and puts them all back on a second tap", () => {
    expect(nextFocus(null, "a")).toBe("a");
    expect(nextFocus("a", "b")).toBe("b");
    expect(nextFocus("a", "a")).toBeNull();
  });
});
