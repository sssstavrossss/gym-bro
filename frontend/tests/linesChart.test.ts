import { describe, expect, it } from "vitest";
import {
  LINE_COLORS, LINE_GAP_DAYS, bandPath, bandPaths, bridgesPath, carriedForward, clearest, edgeValues, foldRuns, joinedRuns, likelyRange, nextFocus, runsPath,
  overlap, pillPlace, spreadLabels, valueAt, withEdges,
} from "../src/lib/linesChart";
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

  it("reads a line between its points, and nothing past its ends", () => {
    const points = [{ index: 2, value: 10 }, { index: 6, value: 30 }, { index: 7, value: 0 }];
    expect([2.5, 4, 6, 6.5].map((index) => valueAt(points, index))).toEqual([12.5, 20, 30, 15]);
    expect([1.9, 7.1].map((index) => valueAt(points, index))).toEqual([null, null]);
  });

  it("puts a label where the fewest lines run under it, in the first such place", () => {
    const box = (top: number) => ({ left: 0, top, width: 20, height: 12 });
    const flat = () => 50;
    const steep = (x: number) => (x < 6 ? 80 : null);
    expect(clearest([box(45), box(20), box(0)], [flat, steep])).toEqual(box(20));
    // Under part of a line is better than under the whole of one.
    expect(clearest([box(45), box(75)], [flat, steep])).toEqual(box(75));
    // Right against a line counts as on it.
    expect(clearest([box(37), box(30)], [flat])).toEqual(box(30));
    expect(clearest([], [flat])).toBeNull();
  });

  it("puts the last value's pill over its dot, or under it when the line comes down to it", () => {
    const size = { width: 50, height: 19 };
    const at = (y: number, line: (x: number) => number, floor = 140) => pillPlace({ x: 300, y }, size, floor, [line]);
    // A climb ends over everything before it.
    expect(at(40, (x) => 40 + (300 - x) / 4)).toEqual({ left: 244, top: 13, ...size });
    // Level at 27, then down to 80 on the last day: under the dot, not up over the level part.
    const drop = (x: number) => (x < 280 ? 27 : 27 + ((x - 280) / 20) * 53);
    expect(at(80, drop)).toEqual({ left: 244, top: 88, ...size });
    // With no room under the dot it goes over the line there, while that's near enough to read as the dot's.
    const slope = (x: number) => 130 - (300 - x) / 2;
    expect(at(130, slope).top).toBeCloseTo(102 - 24, 5);
    expect(at(130, (x) => (x < 280 ? 20 : 130)).top).toBe(103);
    // Room kept free under it counts as no room.
    const short = (x: number) => 60 - (300 - x) / 2;
    expect([140, 80].map((floor) => at(60, short, floor).top)).toEqual([68, 8]);
  });

  it("says when two labels would touch", () => {
    const box = { left: 10, top: 10, width: 20, height: 10 };
    expect(overlap(box, { left: 25, top: 15, width: 20, height: 10 })).toBe(true);
    expect(overlap(box, { left: 30, top: 10, width: 20, height: 10 })).toBe(false);
    expect(overlap(box, { left: 10, top: 20, width: 20, height: 10 })).toBe(false);
  });

  it("picks a line from the key, and puts them all back on a second tap", () => {
    expect(nextFocus(null, "a")).toBe("a");
    expect(nextFocus("a", "b")).toBe("b");
    expect(nextFocus("a", "a")).toBeNull();
  });

  it("with folds, breaks a line where a fold lies between two values, to be bridged", () => {
    const points = [{ date: "2026-05-20", index: 0 }, { date: "2026-05-27", index: 3 }, { date: "2026-06-05", index: 8 }, { date: "2026-06-08", index: 9 }];
    // A fold over days 4–7 lies between the second and third values, though they are only 9 days apart.
    expect(foldRuns(points, [{ from: 4, to: 7 }]).map((run) => run.length)).toEqual([2, 2]);
    expect(foldRuns(points, []).map((run) => run.length)).toEqual([4]);
    expect(bridgesPath([[{ x: 0, y: 1 }, { x: 2, y: 3 }], [{ x: 10, y: 5 }]])).toBe("M2.0 3.0L10.0 5.0");
  });

  it("runs a line through its values outside the window, and scales to where it crosses the window's edges", () => {
    const points = [{ date: "2026-05-10", index: 2, value: 10 }];
    const through = withEdges(points, { before: { at: -2, date: "2026-05-06", value: 6 }, after: { at: 6, date: "2026-05-14", value: 14 } });
    expect(through.map((point) => point.index)).toEqual([-2, 2, 6]);
    // The window is 4 days: its edges are at −0.5 and 3.5.
    expect(edgeValues(through, 4)).toEqual([7.5, 11.5]);
  });
});
