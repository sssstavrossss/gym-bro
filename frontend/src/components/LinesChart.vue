<script setup lang="ts">
import { computed, ref } from "vue";
import ChartFrame from "./ChartFrame.vue";
import type { SeriesDay } from "./SeriesChart.vue";
import { axisBounds } from "../lib/chartScale";
import { LINE_COLORS, bandPath, nextFocus, spreadLabels } from "../lib/linesChart";
import { evenAxisLabels, valueY } from "../lib/progressChart";

/**
 * Up to three lines on one chart card page (the Training numbers card's Big three and Your lifts), each in its own
 * colour with its last value at its end, and a key under the plot. A line's range is drawn only for the line picked
 * in the key (or the only line), in two shades as on the weight chart, and the others dim; tapping the name again
 * puts them all back. The scale counts every line's range, so picking one never moves the others.
 */
/** `color` keeps a line's colour when a line before it has nothing in the window; by default it follows the order. */
export interface ChartLine { id: string; name: string; days: readonly SeriesDay[]; color?: string }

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
}>();
const emit = defineEmits<{
  "update:pan": [value: number];
  "update:focus": [value: string | null];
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
const scale = computed(() => {
  const values = points.value.flat().flatMap((p) => [p.value, p.low ?? p.value, p.high ?? p.value]);
  return values.length ? axisBounds(values) : null;
});
const y = (value: number) => (scale.value ? valueY(value, scale.value.lo, scale.value.hi, H) : H);

const drawn = computed(() => {
  const ends = points.value.map((list) => list[list.length - 1]);
  const labelY = spreadLabels(ends.map((end) => (end ? y(end.value) : H)), 14, H);
  return shown.value.map((line, index) => {
    const list = points.value[index];
    const end = ends[index];
    const ranged = (lo: "low" | "likelyLow", hi: "high" | "likelyHigh") =>
      bandPath(list.flatMap((p) => (p[lo] != null && p[hi] != null ? [{ x: xAt(p.index), high: y(p[hi]!), low: y(p[lo]!) }] : [])));
    const open = shown.value.length === 1 || props.focus === line.id;
    return {
      id: line.id,
      name: line.name,
      color: line.color ?? LINE_COLORS[index],
      dim: props.focus != null && props.focus !== line.id,
      outer: open ? ranged("low", "high") : "",
      inner: open ? ranged("likelyLow", "likelyHigh") : "",
      path: list.map((p, i) => `${i ? "L" : "M"}${xAt(p.index).toFixed(1)} ${y(p.value).toFixed(1)}`).join(" "),
      end: end ? { x: xAt(end.index), y: y(end.value), labelY: labelY[index], text: props.format(end.value) } : null,
    };
  });
});
const yLabels = computed(() => {
  const s = scale.value;
  return s ? evenAxisLabels(s.lo, s.hi, s.flat).map((mark) => ({ key: String(mark), top: y(mark), text: props.axis(mark) })) : [];
});
const any = computed(() => points.value.some((list) => list.length > 0));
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
        <template v-if="line.end">
          <circle :cx="line.end.x" :cy="line.end.y" r="4.5" :fill="line.color" class="enddot" />
          <!-- Held, the readout says the day's values, so the labels step aside. -->
          <text v-if="!selected && drawn.length > 1" :x="line.end.x - 9" :y="line.end.labelY + 4" text-anchor="end" class="endlabel" data-line-end>{{ line.end.text }}</text>
        </template>
      </g>
    </ChartFrame>
    <div v-if="drawn.length > 1" class="row key" role="group" :aria-label="`${title} lines`">
      <button
        v-for="line in drawn" :key="line.id" type="button" class="row lg"
        :aria-pressed="focus === line.id" :data-line-key="line.id"
        @click="emit('update:focus', nextFocus(focus, line.id))"
      >
        <span class="sw" :style="{ background: line.color }" aria-hidden="true" />
        <span class="t-capn lgname" :class="focus === line.id ? '' : 'c2'">{{ line.name }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.lines { gap: 0; }
.key { gap: var(--space-xs); flex-wrap: nowrap; min-width: 0; }
/* The key's names are the switches: a 44px hit, a light face when picked. */
.lg {
  gap: 5px; align-items: center; min-width: 0; min-height: var(--control-hit); padding: 0 var(--space-xs);
  background: none; border: 0; border-radius: var(--radius-s, 8px); color: inherit; font: inherit;
}
.lg[aria-pressed="true"] { background: var(--color-hover); }
.sw { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.lgname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.enddot { stroke: var(--color-surface); stroke-width: 2; }
.endlabel { font-size: 11px; fill: var(--text-secondary); paint-order: stroke; stroke: var(--color-surface); stroke-width: 3px; stroke-linejoin: round; }
</style>
