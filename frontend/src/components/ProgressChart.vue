<script setup lang="ts">
import { computed, ref, useId } from "vue";
import ChartFrame from "./ChartFrame.vue";
import WeightTrendPlot from "./WeightTrendPlot.vue";
import type { ProgressDay } from "../api";
import { int } from "../lib/format";
import { weightUnit } from "../state/units";
import { valueY, type IntakeDay } from "../lib/progressChart";
import type { TrendEdges } from "../lib/weightTrend";
import { burnScale, burnShapes, lastBurn, measuredDays, type BurnSample } from "../lib/burnChart";
import { barWidth, goalKind, intakeScale, LINE_WORDS, targetSteps, type ProgressPage } from "../lib/progressCard";

/**
 * One page of the Home Progress card: the weight trend (WeightTrendPlot), the burn, or a nutrient's bars, drawn in
 * ChartFrame (its width, axes and sideways scroll for All).
 */
const props = defineProps<{
  page: ProgressPage;
  title: string;
  range: string;
  days: ProgressDay[];
  intake: IntakeDay[];
  weighIns: { date: string; kg: number }[];
  selected: string;
  unit: string;
  /** Pixels from the right end, shared by every page so a swipe keeps the same stretch of time. */
  pan: number;
  /** Weight page, on a card that folds gaps. */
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

// Burn: the daily burn over the BMR, the gap between them shaded, the spread a faint band around the burn.
const burnSamples = computed<BurnSample[]>(() => props.days.map((day) => ({
  burn: day.burnKcal ?? null,
  bmr: day.bmrKcal ?? null,
  sd: day.burnSdKcal ?? null,
  measured: day.burnMeasured ?? false,
})));
const bScale = computed(() => (props.page === "burn" ? burnScale(burnSamples.value) : null));
function by(value: number) {
  const scale = bScale.value;
  return scale ? valueY(value, scale.lo, scale.hi, H) : H;
}
const burnTop = computed(() => by(bScale.value?.hi ?? 0));
const burnBottom = computed(() => by(bScale.value?.lo ?? 0));
const burn = computed(() => {
  const scale = bScale.value;
  if (!scale) return null;
  const shapes = burnShapes(burnSamples.value, slot.value, by, by(scale.lo));
  const marks = measuredDays(burnSamples.value).map((index) => ({ x: xAt(index), y: by(burnSamples.value[index].burn!) }));
  const last = lastBurn(burnSamples.value);
  if (!last) return { shapes, marks, end: null };
  // The end dots sit just inside the last day, their numbers to the left: the burn's above, the BMR's below.
  const x = (last.index + 1) * slot.value - 4.5;
  const pill = (text: string, cy: number, above: boolean) => {
    const width = Math.round(text.length * 6.2 + 14);
    const top = above ? Math.max(0, cy - 27) : Math.min(H - 18, cy + 9);
    return { text, x: x - 6 - width, y: top, width };
  };
  const burnY = by(last.burn);
  const bmrY = by(last.bmr);
  return {
    shapes,
    marks,
    end: { x, burnY, bmrY, burnPill: pill(int(last.burn), burnY, true), bmrPill: pill(`BMR ${int(last.bmr)}`, bmrY, false) },
  };
});

// Intake
const kind = computed(() => (props.page === "burn" ? "target" : goalKind(props.page)));
const scale = computed(() => {
  const values = props.intake.flatMap((day) => (day.logged && day.value != null ? [day.value] : []));
  const targets = props.intake.flatMap((day) => (day.target != null ? [day.target] : []));
  return intakeScale(Math.max(0, ...values, ...targets));
});
function iy(value: number) {
  return valueY(value, 0, scale.value.top, H);
}
const bw = computed(() => barWidth(W.value, n.value));
/**
 * Targets and minimums draw a missed day lighter. A limit keeps the bar solid up to the line
 * and hatches the part above it in the over colours, like the Fats card.
 */
interface Bar {
  key: string;
  x: number;
  y: number;
  h: number;
  /** Missed a target or minimum: drawn lighter. */
  off: boolean;
  /** The hatched part above a limit. */
  over: { y: number; h: number } | null;
}
const bars = computed(() => props.intake.flatMap((day, index): Bar[] => {
  if (!day.logged || day.value == null || day.value <= 0) return [];
  const x = xAt(index) - bw.value / 2;
  const base = iy(0);
  const y = iy(day.value);
  if (kind.value === "limit") {
    if (day.target == null || day.value <= day.target) return [{ key: day.date, x, y, h: Math.max(1, base - y), off: false, over: null }];
    const line = iy(day.target);
    return [{ key: day.date, x, y: line, h: Math.max(1, base - line), off: false, over: { y, h: Math.max(1, line - y) } }];
  }
  const off = day.target != null && (kind.value === "minimum" ? day.value < day.target : day.value > day.target * 1.1);
  return [{ key: day.date, x, y, h: Math.max(1, base - y), off, over: null }];
}));
const steps = computed(() => targetSteps(props.intake).map((step) => ({
  x1: step.from * slot.value,
  x2: (step.to + 1) * slot.value,
  y: iy(step.value),
  value: step.value,
})));
const stepLabel = computed(() => {
  const last = steps.value[steps.value.length - 1];
  if (!last) return null;
  const text = `${LINE_WORDS[kind.value]} ${int(last.value)}${props.unit ? ` ${props.unit}` : ""}`;
  const width = text.length * 5.6 + 8;
  return { text, x: Math.max(width, last.x2 - 2), y: last.y - 5, width };
});

// Axes
const yLabels = computed(() => {
  if (props.page === "burn") return (bScale.value?.ticks ?? []).map((mark) => ({ key: `b${mark}`, top: by(mark), text: int(mark) }));
  return scale.value.ticks.map((mark) => ({ key: `i${mark}`, top: iy(mark), text: int(mark) }));
});
const empty = computed(() => {
  if (props.page === "burn") return bScale.value ? "" : "No burn estimate in this range.";
  return bars.value.length || steps.value.length ? "" : "Nothing logged in this range.";
});
</script>

<template>
  <WeightTrendPlot
    v-if="page === 'weight'" :title="title" :range="range" :days="days" :weigh-ins="weighIns" :weight-unit="weightUnit()"
    :selected="selected" :pan="pan" :trend-edges="trendEdges" @update:pan="emit('update:pan', $event)" @span="emit('span', $event)"
  />
  <ChartFrame
    v-else
    :dates="dates" :range="range" :title="title" :y-labels="yLabels" :empty="empty" :selected="selected" :pan="pan"
    @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
  >
      <defs v-if="page === 'burn'">
        <!-- The spread is clipped to the gridlines, so a formula burn's ±350 doesn't spill past the axis. -->
        <clipPath :id="`bplot-${uid}`"><rect x="0" :y="burnTop - 2" :width="W" :height="burnBottom - burnTop + 4" /></clipPath>
        <linearGradient :id="`bfade-${uid}`" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--chart-line)" stop-opacity="0.38" />
          <stop offset="1" stop-color="var(--chart-line)" stop-opacity="0.02" />
        </linearGradient>
        <linearGradient :id="`bbase-${uid}`" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--text-primary)" stop-opacity="0.08" />
          <stop offset="1" stop-color="var(--text-primary)" stop-opacity="0" />
        </linearGradient>
        <!-- In user space: a flat line's box has no height, so a box-relative filter would draw nothing. -->
        <filter :id="`bglow-${uid}`" filterUnits="userSpaceOnUse" x="0" y="-10" :width="W" :height="H + 20">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <defs v-else-if="kind === 'limit'">
        <pattern :id="`over-${uid}`" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="var(--over-gap)" />
          <rect width="3" height="6" fill="var(--over-mark)" />
        </pattern>
      </defs>
      <template v-if="page === 'burn'">
        <g v-if="burn" :clip-path="`url(#bplot-${uid})`">
          <path :d="burn.shapes.activity" :fill="`url(#bfade-${uid})`" data-burn-activity />
          <path :d="burn.shapes.spread" fill="var(--chart-line)" fill-opacity="0.08" data-burn-spread />
          <path :d="burn.shapes.base" :fill="`url(#bbase-${uid})`" />
          <path :d="burn.shapes.bmr" fill="none" stroke="var(--text-primary)" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="1 4" data-bmr-line />
          <path :d="burn.shapes.burn" fill="none" stroke="var(--chart-line)" stroke-opacity="0.35" stroke-width="7" stroke-linecap="round" :filter="`url(#bglow-${uid})`" />
          <path :d="burn.shapes.burn" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" data-burn-line />
        </g>
        <template v-if="burn">
          <circle v-for="mark in burn.marks" :key="mark.x" :cx="mark.x" :cy="mark.y" r="2.6" fill="var(--chart-line)" data-burn-measured />
        </template>
        <template v-if="burn?.end">
          <circle :cx="burn.end.x" :cy="burn.end.bmrY" r="3.2" fill="var(--color-surface)" stroke="var(--text-primary)" stroke-opacity="0.6" stroke-width="1.8" />
          <circle :cx="burn.end.x" :cy="burn.end.burnY" r="4" fill="var(--color-surface)" stroke="var(--chart-line)" stroke-width="2.2" />
          <rect :x="burn.end.burnPill.x" :y="burn.end.burnPill.y" :width="burn.end.burnPill.width" height="18" rx="9" fill="var(--color-surface-2)" />
          <text :x="burn.end.burnPill.x + burn.end.burnPill.width / 2" :y="burn.end.burnPill.y + 12.5" text-anchor="middle" class="pill" data-burn-label>{{ burn.end.burnPill.text }}</text>
          <rect :x="burn.end.bmrPill.x" :y="burn.end.bmrPill.y" :width="burn.end.bmrPill.width" height="18" rx="9" fill="var(--color-surface-2)" />
          <text :x="burn.end.bmrPill.x + burn.end.bmrPill.width / 2" :y="burn.end.bmrPill.y + 12.5" text-anchor="middle" class="pill" fill-opacity="0.75" data-bmr-label>{{ burn.end.bmrPill.text }}</text>
        </template>
      </template>
      <template v-else>
        <template v-for="bar in bars" :key="bar.key">
          <rect :x="bar.x" :y="bar.y" :width="bw" :height="bar.h" :rx="Math.min(2, bw / 2)" fill="var(--chart-line)" :fill-opacity="bar.off ? 0.45 : 0.95" data-bar />
          <rect v-if="bar.over" :x="bar.x" :y="bar.over.y" :width="bw" :height="bar.over.h" :rx="Math.min(2, bw / 2)" :fill="`url(#over-${uid})`" data-over />
        </template>
        <line v-for="step in steps" :key="`${step.x1}-${step.value}`" :x1="step.x1" :x2="step.x2" :y1="step.y" :y2="step.y" stroke="var(--text-primary)" stroke-opacity="0.55" stroke-width="1.4" stroke-dasharray="4 3" />
        <template v-if="stepLabel">
          <rect :x="stepLabel.x - stepLabel.width" :y="stepLabel.y - 10" :width="stepLabel.width" height="13" rx="4" fill="var(--color-surface)" fill-opacity="0.85" />
          <text :x="stepLabel.x - 4" :y="stepLabel.y" text-anchor="end" class="tag" data-target-label>{{ stepLabel.text }}</text>
        </template>
      </template>
  </ChartFrame>
</template>
