<script setup lang="ts">
import { computed } from "vue";
import { bridgesPath, runsPath } from "../lib/linesChart";
import { gramsY, targetSteps, weekPoints, weekRuns, type LineWeek } from "../lib/proteinLine";

/**
 * Protein under Strength's line (docs/training.md → Training card pages): a point a week on its own grams scale, and
 * each week's target as a dashed stepped line. It lies over the plot of the chart it's beside, below the drawing.
 */
const props = defineProps<{
  weeks: readonly LineWeek[];
  /** Every day on the chart, oldest first, and the window's first day and length in it. */
  history: readonly string[];
  from: number;
  length: number;
  /** Folded gaps, in days from the window's first. */
  folds: readonly { from: number; to: number }[];
}>();

/** The svg's width; it stretches to the plot, so x is a share of the window. */
const W = 1000;
const x = (days: number) => (days / Math.max(1, props.length)) * W;
const yOf = computed(() => gramsY(props.weeks));
const runs = computed(() => weekRuns(weekPoints(props.history, props.from, props.folds, props.weeks), props.folds)
  .map((run) => run.map((point) => ({ key: point.date, grams: point.grams, x: x(point.index + 0.5), y: yOf.value(point.grams) }))));
const line = computed(() => runsPath(runs.value));
const bridge = computed(() => bridgesPath(runs.value));
const target = computed(() => targetSteps(props.history, props.from, props.folds, props.weeks).map((step, i, steps) => {
  const y = yOf.value(step.target).toFixed(1);
  // A step joins the one before it with a riser; a gap starts again.
  return `${steps[i - 1]?.to === step.from ? "V" : `M${x(step.from).toFixed(1)} `}${y}H${x(step.to).toFixed(1)}`;
}).join(""));
const inside = (point: { x: number }) => point.x >= 0 && point.x <= W;
const points = computed(() => runs.value.flat().filter(inside));
/** A square on every week while they're far enough apart; a week alone between gaps always, or it would draw as nothing. */
const MARKS = 12;
const marks = computed(() => (points.value.length <= MARKS ? points.value : runs.value.filter((run) => run.length === 1).flat().filter(inside)));
/** A label where it says most: the lowest week, once there are three to be lowest of. */
const low = computed(() => (points.value.length < 3 ? null : points.value.reduce((held, point) => (point.grams < held.grams ? point : held))));
</script>

<template>
  <div class="protein" aria-hidden="true">
    <svg :viewBox="`0 0 ${W} 140`" preserveAspectRatio="none">
      <path :d="target" class="target" data-protein-target />
      <path :d="line" data-protein-line />
      <path v-if="bridge" :d="bridge" class="bridge" data-protein-bridge />
    </svg>
    <i v-for="point in marks" :key="point.key" class="pt" :style="{ left: `${(point.x / W) * 100}%`, top: `${point.y}px` }" data-protein-mark />
    <span v-if="low" class="lowest" :style="{ left: `${Math.min(92, Math.max(6, (low.x / W) * 100))}%`, top: `${Math.min(126, low.y + 5)}px` }">{{ low.grams }} g</span>
  </div>
</template>

<style scoped>
.protein { position: absolute; left: 0; right: var(--ycol, 34px); top: 0; height: 140px; z-index: -1; pointer-events: none; }
svg { width: 100%; height: 100%; display: block; }
/* Strength has the accent's fill (--chart-line), so protein takes its main colour, thinner and with squares. */
path { fill: none; stroke: var(--color-hit); stroke-width: 1.75; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; }
.bridge { stroke-dasharray: 1 5; stroke-opacity: 0.75; }
.target { stroke-width: 1; stroke-dasharray: 3 3; stroke-linecap: butt; stroke-opacity: 0.6; }
.pt { position: absolute; width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px; border-radius: 1px; background: var(--color-hit); }
.lowest { position: absolute; transform: translateX(-50%); font-size: 10px; line-height: 12px; color: var(--text-secondary); padding: 0 3px; border-radius: var(--radius-xs); background: var(--color-surface); }
</style>
