<script setup lang="ts">
import { computed, ref, useId } from "vue";
import ChartFrame from "./ChartFrame.vue";
import { axisBounds } from "../lib/chartScale";
import { formatDecimal } from "../lib/format";
import { kgTo, type WeightUnit } from "../lib/units";
import { evenAxisLabels, valueY } from "../lib/progressChart";
import { bridgesPath, edgeValues } from "../lib/linesChart";
import { trendExtent, trendShapes, type TrendDay, type TrendEdges, type TrendSample } from "../lib/weightTrend";

/**
 * The weight trend with its weigh-ins, drawn in ChartFrame. Home, the weigh-in sheet and the weigh-in card an AI's
 * chat shows all draw it here, so it's the same graph everywhere. It reads nothing but its props.
 */
const props = defineProps<{
  title: string;
  range: string;
  days: readonly TrendDay[];
  weighIns: readonly { date: string; kg: number }[];
  weightUnit: WeightUnit;
  selected: string;
  pan: number;
  /** A weight that isn't logged yet (kg), drawn as a hollow dot on the selected day. */
  preview?: number | null;
  /**
   * On a card that folds gaps. The trend then crosses a fresh start's gap as a dashed bridge, and runs on to the plot's
   * edge when the window starts or ends in one, instead of stopping (README → Gaps fold on Home's charts).
   */
  trendEdges?: TrendEdges | null;
}>();
const emit = defineEmits<{ "update:pan": [value: number]; span: [value: { from: string; to: string } | null] }>();

const H = 140;
const uid = useId();
/** The frame's drawing width, which it measures. */
const W = ref(0);
const dates = computed(() => props.days.map((day) => day.date));
const n = computed(() => props.days.length);
const slot = computed(() => (n.value ? W.value / n.value : 0));
function xAt(index: number) {
  return (index + 0.5) * slot.value;
}

// In the shown unit, so the axis steps work in pounds the way they do in kilograms.
const shownWeighIns = computed(() => props.weighIns.map((row) => ({ date: row.date, value: kgTo(row.kg, props.weightUnit) })));
const samples = computed<TrendSample[]>(() => props.days.map((day) => ({
  trend: day.trendKg == null ? null : kgTo(day.trendKg, props.weightUnit),
  band: day.trendBandKg == null ? null : kgTo(day.trendBandKg, props.weightUnit),
  measured: day.trendMeasured ?? false,
})));
/** The trend's values the bridges join: the window's, with the edges outside it when the window ends in a gap. */
const through = computed(() => {
  const edges = props.trendEdges;
  if (!edges) return null;
  const list = samples.value.flatMap((sample, index) => (sample.trend == null ? [] : [{ index, value: sample.trend }]));
  const at = (edge: { at: number; kg: number }) => ({ index: edge.at, value: kgTo(edge.kg, props.weightUnit) });
  if (edges.before && samples.value[0]?.trend == null) list.unshift(at(edges.before));
  if (edges.after && samples.value[samples.value.length - 1]?.trend == null) list.push(at(edges.after));
  return list;
});
const scale = computed(() => {
  const values = [
    ...shownWeighIns.value.map((row) => row.value),
    ...trendExtent(samples.value),
    ...(through.value ? edgeValues(through.value, n.value) : []),
  ];
  return values.length ? axisBounds(values) : null;
});
function wy(value: number) {
  return scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H;
}
const shapes = computed(() => trendShapes(samples.value, xAt, wy));
/** Each stretch with no trend between two values (a fresh start's gap), as one dashed step. */
const bridge = computed(() => {
  const list = through.value;
  if (!list) return "";
  const runs: { x: number; y: number }[][] = [];
  list.forEach((point, i) => {
    if (!i || point.index - list[i - 1].index > 1) runs.push([]);
    runs[runs.length - 1].push({ x: xAt(point.index), y: wy(point.value) });
  });
  return bridgesPath(runs);
});
const dots = computed(() => {
  const index = new Map(props.days.map((day, i) => [day.date, i]));
  return shownWeighIns.value.flatMap((row) => {
    const i = index.get(row.date);
    return i == null ? [] : [{ key: row.date, x: xAt(i), y: wy(row.value) }];
  });
});
const dotRadius = computed(() => (slot.value < 2.5 ? 1.6 : slot.value < 8 ? 2.2 : 2.8));
const lastTrend = computed(() => {
  for (let i = samples.value.length - 1; i >= 0; i -= 1) {
    const value = samples.value[i].trend;
    if (value != null) return { x: xAt(i), y: wy(value), text: formatDecimal(value) };
  }
  return null;
});
const ticks = computed(() => {
  if (!scale.value) return [];
  const { lo, hi, flat } = scale.value;
  return evenAxisLabels(lo, hi, flat).map((mark) => ({ key: `w${mark}`, top: wy(mark), text: formatDecimal(mark) }));
});
const marker = computed(() => {
  const index = props.days.findIndex((day) => day.date === props.selected);
  return index < 0 ? null : xAt(index);
});
/** The preview's radius, and how far its ring reaches with its line. */
const PREVIEW = { r: 5, reach: 6 };
const previewDot = computed(() => {
  if (props.preview == null || marker.value == null || !scale.value) return null;
  // Whole inside the plot: a value far off the scale does not rescale the chart while you type, and the last day's
  // ring isn't cut off at the edge.
  const inside = (at: number, size: number) => Math.min(size - PREVIEW.reach, Math.max(PREVIEW.reach, at));
  return { x: inside(marker.value, W.value), y: inside(wy(kgTo(props.preview, props.weightUnit)), H) };
});
</script>

<template>
  <ChartFrame
    :dates="dates" :range="range" :title="title" :y-labels="ticks" :empty="scale ? '' : 'No weigh-ins in this range.'" :selected="selected" :pan="pan"
    @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
  >
    <defs>
      <clipPath :id="`wplot-${uid}`"><rect x="0" y="0" :width="W" :height="H" /></clipPath>
    </defs>
    <!-- Possible range (±2σ) in a faint neutral, then the likely range (±1σ) in the chart colour. -->
    <path v-if="shapes.outer" :d="shapes.outer" :clip-path="`url(#wplot-${uid})`" fill="var(--text-primary)" fill-opacity="0.06" data-band-outer />
    <path v-if="shapes.inner" :d="shapes.inner" :clip-path="`url(#wplot-${uid})`" fill="var(--chart-line)" fill-opacity="0.18" data-band />
    <circle v-for="dot in dots" :key="dot.key" :cx="dot.x" :cy="dot.y" :r="dotRadius" fill="var(--chart-line)" fill-opacity="0.4" />
    <path v-if="bridge" :d="bridge" :clip-path="`url(#wplot-${uid})`" fill="none" stroke="var(--chart-line)" stroke-opacity="0.75" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 5" data-trend-bridge />
    <path v-if="shapes.dashed" :d="shapes.dashed" fill="none" stroke="var(--chart-line)" stroke-opacity="0.75" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 5" data-trend-dashed />
    <path v-if="shapes.solid" :d="shapes.solid" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" data-trend-solid />
    <template v-if="lastTrend">
      <circle :cx="lastTrend.x" :cy="lastTrend.y" r="4" fill="var(--color-surface)" stroke="var(--chart-line)" stroke-width="2.2" />
      <rect :x="lastTrend.x - 48" :y="Math.max(0, lastTrend.y - 27)" width="42" height="18" rx="9" fill="var(--color-surface-2)" />
      <text :x="lastTrend.x - 27" :y="Math.max(0, lastTrend.y - 27) + 12.5" text-anchor="middle" class="pill" data-trend-label>{{ lastTrend.text }}</text>
    </template>
    <template v-if="previewDot">
      <line :x1="previewDot.x" :x2="previewDot.x" :y1="previewDot.y + PREVIEW.reach" :y2="H" stroke="var(--text-primary)" stroke-opacity="0.25" stroke-dasharray="2 3" />
      <circle :cx="previewDot.x" :cy="previewDot.y" :r="PREVIEW.r" fill="var(--color-surface)" stroke="var(--text-primary)" stroke-width="2" data-preview />
    </template>
  </ChartFrame>
</template>
