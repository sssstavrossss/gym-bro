import { computed } from "vue";
import { dayBands, heldBand, piecesOf, segName, stripRow, tintsOf, type Band, type StripName, type StripSeg } from "./planBands";
import { fontsReady } from "./textWidth";

/**
 * A chart's plan strip and the tint behind its line (docs/training.md → Plans on the charts), for the days on screen.
 * The strip's words are measured once per plot width and window, not on every frame of a hold: holding only lights
 * the held day's block.
 */
export function usePlanStrip(
  dates: () => readonly string[],
  bands: () => readonly Band[],
  heldDate: () => string | null | undefined,
  cut?: () => ((date: string) => boolean) | undefined,
) {
  const days = computed(() => dayBands(dates(), bands(), cut?.()));
  const pieces = computed(() => piecesOf(days.value));
  const held = computed(() => heldBand(dates(), days.value, heldDate()));
  const tints = computed(() => tintsOf(pieces.value, dates().length, held.value));
  /** Each plot width's layout, until the days or the fonts change. */
  const layouts = computed(() => {
    void pieces.value;
    void fontsReady.value;
    return new Map<number, ReturnType<typeof stripRow>>();
  });

  /** The strip at a page's plot width, the held block lit. */
  function strip(plotW: number): { segs: StripSeg[]; names: StripName[] } {
    const cache = layouts.value;
    let row = cache.get(plotW);
    if (!row) {
      row = stripRow(pieces.value, plotW / Math.max(1, dates().length));
      cache.set(plotW, row);
    }
    const lit = held.value;
    return {
      segs: row.segs.map((seg) => ({
        key: seg.key, left: seg.left, width: seg.width, label: seg.label, icon: seg.icon, on: seg.band === lit, name: segName(seg.band),
        attrs: { "data-plan-block": seg.band.key, ...(seg.band.verdict ? { "data-verdict": seg.band.verdict } : {}) },
      })),
      names: row.names.map((name) => ({ ...name, on: lit?.planId === name.planId })),
    };
  }

  /** The block a segment's key is part of. */
  const bandOf = (key: string): Band | null => bands().find((item) => key.startsWith(`${item.key}:`)) ?? null;

  return { tints, strip, bandOf, held };
}
