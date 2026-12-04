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

/** A closed band through the points' highs, then back through their lows; empty with fewer than two. */
export function bandPath(points: readonly { x: number; high: number; low: number }[]): string {
  if (points.length < 2) return "";
  const top = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.high.toFixed(1)}`).join(" ");
  const bottom = [...points].reverse().map((p) => `L${p.x.toFixed(1)} ${p.low.toFixed(1)}`).join(" ");
  return `${top} ${bottom} Z`;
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
