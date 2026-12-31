import { diffDays } from "./dates";
import { FRESH_START_GAP_DAYS } from "./progressWindow";

/**
 * Pure parts of the charts that draw an estimate's range in two shades (SeriesChart's est. max, LinesChart's lines),
 * and of LinesChart's end labels. Shared by the Training numbers card and the exercise page.
 */

/** The colour tokens of the lines that share a chart, in order; a chart never draws more. */
export const LINE_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"] as const;

/**
 * The likely part of an estimate's range: `share` of the way from the value to each end. The whole range is the
 * possible part, so with a share of ½ possible is twice likely, as on the weight chart.
 */
export function likelyRange(value: number, low: number, high: number, share: number): { low: number; high: number } {
  return { low: value - (value - low) * share, high: value + (high - value) * share };
}

/**
 * Values farther apart than this, in days, aren't joined: the line breaks across the gap, as the weight trend does
 * at a fresh start, so months away never draw as a slow climb or slide that didn't happen.
 */
export const LINE_GAP_DAYS = FRESH_START_GAP_DAYS;

/** The points in the runs a line joins, oldest first: a run ends where the next point is more than `gapDays` later. */
export function joinedRuns<T extends { date: string }>(points: readonly T[], gapDays = LINE_GAP_DAYS): T[][] {
  const runs: T[][] = [];
  points.forEach((point, index) => {
    if (index === 0 || diffDays(point.date, points[index - 1].date) > gapDays) runs.push([]);
    runs[runs.length - 1].push(point);
  });
  return runs;
}

/** A line through each run, lifting the pen between them. */
export function runsPath(runs: readonly (readonly { x: number; y: number }[])[]): string {
  return runs.flatMap((run) => run.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)).join(" ");
}

/**
 * Each day's value for a strip's one line: a day without one takes the last value, unless the stretch it's in (to
 * the next value, or to the last day) is longer than `gapDays`; then it has none, and the strip breaks as the chart does.
 */
export function carriedForward<T>(dates: readonly string[], values: readonly (T | null)[], gapDays = LINE_GAP_DAYS): (T | null)[] {
  const out = new Array<T | null>(dates.length).fill(null);
  let last = -1;
  const carry = (to: number, until: string) => {
    if (last >= 0 && diffDays(until, dates[last]) <= gapDays) for (let i = last + 1; i < to; i++) out[i] = values[last];
  };
  values.forEach((value, index) => {
    if (value == null) return;
    carry(index, dates[index]);
    out[index] = value;
    last = index;
  });
  if (dates.length) carry(dates.length, dates[dates.length - 1]);
  return out;
}

/** A closed band through the points' highs, then back through their lows; empty with fewer than two. */
export function bandPath(points: readonly { x: number; high: number; low: number }[]): string {
  if (points.length < 2) return "";
  const top = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.high.toFixed(1)}`).join(" ");
  const bottom = [...points].reverse().map((p) => `L${p.x.toFixed(1)} ${p.low.toFixed(1)}`).join(" ");
  return `${top} ${bottom} Z`;
}

/** A band per run, skipping runs too short for one. */
export function bandPaths(runs: readonly (readonly { x: number; high: number; low: number }[])[]): string {
  return runs.map(bandPath).filter(Boolean).join(" ");
}

/**
 * Where each end label goes (its text's middle, in plot y) so no two are closer than `gap`: in order down the plot,
 * each is pushed below the one above, then the whole run is pushed up if the last one fell past `height`. A label
 * moves as little as it can, so one on its own sits at its line's end.
 */
export function spreadLabels(ys: readonly number[], gap: number, height: number): number[] {
  const order = ys.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  const placed = order.map((item) => item.y);
  for (let i = 0; i < placed.length; i++) {
    placed[i] = Math.max(placed[i], gap / 2, i ? placed[i - 1] + gap : -Infinity);
  }
  for (let i = placed.length - 1; i >= 0; i--) {
    placed[i] = Math.min(placed[i], height - gap / 2, i < placed.length - 1 ? placed[i + 1] - gap : Infinity);
  }
  const out = new Array<number>(ys.length);
  order.forEach((item, i) => { out[item.index] = placed[i]; });
  return out;
}

/** The next focus when a line's name in the key is tapped: that line, or none when it was already the one. */
export function nextFocus(focus: string | null, id: string): string | null {
  return focus === id ? null : id;
}

// ---- Across folded gaps (README → Gaps fold on Home's charts) ----

/**
 * A line's runs on a card that folds gaps: a run ends where a fold (or a stretch past `LINE_GAP_DAYS`) lies between
 * two values, and the runs are joined by a dashed bridge (`bridgesPath`), so a line never falls apart into lone dots:
 * the gap is a stretch with no log in it, not the end of the line.
 */
export function foldRuns<T extends { date: string; index: number }>(points: readonly T[], folds: readonly { from: number; to: number }[], gapDays = LINE_GAP_DAYS): T[][] {
  const runs: T[][] = [];
  points.forEach((point, i) => {
    const prev = points[i - 1];
    if (!prev || diffDays(point.date, prev.date) > gapDays || folds.some((fold) => prev.index < fold.from && point.index >= fold.to)) runs.push([]);
    runs[runs.length - 1].push(point);
  });
  return runs;
}

/** A line's nearest value outside the window on one side, at its day index from the window's first day. */
export interface Edge { at: number; date: string; value: number; low?: number | null; high?: number | null; likelyLow?: number | null; likelyHigh?: number | null }
export interface Edges { before?: Edge; after?: Edge }
export type EdgePoint = Edge & { index: number; edge: true };

/** The points a line draws through: the window's, with the nearest value outside it on each side (the plot clips them). */
export function withEdges<T extends { index: number; value: number; date: string }>(points: readonly T[], edges: Edges | undefined): (T | EdgePoint)[] {
  const out: (T | EdgePoint)[] = [...points];
  if (edges?.before) out.unshift({ ...edges.before, index: edges.before.at, edge: true });
  if (edges?.after) out.push({ ...edges.after, index: edges.after.at, edge: true });
  return out;
}

/** The values where a line crosses the window's edges (index −0.5 and `length` − 0.5), for the y scale. */
export function edgeValues(list: readonly { index: number; value: number }[], length: number): number[] {
  const at = (x: number) => {
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      if (a.index <= x && b.index >= x) return a.value + ((b.value - a.value) * (x - a.index)) / (b.index - a.index || 1);
    }
    return null;
  };
  return [at(-0.5), at(length - 0.5)].filter((v): v is number => v != null);
}

/** A line's value at day `index`, between the points either side of it; null past its ends. */
export function valueAt(points: readonly { index: number; value: number }[], index: number): number | null {
  const at = points.findIndex((point) => point.index >= index);
  const [a, b] = [points[at - 1], points[at]];
  return a && b ? a.value + ((b.value - a.value) * (index - a.index)) / (b.index - a.index || 1) : null;
}

/** A second line on a chart's plot, in px from its top: its height at a day, and its lowest point with what it says. */
export interface OtherLine {
  at: (index: number) => number | null;
  low: { index: number; y: number; text: string } | null;
}

export interface Box { left: number; top: number; width: number; height: number }

/** A line's height in the plot at an x, null where it isn't drawn. */
type LineAt = (x: number) => number | null;

export const overlap = (a: Box, b: Box): boolean =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

const ALONG = 9;
const across = (box: Box) => Array.from({ length: ALONG }, (_, i) => box.left + (box.width * i) / (ALONG - 1));

/** Of the places a label could go, the first with the least of the plot's lines under it. */
export function clearest(spots: readonly Box[], lines: readonly LineAt[]): Box | null {
  const under = (box: Box) => across(box)
    .flatMap((x) => lines.map((line) => line(x)))
    .filter((y) => y != null && y > box.top - 2 && y < box.top + box.height + 2).length;
  return spots.map((box) => ({ box, count: under(box) })).reduce<{ box: Box; count: number } | null>((best, spot) => (best && best.count <= spot.count ? best : spot), null)?.box ?? null;
}

/** The dashed bridges between runs: each run's last value to the next one's first. */
export function bridgesPath(runs: readonly (readonly { x: number; y: number }[])[]): string {
  return runs.slice(1).map((run, i) => {
    const a = runs[i][runs[i].length - 1];
    const b = run[0];
    return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }).join("");
}

/** Farther than this over its dot, in px, a pill no longer reads as that dot's. */
const PILL_REACH = 40;
/**
 * Where the last value's pill goes: left of its dot and above it, or where that covers less of `lines` (its own first):
 * under the dot, if it ends by `floor`, or over the highest point its own line has there, while that's near the dot.
 */
export function pillPlace(dot: { x: number; y: number }, size: { width: number; height: number }, floor: number, lines: readonly LineAt[]): Box {
  const above = { left: Math.max(0, dot.x - size.width - 6), top: Math.max(0, dot.y - size.height - 8), ...size };
  const below = { ...above, top: dot.y + 8 };
  const highest = Math.min(dot.y, ...across(above).flatMap((x) => lines[0]?.(x) ?? []));
  const over = { ...above, top: Math.max(0, highest - size.height - 5) };
  const spots = [above, ...(below.top + size.height <= floor ? [below] : []), ...(dot.y - over.top - size.height <= PILL_REACH ? [over] : [])];
  return clearest(spots, lines) ?? above;
}
