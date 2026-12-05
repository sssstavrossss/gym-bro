<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import { axisBounds } from "../lib/chartScale";
import { FOLD, placeWeeks, plotBand, type GapBand } from "../lib/folds";
import { evenAxisLabels, valueY } from "../lib/progressChart";
import type { WeekBar } from "../lib/trainingCard";

/**
 * A chart card page with a bar a week (the Training numbers card's Workouts, Cardio, Records, Sets, Volume, Time),
 * drawn over the days like every other page so swiping keeps the same stretch of time. A week short of its line is
 * lighter, the line is dashed, and this week, not over yet, has an outline up to its line.
 *
 * Each bar sits at its week's middle, one width for all, so the bars keep their spacing as the window moves; only a
 * week a folded gap cuts moves off the band and narrows (`placeWeeks`), and nothing draws on a band.
 */
const props = defineProps<{
  /** Every day in the window, oldest first. */
  dates: readonly string[];
  bars: readonly WeekBar[];
  range: string;
  title: string;
  selected: string;
  pan: number;
  axis: (value: number) => string;
  empty: string;
  /** Folded gaps in `dates` (the card draws the bands): the bars keep clear of them. */
  folds?: readonly GapBand[];
}>();
const emit = defineEmits<{ "update:pan": [value: number]; span: [value: { from: string; to: string } | null] }>();

const H = 140;
const W = ref(0);
const slot = computed(() => (props.dates.length ? W.value / props.dates.length : 0));
const scale = computed(() => {
  const values = props.bars.flatMap((bar) => [bar.value, bar.target ?? 0]);
  if (!values.length) return null;
  const { hi, flat } = axisBounds([0, ...values]);
  return { lo: 0, hi: Math.max(hi, 1), flat };
});
const y = (value: number) => (scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H);

const drawn = computed(() => {
  const px = slot.value;
  if (!props.dates.length || !px) return [];
  const cfg = FOLD.bars;
  const width = Math.max(cfg.minPx, Math.min(cfg.maxPx, 7 * px * cfg.ofWeek)) / px;
  const bands = (props.folds ?? []).map((fold) => plotBand(fold, px));
  const byStart = new Map(props.bars.map((bar) => [bar.start, bar]));
  return placeWeeks(props.bars.map((bar) => bar.start), props.dates, bands, width, cfg.clearPx / px, cfg.apartPx / px, cfg.minPx / px).map((week) => {
    const bar = byStart.get(week.start)!;
    // Bars stand on the zero line, which sits a little above the plot's foot; a week with nothing has no bar.
    const base = y(0);
    const top = Math.min(base, y(bar.value));
    // Cut by the plot's ends (placeWeeks lets an edge bar run past them rather than come near its neighbour).
    const left = Math.max(0, week.x * px);
    const right = Math.min(W.value, (week.x + week.w) * px);
    return {
      key: bar.start,
      x: left,
      width: Math.max(0, right - left),
      top,
      height: Math.max(0, base - top),
      met: bar.met,
      line: bar.target == null ? null : y(bar.target),
      from: week.from * px,
      to: week.to * px,
      ghost: bar.now && bar.target != null && bar.value < bar.target ? { top: y(bar.target), height: Math.max(0, top - y(bar.target)) } : null,
    };
  });
});
const yLabels = computed(() => {
  const s = scale.value;
  return s ? evenAxisLabels(s.lo, s.hi, s.flat).map((mark) => ({ key: String(mark), top: y(mark), text: props.axis(mark) })) : [];
});
</script>

<template>
  <ChartFrame
    :dates="dates" :range="range" :title="title" :y-labels="yLabels" :empty="bars.some((bar) => bar.value > 0) ? '' : empty" :selected="selected" :pan="pan"
    @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
  >
    <template v-for="bar in drawn" :key="bar.key">
      <line v-if="bar.line != null" :x1="bar.from" :x2="bar.to" :y1="bar.line" :y2="bar.line" class="tline" data-week-line />
      <rect v-if="bar.height > 0 && bar.width > 0" :x="bar.x" :width="bar.width" :y="bar.top" :height="bar.height" rx="3" :class="['bar', bar.met ? 'met' : 'short']" :data-week-bar="bar.key" />
      <rect v-if="bar.ghost && bar.width > 0" :x="bar.x" :width="bar.width" :y="bar.ghost.top" :height="bar.ghost.height" rx="3" class="ghost" data-week-ghost />
    </template>
  </ChartFrame>
</template>

<style scoped>
.bar.met { fill: var(--chart-line); }
.bar.short { fill: color-mix(in srgb, var(--chart-line) 45%, transparent); }
.ghost { fill: none; stroke: var(--chart-line); stroke-width: 1.2; stroke-dasharray: 3 2; }
.tline { stroke: var(--text-tertiary); stroke-width: 1; stroke-dasharray: 4 3; }
</style>
