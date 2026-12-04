import { describe, expect, it } from "vitest";
import { LINE_COLORS, LINE_GAP_DAYS, bandPath, bandPaths, carriedForward, joinedRuns, likelyRange, nextFocus, runsPath, spreadLabels } from "../src/lib/linesChart";
import { FRESH_START_GAP_DAYS } from "../src/lib/progressWindow";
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

  it("breaks a line where two values are more than four weeks apart, as the weight trend does", () => {
    expect(LINE_GAP_DAYS).toBe(FRESH_START_GAP_DAYS);
    const points = [{ date: "2026-01-01" }, { date: "2026-01-29" }, { date: "2026-02-27" }, { date: "2026-08-30" }, { date: "2026-09-02" }];
    // 28 days apart still joins; 29 doesn't.
    expect(joinedRuns(points).map((run) => run.map((p) => p.date))).toEqual([
      ["2026-01-01", "2026-01-29"], ["2026-02-27"], ["2026-08-30", "2026-09-02"],
    ]);
    expect(joinedRuns([])).toEqual([]);
    expect(runsPath([[{ x: 0, y: 1 }, { x: 2, y: 3 }], [{ x: 9, y: 4 }]])).toBe("M0.0 1.0 L2.0 3.0 M9.0 4.0");
    // A band per run, none for a run of one.
    const band = bandPaths([[{ x: 0, high: 1, low: 2 }, { x: 1, high: 1, low: 2 }], [{ x: 5, high: 1, low: 2 }], [{ x: 8, high: 1, low: 2 }, { x: 9, high: 1, low: 2 }]]);
    expect(band.match(/M/g)).toHaveLength(2);
  });

  it("carries a strip's value forward, but not across a stretch longer than the gap", () => {
    const dates = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
    const values: (number | null)[] = dates.map(() => null);
    values[0] = 1;
    values[10] = 2;
    values[45] = 3;
    const carried = carriedForward(dates, values);
    // Day 0 to 10 is carried; 10 to 45 (35 days) isn't; from 45 to the last day (24 days) is.
    expect(carried.slice(0, 11)).toEqual([...Array(10).fill(1), 2]);
    expect(carried.slice(11, 45).every((value) => value === null)).toBe(true);
    expect(carried.slice(45).every((value) => value === 3)).toBe(true);
    // The last value more than the gap before the last day isn't carried to it.
    expect(carriedForward(dates.slice(0, 40), values.slice(0, 40)).slice(11)).toEqual(Array(29).fill(null));
    expect(carriedForward([], [])).toEqual([]);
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
