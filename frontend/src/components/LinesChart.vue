<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import type { SeriesDay } from "./SeriesChart.vue";
import { axisBounds } from "../lib/chartScale";
import { LINE_COLORS, bandPaths, bridgesPath, edgeValues, foldRuns, joinedRuns, runsPath, spreadLabels, withEdges, type Edges } from "../lib/linesChart";
import { evenAxisLabels, valueY } from "../lib/progressChart";

/**
 * Up to three lines on one chart card page (the Training numbers card's Big three and Your lifts), each in its own
 * colour with its last value at its end. A line breaks where two values are more than four weeks apart
 * (`LINE_GAP_DAYS`), and a value with none near it is a dot. The key is the card's stats, each with its line's colour; tapping one picks
 * its line (`focus`). A line's range is drawn only for the picked line (or the only line), in two shades as on the
 * weight chart, and the others dim. The scale counts every line's range, so picking one never moves the others.
 *
 * On a card that folds gaps (`folds`), a line runs on to the plot's edges through its nearest values outside the
 * window (`edges`), and crosses a fold or a long break as a dashed bridge instead of breaking.
 */
/** `color` keeps a line's colour when a line before it has nothing in the window; by default it follows the order. */
export interface ChartLine { id: string; name: string; days: readonly SeriesDay[]; color?: string; edges?: Edges }

const props = defineProps<{
  /** At most three; their order sets their colours. Every line has the same days, oldest first. */
  lines: readonly ChartLine[];
  range: string;
  title: string;
  selected: string;
  pan: number;
  /** The line picked in the key, or null. */
  focus: string | null;
  /** An end label's text. */
  format: (value: number) => string;
  /** A y label's text. */
  axis: (value: number) => string;
  /** Said when no line has a value in the window. */
  empty: string;
  /** Folded gaps by day from the window's first day, those outside it too (README → Gaps fold on Home's charts). */
  folds?: readonly { from: number; to: number }[];
}>();
const emit = defineEmits<{
  "update:pan": [value: number];
  span: [value: { from: string; to: string } | null];
}>();

const H = 140;
const W = ref(0);
const shown = computed(() => props.lines.slice(0, LINE_COLORS.length));
const dates = computed(() => shown.value[0]?.days.map((day) => day.date) ?? []);
const slot = computed(() => (dates.value.length ? W.value / dates.value.length : 0));
const xAt = (index: number) => (index + 0.5) * slot.value;

const points = computed(() => shown.value.map((line) =>
  line.days.flatMap((day, index) => (day.value == null ? [] : [{ ...day, index, value: day.value }]))));
/** With folds, each line with its values just outside the window, so it enters and leaves at the plot's edges. */
const through = computed(() => shown.value.map((line, index) => (props.folds ? withEdges(points.value[index], line.edges) : points.value[index])));
const scale = computed(() => {
  const values = [
    ...points.value.flat().flatMap((p) => [p.value, p.low ?? p.value, p.high ?? p.value]),
    ...(props.folds ? through.value.flatMap((list) => edgeValues(list, dates.value.length)) : []),
  ];
  return values.length ? axisBounds(values) : null;
});
const y = (value: number) => (scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H);

/** The picked line while it has something in the window; with only one line in the window, that one. */
const picked = computed(() => {
  const here = shown.value.filter((_, index) => points.value[index].length > 0).map((line) => line.id);
  return here.length === 1 ? here[0] : here.includes(props.focus ?? "") ? props.focus : null;
});

const drawn = computed(() => {
  const ends = points.value.map((list) => list[list.length - 1]);
  const labelY = spreadLabels(ends.map((end) => (end ? y(end.value) : H)), 14, H);
  return shown.value.map((line, index) => {
    const list = points.value[index];
    const end = ends[index];
    const runs = props.folds ? foldRuns(through.value[index], props.folds) : joinedRuns(list);
    const ranged = (lo: "low" | "likelyLow", hi: "high" | "likelyHigh") =>
      bandPaths(runs.map((run) => run.flatMap((p) => (p[lo] != null && p[hi] != null ? [{ x: xAt(p.index), high: y(p[hi]!), low: y(p[lo]!) }] : []))));
    const xy = runs.map((run) => run.map((p) => ({ x: xAt(p.index), y: y(p.value) })));
    const open = picked.value === line.id;
    return {
      id: line.id,
      name: line.name,
      color: line.color ?? LINE_COLORS[index],
      dim: picked.value != null && picked.value !== line.id,
      outer: open ? ranged("low", "high") : "",
      inner: open ? ranged("likelyLow", "likelyHigh") : "",
      path: runsPath(xy),
      bridge: props.folds ? bridgesPath(xy) : "",
      // A run of one has no line to draw; the end has its own dot. With folds, every run is bridged to the next.
      lone: props.folds ? [] : runs.flatMap((run) => (run.length === 1 && run[0] !== end ? [{ key: run[0].date, x: xAt(run[0].index), y: y(run[0].value) }] : [])),
      end: end ? { x: xAt(end.index), y: y(end.value), labelY: labelY[index], text: props.format(end.value) } : null,
    };
  });
});
const yLabels = computed(() => {
  const s = scale.value;
  return s ? evenAxisLabels(s.lo, s.hi, s.flat).map((mark) => ({ key: String(mark), top: y(mark), text: props.axis(mark) })) : [];
});
/** Something to draw: a value in the window, or (with folds) a line passing through it. */
const any = computed(() => points.value.some((list) => list.length > 0) || (!!props.folds && shown.value.some((line) => line.edges?.before && line.edges?.after)));
</script>

<template>
  <div class="col lines" data-lines-chart>
    <ChartFrame
      :dates="dates" :range="range" :title="title" :y-labels="yLabels" :empty="any ? '' : empty" :selected="selected" :pan="pan"
      @update:pan="emit('update:pan', $event)" @span="emit('span', $event)" @width="W = $event"
    >
      <template v-for="line in drawn" :key="`band-${line.id}`">
        <path v-if="line.outer" :d="line.outer" fill="var(--text-primary)" fill-opacity="0.06" data-lines-band-outer />
        <path v-if="line.inner" :d="line.inner" :fill="line.color" fill-opacity="0.2" :data-lines-band="line.id" />
      </template>
      <g v-for="line in drawn" :key="line.id" :opacity="line.dim ? 0.3 : 1" :data-line="line.id">
        <path :d="line.path" fill="none" :stroke="line.color" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <path v-if="line.bridge" :d="line.bridge" fill="none" :stroke="line.color" stroke-opacity="0.75" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 5" data-line-bridge />
        <circle v-for="dot in line.lone" :key="dot.key" :cx="dot.x" :cy="dot.y" r="2.5" :fill="line.color" data-line-lone />
        <template v-if="line.end">
          <circle :cx="line.end.x" :cy="line.end.y" r="4.5" :fill="line.color" class="enddot" />
          <!-- Held, the readout says the day's values, so the labels step aside. -->
          <text v-if="!selected && drawn.length > 1" :x="line.end.x - 9" :y="line.end.labelY + 4" text-anchor="end" class="endlabel" data-line-end>{{ line.end.text }}</text>
        </template>
      </g>
    </ChartFrame>
  </div>
</template>

<style scoped>
.lines { gap: 0; }
.enddot { stroke: var(--color-surface); stroke-width: 2; }
.endlabel { font-size: 11px; fill: var(--text-secondary); paint-order: stroke; stroke: var(--color-surface); stroke-width: 3px; stroke-linejoin: round; }
</style>
