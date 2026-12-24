<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import { axisBounds } from "../lib/chartScale";
import { bandPaths, bridgesPath, clearest, edgeValues, foldRuns, joinedRuns, runsPath, valueAt, withEdges, type Edges, type OtherLine } from "../lib/linesChart";
import { evenAxisLabels, valueY } from "../lib/progressChart";

/**
 * A chart card page that has a value on some days only (an exercise's workouts): the line joins them, breaking where
 * two are more than four weeks apart (`LINE_GAP_DAYS`, the weight trend's fresh start), an optional
 * range runs under it in two shades as on the weight chart (the possible low–high faint, the likely part darker), a
 * record day's dot is filled, and the last value sits in a pill. Drawn in ChartFrame, like the Home pages.
 *
 * On a card that folds gaps (`folds`), the line runs on to the plot's edges through its nearest values outside the
 * window (`edges`), crosses a fold or a long break as a dashed bridge, and draws hollow dots only while a day is wide
 * enough to tell them apart.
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
  /** A day done light on purpose: a pale dot, off the line (`value` is null). */
  light?: number | null;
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
  /** The least the axis covers, so a line that hardly moved doesn't look like it did. */
  minSpan?: number;
  /** Another line drawn on this plot, by day from the window's first: the labels keep off it, and its lowest is named. */
  other?: OtherLine;
  /** Said when the window has no value. */
  empty: string;
  /** Folded gaps by day from the window's first day, those outside it too (README → Gaps fold on Home's charts). */
  folds?: readonly { from: number; to: number }[];
  /** The nearest value outside the window each side. */
  edges?: Edges;
  /** A flat or falling stretch, bracketed under the line with `text` (docs/training.md → Stuck lifts). */
  mark?: { from: string; to: string; text: string } | null;
}>();
const emit = defineEmits<{ "update:pan": [value: number]; span: [value: { from: string; to: string } | null] }>();

const H = 140;
const W = ref(0);
const dates = computed(() => props.days.map((day) => day.date));
const slot = computed(() => (props.days.length ? W.value / props.days.length : 0));
const xAt = (index: number) => (index + 0.5) * slot.value;

const points = computed(() => props.days.flatMap((day, index) => (day.value == null ? [] : [{ ...day, index, value: day.value }])));
const through = computed(() => (props.folds ? withEdges(points.value, props.edges) : points.value));
const scale = computed(() => {
  const values = [
    ...points.value.flatMap((p) => [p.value, p.low ?? p.value, p.high ?? p.value]),
    ...props.days.flatMap((day) => day.light ?? []),
    ...(props.folds ? edgeValues(through.value, props.days.length) : []),
  ];
  if (!values.length) return null;
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const spare = Math.max(0, (props.minSpan ?? 0) - (high - low)) / 2;
  return axisBounds(spare ? [low - spare, high + spare] : values);
});
const y = (value: number) => (scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H);
const pale = computed(() => props.days.flatMap((day, index) => (day.light == null ? [] : [{ key: day.date, x: xAt(index), y: y(day.light) }])));
const runs = computed(() => (props.folds ? foldRuns(through.value, props.folds) : joinedRuns(points.value)));
const xy = computed(() => runs.value.map((run) => run.map((p) => ({ x: xAt(p.index), y: y(p.value) }))));
const line = computed(() => runsPath(xy.value));
const bridge = computed(() => (props.folds ? bridgesPath(xy.value) : ""));
const outer = computed(() => bandPaths(runs.value.map((run) => run.flatMap((p) => (p.low != null && p.high != null ? [{ x: xAt(p.index), high: y(p.high), low: y(p.low) }] : [])))));
const inner = computed(() => bandPaths(runs.value.map((run) => run.flatMap((p) => (p.likelyLow != null && p.likelyHigh != null ? [{ x: xAt(p.index), high: y(p.likelyHigh), low: y(p.likelyLow) }] : [])))));
/** A hollow dot on every value (with folds, only while a day is wide enough to tell them apart); records always. */
const DOT_MIN_SLOT = 4;
const dots = computed(() => points.value.slice(0, -1)
  .filter((p) => p.record || !props.folds || slot.value >= DOT_MIN_SLOT)
  .map((p) => ({ key: p.date, x: xAt(p.index), y: y(p.value), record: !!p.record })));
/** With folds, a line passing through the window without a value in it still draws. */
const passes = computed(() => !!props.folds && !!props.edges?.before && !!props.edges?.after);
/** This chart's line and the other one, by x in the plot. */
const lines = [
  (at: number) => {
    const own = valueAt(through.value, at / slot.value - 0.5);
    return own == null ? null : y(own);
  },
  (at: number) => props.other?.at(at / slot.value - 0.5) ?? null,
];
const PILL_H = 19;
/** The last value's pill sits left of its dot, above it, or below it where that covers less of the lines. */
const last = computed(() => {
  const p = points.value[points.value.length - 1];
  if (!p) return null;
  const text = props.format(p.value);
  const width = Math.round(text.length * 6.2 + 14);
  const x = xAt(p.index);
  const left = Math.max(0, x - width - 6);
  const above = { left, top: Math.max(0, y(p.value) - 27), width, height: PILL_H };
  const below = { ...above, top: y(p.value) + 8 };
  const { top } = (props.other && below.top + PILL_H <= H ? clearest([above, below], lines) : null) ?? above;
  return { x, y: y(p.value), text, width, left, top, record: !!p.record };
});
const LOW_H = 12;
/** The other line's lowest value: under its point, beside it or over it, clear of the pill and as clear of the lines as can be. */
const low = computed(() => {
  const point = props.other?.low;
  if (!point || !slot.value) return null;
  const x = xAt(point.index);
  const width = Math.round(point.text.length * 5.6 + 4);
  const middle = Math.min(W.value - width, Math.max(0, x - width / 2));
  const beside = point.y - LOW_H / 2;
  const pill = last.value;
  const spots = [[middle, point.y + 5], [x + 6, beside], [x - 6 - width, beside], [middle, point.y - 5 - LOW_H]]
    .map(([left, top]) => ({ left, top, width, height: LOW_H }))
    .filter(({ left, top }) => left >= 0 && left + width <= W.value && top >= 0 && top + LOW_H <= H)
    .filter(({ left, top }) => !pill || left + width < pill.left || left > pill.x + 6 || top + LOW_H < pill.top || top > pill.top + PILL_H);
  const spot = clearest(spots, lines);
  return spot && { x: spot.left + width / 2, y: spot.top + 9.5, text: point.text };
});
/**
 * The marked stretch: a bracket under the line's lowest point in it, its words from its start, and both under the last
 * value's pill when that would cover them. A stretch that began before the dates shown has no tick at the start.
 */
const marked = computed(() => {
  const mark = props.mark;
  if (!mark || !slot.value || !scale.value) return null;
  const from = props.days.findIndex((day) => day.date >= mark.from);
  const until = props.days.filter((day) => day.date <= mark.to).length - 1;
  const inside = points.value.filter((p) => p.index >= from && p.index <= until);
  if (from < 0 || until <= from || !inside.length) return null;
  const open = from === 0 && props.days[0].date > mark.from;
  const x1 = open ? 0 : xAt(from);
  const x2 = xAt(inside[inside.length - 1].index);
  const width = Math.round(mark.text.length * 5.9 + 8);
  const under = Math.max(...inside.map((p) => y(p.value))) + 10;
  const pill = last.value;
  const covered = !!pill && pill.left < x2 && pill.left + pill.width > x1 && pill.top < under + 16 && pill.top + PILL_H > under - 5;
  const top = Math.min(H - 20, covered ? pill.top + PILL_H + 8 : under);
  return { x1, x2, y: top, open, text: mark.text, tx: Math.max(0, Math.min(W.value - width, x1 + 2)) };
});
const yLabels = computed(() => {
  const s = scale.value;
  return s ? evenAxisLabels(s.lo, s.hi, s.flat).map((mark) => ({ key: String(mark), top: y(mark), text: props.axis(mark) })) : [];
});
</script>

<template>
  <ChartFrame
    :dates="dates" :range="range" :title="title" :y-labels="yLabels" :empty="points.length || passes || pale.length ? '' : empty" :selected="selected" :pan="pan"
    @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
  >
    <path v-if="outer" :d="outer" fill="var(--text-primary)" fill-opacity="0.06" data-series-band-outer />
    <path v-if="inner" :d="inner" fill="var(--chart-line)" fill-opacity="0.18" data-series-band />
    <path :d="line" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" data-series-line />
    <path v-if="bridge" :d="bridge" fill="none" stroke="var(--chart-line)" stroke-opacity="0.75" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 5" data-series-bridge />
    <circle v-for="dot in pale" :key="dot.key" :cx="dot.x" :cy="dot.y" r="2.8" fill="var(--text-tertiary)" fill-opacity="0.55" data-series-light />
    <template v-for="dot in dots" :key="dot.key">
      <circle v-if="dot.record" :cx="dot.x" :cy="dot.y" r="3.6" fill="var(--chart-line)" data-series-record />
      <circle v-else :cx="dot.x" :cy="dot.y" r="2.8" fill="var(--color-surface)" stroke="var(--chart-line)" stroke-width="1.6" data-series-dot />
    </template>
    <text v-if="low" :x="low.x" :y="low.y" text-anchor="middle" class="tag" data-series-other-low>{{ low.text }}</text>
    <!-- Held, the readout speaks, so the bracket steps aside as the pill does. -->
    <g v-if="marked && !selected" data-series-mark>
      <path
        :d="`M${marked.x1} ${marked.y - (marked.open ? 0 : 5)}V${marked.y}H${marked.x2}V${marked.y - 5}`"
        fill="none" stroke="var(--text-secondary)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
      />
      <text :x="marked.tx" :y="marked.y + 13" class="marktext">{{ marked.text }}</text>
    </g>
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

<style scoped>
.marktext { fill: var(--text-primary); font-size: 11px; font-weight: 600; stroke: var(--color-surface); stroke-width: 3px; paint-order: stroke; stroke-linejoin: round; }
</style>
