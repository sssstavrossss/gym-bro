import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/dates";
import { besideLine, gramsY, targetSteps, weekPoints, weekRuns, type LineWeek } from "../src/lib/proteinLine";

/** Ten weeks from a Monday, the fourth with too little logged. */
const days = Array.from({ length: 70 }, (_, i) => addDays("2026-10-05", i));
const weeks: LineWeek[] = Array.from({ length: 10 }, (_, i) => ({ start: addDays("2026-10-05", i * 7), grams: i === 3 ? null : 100 + i, target: i < 6 ? 150 : 165 }));

describe("protein under the strength line", () => {
  it("covers every window from edge to edge, wherever it sits", () => {
    for (const length of [5, 12, 30, 70]) {
      for (let from = 0; from + length <= 70; from++) {
        const points = weekPoints(days, from, [], weeks);
        expect(points[0].index).toBeLessThanOrEqual(0);
        expect(points.at(-1)!.index).toBeGreaterThanOrEqual(length - 1);
      }
    }
  });

  it("puts a point at each week's middle, and the first and newest at the history's ends", () => {
    const points = weekPoints(days, 0, [], weeks);
    expect(points.map((point) => point.index).slice(0, 2)).toEqual([0, 10]);
    expect(points.at(-1)).toMatchObject({ index: 69, grams: 109 });
  });

  it("runs last week's average on to today while this week has none, whatever the weekday", () => {
    for (let today = 63; today < 70; today++) {
      const history = days.slice(0, today + 1);
      const points = weekPoints(history, 0, [], weeks.map((week, at) => (at === 9 ? { ...week, grams: null } : week)));
      expect(points.at(-1)).toMatchObject({ index: today, grams: 108 });
      expect(points.at(-2)).toMatchObject({ index: 52, grams: 107 });
    }
    // Older than last week it stays where it was: the weeks since have too little logged to say anything.
    const quiet = weekPoints(days, 0, [], weeks.map((week, at) => (at > 7 ? { ...week, grams: null } : week)));
    expect(quiet.at(-1)).toMatchObject({ index: 52, grams: 107 });
  });

  it("breaks at a week without an average", () => {
    expect(weekRuns(weekPoints(days, 0, [], weeks), []).map((run) => run.length)).toEqual([3, 6]);
  });

  it("breaks across a fold, and drops the week mostly in it", () => {
    const folds = [{ from: 35, to: 49 }];
    expect(weekRuns(weekPoints(days, 0, folds, weeks), folds).map((run) => run.length)).toEqual([3, 1, 3]);
    // Two days of the ninth week are folded away with the rest: its point moves to the middle of what's left.
    expect(weekPoints(days, 0, [{ from: 56, to: 58 }], weeks).find((point) => point.date === days[56])!.index).toBe(60);
  });

  it("steps the target where it changes, and leaves out weeks that have none and folds", () => {
    expect(targetSteps(days, 0, [], weeks)).toEqual([{ from: 0, to: 42, target: 150 }, { from: 42, to: 70, target: 165 }]);
    expect(targetSteps(days, 7, [], weeks.slice(2))).toEqual([{ from: 7, to: 35, target: 150 }, { from: 35, to: 63, target: 165 }]);
    expect(targetSteps(days, 0, [{ from: 10, to: 20 }], weeks)[1]).toEqual({ from: 20, to: 42, target: 150 });
  });

  it("names the lowest week in the window, once there are three to be lowest of", () => {
    // The window starts in the third week: the first two are lower, and out of it.
    const beside = besideLine(days, 14, 35, [], weeks);
    expect(beside.low).toEqual({ index: 3, y: gramsY(weeks)(102), text: "102 g" });
    expect(beside.at(3)).toBe(beside.low!.y);
    expect(besideLine(days, 56, 10, [], weeks).low).toBeNull();
  });

  it("keeps one grams scale for the whole history, the highest target near the top", () => {
    const y = gramsY(weeks);
    expect(y(165)).toBeLessThan(20);
    expect(y(150)).toBeGreaterThan(y(165));
    // The lowest of the averages and 6/10 of the lowest target sit near the foot.
    expect(y(150 * 0.6)).toBeGreaterThan(120);
  });
});
