// The y labels' column on a chart's right (ChartFrame.vue). It fits the page's widest label plus a gap, rather than a
// fixed width sized for the widest label anywhere ("+10%", "3,000"), so a chart of short labels ("20") runs further
// right. The labels start just past the plot. The card, its folds, its strip and the hold all read the page's width.
import type { InjectionKey } from "vue";

export const Y_AXIS = {
  /** Before the labels are measured, and on a chart with none. */
  fallback: 34,
  /** Between the plot's end and the labels. */
  gap: 6,
  /** Never narrower, so a lone "0" keeps some room. */
  min: 18,
};

/** Given by a chart card's page: its chart reports the column it fitted, for the folds, the strip and the hold. */
export const Y_COLUMN_KEY: InjectionKey<(px: number) => void> = Symbol("y column");

/** The column for labels this wide (px), or null when there are none to fit. */
export function fitColumn(widths: readonly number[], cfg = Y_AXIS): number | null {
  const widest = Math.max(0, ...widths);
  return widest > 0 ? Math.max(cfg.min, Math.ceil(widest) + cfg.gap) : null;
}

/** The column a chart's element is drawn with (its `--ycol`), for reading a finger's place on the plot. */
export function columnOf(el: Element, cfg = Y_AXIS): number {
  const value = parseFloat(getComputedStyle(el).getPropertyValue("--ycol"));
  return Number.isFinite(value) && value > 0 ? value : cfg.fallback;
}
