// Where protein sits on Home's Strength chart (docs/training.md → Training card pages): a point a week on its own grams
// scale, under the strength line, and each week's own target as a stepped line. Positions are days from the window's
// first day (below 0 and past its end too, which the plot clips), so the line runs to both edges.
import { addDays } from "./dates";
import { foldRuns, valueAt, type OtherLine } from "./linesChart";
import { weekStart } from "./trainingNumbers";

export interface LineWeek { start: string; grams: number | null; target: number }
export interface WeekPoint { date: string; index: number; grams: number }
type Fold = { from: number; to: number };

/** A week with fewer days than this outside a fold has no point: its one day left would draw as a cliff. */
const MOST_OF_A_WEEK = 4;
const folded = (folds: readonly Fold[], index: number) => folds.some((fold) => index >= fold.from && index < fold.to);

/**
 * A point for each week with an average: at the week's middle, or at the edge of the history for the first and newest
 * one. Last week's stays the newest, out to today, until this week has a day that counts. `history` is every day on the chart, oldest first, and `from` the window's first day in it.
 */
export function weekPoints(history: readonly string[], from: number, folds: readonly Fold[], weeks: readonly LineWeek[]): WeekPoint[] {
  const place = new Map(history.map((date, index) => [date, index - from]));
  const newest = history.at(-1) ?? "";
  const known = weeks.filter((week): week is LineWeek & { grams: number } => week.grams != null);
  return known.flatMap((week, at) => {
    const [oldest, last] = [at === 0, at === known.length - 1 && addDays(week.start, 13) >= newest];
    const days = Array.from({ length: last ? 14 : 7 }, (_, day) => place.get(addDays(week.start, day)))
      .filter((index): index is number => index != null && !folded(folds, index));
    if (!days.length || (days.length < MOST_OF_A_WEEK && !oldest && !last)) return [];
    const index = oldest ? days[0] : last ? days[days.length - 1] : (days[0] + days[days.length - 1]) / 2;
    return [{ date: week.start, index, grams: week.grams }];
  });
}

/**
 * The line as the strength chart keeps its labels off it, over the window's `length` days. Its lowest week is labelled,
 * once there are three to be lowest of.
 */
export function besideLine(history: readonly string[], from: number, length: number, folds: readonly Fold[], weeks: readonly LineWeek[]): OtherLine {
  const y = gramsY(weeks);
  const points = weekPoints(history, from, folds, weeks);
  const heights = points.map((point) => ({ index: point.index, value: y(point.grams) }));
  const inside = points.filter((point) => point.index >= -0.5 && point.index <= length - 0.5);
  const low = inside.length < 3 ? null : inside.reduce((held, point) => (point.grams < held.grams ? point : held));
  return { at: (index) => valueAt(heights, index), low: low && { index: low.index, y: y(low.grams), text: `${low.grams} g` } };
}

/** Weeks next to each other join; a week without an average, or a fold, breaks the line and is crossed dotted. */
export const weekRuns = (points: readonly WeekPoint[], folds: readonly Fold[]) => foldRuns(points, folds, 7);

/** A day's target run: from the start of day `from` to the start of day `to`. */
export interface TargetStep { from: number; to: number; target: number }

/** Each week's target over its days, as runs of one target; none where a week has none, or on a fold. */
export function targetSteps(history: readonly string[], from: number, folds: readonly Fold[], weeks: readonly LineWeek[]): TargetStep[] {
  const targets = new Map(weeks.map((week) => [week.start, week.target]));
  const steps: TargetStep[] = [];
  history.forEach((date, at) => {
    const index = at - from;
    const target = targets.get(weekStart(date));
    if (target == null || folded(folds, index)) return;
    const run = steps.at(-1);
    if (run && run.to === index && run.target === target) run.to = index + 1;
    else steps.push({ from: index, to: index + 1, target });
  });
  return steps;
}

/** The plot's px from the top, one scale for the whole history: the targets near the top, the same grams everywhere. */
export function gramsY(weeks: readonly LineWeek[]): (grams: number) => number {
  const grams = weeks.flatMap((week) => week.grams ?? []);
  const targets = weeks.map((week) => week.target);
  const lo = Math.min(...targets.map((target) => target * 0.6), ...grams) - 4;
  const hi = Math.max(...targets, ...grams) * 1.03;
  return (value) => 132 - ((value - lo) / (hi - lo)) * 124;
}
