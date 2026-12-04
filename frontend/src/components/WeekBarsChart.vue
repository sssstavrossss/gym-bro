<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import { axisBounds } from "../lib/chartScale";
import { diffDays } from "../lib/dates";
import { evenAxisLabels, valueY } from "../lib/progressChart";
import type { WeekBar } from "../lib/trainingCard";

/**
 * A chart card page with a bar a week (the Training numbers card's Workouts, Cardio, Records, Sets, Volume, Time),
 * drawn over the days like every other page so swiping keeps the same stretch of time. A week short of its line is
 * lighter, the line is dashed, and this week, not over yet, has an outline up to its line.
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
  const first = props.dates[0];
  if (!first) return [];
  return props.bars.map((bar) => {
    const from = Math.max(0, diffDays(bar.start, first) * slot.value);
    const to = Math.min(W.value, (diffDays(bar.start, first) + 7) * slot.value);
    // The middle of the week's days in the window, so a week cut by the window's start or end still shows.
    const middle = (from + to) / 2;
    const width = Math.max(2, Math.min(14, (to - from) * 0.55));
    // Bars stand on the zero line, which sits a little above the plot's foot; a week with nothing has no bar.
    const base = y(0);
    const top = Math.min(base, y(bar.value));
    return {
      key: bar.start,
      x: middle - width / 2,
      width,
      top,
      height: Math.max(0, base - top),
      met: bar.met,
      line: bar.target == null ? null : y(bar.target),
      from,
      to,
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
      <rect v-if="bar.height > 0" :x="bar.x" :width="bar.width" :y="bar.top" :height="bar.height" rx="3" :class="['bar', bar.met ? 'met' : 'short']" :data-week-bar="bar.key" />
      <rect v-if="bar.ghost" :x="bar.x" :width="bar.width" :y="bar.ghost.top" :height="bar.ghost.height" rx="3" class="ghost" data-week-ghost />
    </template>
  </ChartFrame>
</template>

<style scoped>
.bar.met { fill: var(--chart-line); }
.bar.short { fill: color-mix(in srgb, var(--chart-line) 45%, transparent); }
.ghost { fill: none; stroke: var(--chart-line); stroke-width: 1.2; stroke-dasharray: 3 2; }
.tline { stroke: var(--text-tertiary); stroke-width: 1; stroke-dasharray: 4 3; }
</style>
