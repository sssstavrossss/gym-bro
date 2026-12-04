<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import { axisBounds } from "../lib/chartScale";
import { bandPaths, joinedRuns, runsPath } from "../lib/linesChart";
import { evenAxisLabels, valueY } from "../lib/progressChart";

/**
 * A chart card page that has a value on some days only (an exercise's workouts): the line joins them, breaking where
 * two are more than four weeks apart (`LINE_GAP_DAYS`, the weight trend's fresh start), an optional
 * range runs under it in two shades as on the weight chart (the possible low–high faint, the likely part darker), a
 * record day's dot is filled, and the last value sits in a pill. Drawn in ChartFrame, like the Home pages.
 */
export interface SeriesDay {
  date: string;
  value: number | null;
  /** The possible range. */
  low?: number | null;
  high?: number | null;
  /** The likely range, inside it. */
  likelyLow?: number | null;
  likelyHigh?: number | null;
  record?: boolean;
}

const props = defineProps<{
  /** Every day in the window, oldest first; most have no value. */
  days: readonly SeriesDay[];
  range: string;
  title: string;
  selected: string;
  pan: number;
  /** The pill's text, with its unit. */
  format: (value: number) => string;
  /** A y label's text (no unit). */
  axis: (value: number) => string;
  /** Said when the window has no value. */
  empty: string;
}>();
const emit = defineEmits<{ "update:pan": [value: number]; span: [value: { from: string; to: string } | null] }>();

const H = 140;
const W = ref(0);
const dates = computed(() => props.days.map((day) => day.date));
const slot = computed(() => (props.days.length ? W.value / props.days.length : 0));
const xAt = (index: number) => (index + 0.5) * slot.value;

const points = computed(() => props.days.flatMap((day, index) => (day.value == null ? [] : [{ ...day, index, value: day.value }])));
const scale = computed(() => {
  const values = points.value.flatMap((p) => [p.value, p.low ?? p.value, p.high ?? p.value]);
  return values.length ? axisBounds(values) : null;
});
const y = (value: number) => (scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H);
const runs = computed(() => joinedRuns(points.value));
const line = computed(() => runsPath(runs.value.map((run) => run.map((p) => ({ x: xAt(p.index), y: y(p.value) })))));
const outer = computed(() => bandPaths(runs.value.map((run) => run.flatMap((p) => (p.low != null && p.high != null ? [{ x: xAt(p.index), high: y(p.high), low: y(p.low) }] : [])))));
const inner = computed(() => bandPaths(runs.value.map((run) => run.flatMap((p) => (p.likelyLow != null && p.likelyHigh != null ? [{ x: xAt(p.index), high: y(p.likelyHigh), low: y(p.likelyLow) }] : [])))));
const dots = computed(() => points.value.slice(0, -1).map((p) => ({ key: p.date, x: xAt(p.index), y: y(p.value), record: !!p.record })));
/** The last value's pill sits left of its dot and above it, inside the plot. */
const last = computed(() => {
  const p = points.value[points.value.length - 1];
  if (!p) return null;
  const text = props.format(p.value);
  const width = Math.round(text.length * 6.2 + 14);
  const x = xAt(p.index);
  return { x, y: y(p.value), text, width, left: Math.max(0, x - width - 6), top: Math.max(0, y(p.value) - 27), record: !!p.record };
});
const yLabels = computed(() => {
  const s = scale.value;
  return s ? evenAxisLabels(s.lo, s.hi, s.flat).map((mark) => ({ key: String(mark), top: y(mark), text: props.axis(mark) })) : [];
});
</script>

<template>
  <ChartFrame
    :dates="dates" :range="range" :title="title" :y-labels="yLabels" :empty="points.length ? '' : empty" :selected="selected" :pan="pan"
    @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
  >
    <path v-if="outer" :d="outer" fill="var(--text-primary)" fill-opacity="0.06" data-series-band-outer />
    <path v-if="inner" :d="inner" fill="var(--chart-line)" fill-opacity="0.18" data-series-band />
    <path :d="line" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" data-series-line />
    <template v-for="dot in dots" :key="dot.key">
      <circle v-if="dot.record" :cx="dot.x" :cy="dot.y" r="3.6" fill="var(--chart-line)" data-series-record />
      <circle v-else :cx="dot.x" :cy="dot.y" r="2.8" fill="var(--color-surface)" stroke="var(--chart-line)" stroke-width="1.6" data-series-dot />
    </template>
    <template v-if="last">
      <circle :cx="last.x" :cy="last.y" r="4" :fill="last.record ? 'var(--chart-line)' : 'var(--color-surface)'" stroke="var(--chart-line)" stroke-width="2.2" :data-series-record="last.record ? '' : undefined" />
      <!-- Held, the readout says the day's value, so the pill steps aside rather than sit under it. -->
      <template v-if="!selected">
        <rect :x="last.left" :y="last.top" :width="last.width" height="18" rx="9" fill="var(--color-surface-2)" />
        <text :x="last.left + last.width / 2" :y="last.top + 12.5" text-anchor="middle" class="pill" data-series-last>{{ last.text }}</text>
      </template>
    </template>
  </ChartFrame>
</template>
