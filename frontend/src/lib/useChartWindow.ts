// The stretch of days a chart card shows (README → Progress on Home): the range's days, ending today or moved back by
// the strip or a held drag. Shared by the Home Progress card and the exercise page's card (ChartCard.vue).
import { computed, ref, type Ref } from "vue";
import { periodLabel } from "./dates";
import { centreOf, clampOffset, offsetForCentre, stripSpan, windowLength, windowOf } from "./progressWindow";

/**
 * `all` is every loaded day, oldest first, ending today. `lengthAt` (a card whose ranges count, README → Gaps fold on
 * Home's charts) gives the days that hold the range's count for a window ending `offset` days back; it's read at now,
 * and the window keeps that width wherever it moves, so the box never grows or shrinks as it passes a gap.
 */
export function useChartWindow<T extends { date: string }>(all: () => readonly T[], range: Ref<string>, lengthAt?: (offset: number) => number | null) {
  /** Days the window ends before today. Not saved: a reload starts at now. */
  const offset = ref(0);
  /**
   * Days back to the middle of the window, kept while switching range so the stretch in view stays in view (null at
   * now, which stays at now). Set only when the window moves, so switching back and forth doesn't drift.
   */
  let centre: number | null = null;
  /** "All" past six months scrolls inside the chart: pixels from its right end, and the dates in view. */
  const pan = ref(0);
  const span = ref<{ from: string; to: string } | null>(null);

  const history = computed(() => all().length);
  /** The days the strip covers: the history, a year at most for the fixed ranges. */
  const stripSpanDays = computed(() => stripSpan(range.value, history.value));
  /** Days in the window: the range (or its count's days), or the history when that is shorter. */
  const length = computed(() => Math.min(stripSpanDays.value, lengthAt?.(0) ?? windowLength(range.value, history.value)));
  const stripDays = computed<T[]>(() => all().slice(-stripSpanDays.value));
  const shownOffset = computed(() => clampOffset(offset.value, stripSpanDays.value, length.value));
  const days = computed<T[]>(() => windowOf(stripDays.value, length.value, shownOffset.value));
  const first = computed(() => days.value[0]?.date ?? "");
  const last = computed(() => days.value[days.value.length - 1]?.date ?? "");
  const periodText = computed(() => {
    if (!days.value.length) return "";
    if (range.value === "all" && span.value) return periodLabel(span.value.from, span.value.to);
    return periodLabel(first.value, last.value);
  });

  /** At most one move a frame, however fast the finger goes. */
  let pending: number | null = null;
  let frame = 0;
  let afterMove: (() => void) | null = null;
  function moveTo(value: number, after?: () => void) {
    pending = value;
    afterMove = after ?? null;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = clampOffset(pending ?? 0, stripSpanDays.value, length.value);
      pending = null;
      if (next !== shownOffset.value) {
        offset.value = next;
        centre = centreOf(next, length.value);
      }
      const run = afterMove;
      afterMove = null;
      run?.();
    });
  }
  /** A move still waiting for its frame keeps its place but not its follow-up (a lifted finger's readout). */
  function dropAfterMove() {
    afterMove = null;
  }
  function backToNow() {
    offset.value = 0;
    centre = null;
  }
  /** A new range keeps the same stretch in view; All shows everything and leaves the middle for the way back. */
  function setRange(value: string) {
    range.value = value;
    pan.value = 0;
    span.value = null;
    offset.value = value === "all" ? 0 : offsetForCentre(centre, stripSpan(value, history.value), windowLength(value, history.value));
  }
  function stop() {
    cancelAnimationFrame(frame);
  }

  return { offset, pan, span, history, length, stripSpanDays, stripDays, shownOffset, days, first, last, periodText, moveTo, dropAfterMove, backToNow, setRange, stop };
}

export type ChartWindow = ReturnType<typeof useChartWindow>;
