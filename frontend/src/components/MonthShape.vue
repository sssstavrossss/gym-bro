<script setup lang="ts">
// The month recap's picture: the weight trend over a strip of the month's days, workouts and food (README → Month recap).
import { computed } from "vue";
import Icon from "./Icon.vue";
import type { RecapResponse } from "../api";
import { monthName } from "../lib/dates";
import { foodCell, shapeLabel, weightPoints, type RecapRow } from "../lib/monthRecap";
import { NUMBERS } from "../lib/trainingNumbers";
import { weightUnit, wt } from "../state/units";

/** `rows` are the table's: what has no row there, logged in neither month, isn't drawn here. */
const props = defineProps<{ answer: RecapResponse; rows: RecapRow[] }>();
const has = computed(() => new Set(props.rows.map((row) => row.key)));
const days = computed(() => props.answer.days);
const points = computed(() => weightPoints(props.answer));
/** Never tighter than 1 kg, so a steady month draws flat and not as a mountain. */
const LEAST_KG = 1;
const scale = computed(() => {
  const values = points.value.map((point) => point.kg);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const room = Math.max(0, LEAST_KG - (high - low)) / 2;
  return { low: low - room, high: high + room };
});
const x = (day: number) => ((day - 0.5) / days.value.length) * 100;
const y = (value: number) => 4 + (1 - (value - scale.value.low) / (scale.value.high - scale.value.low)) * 40;
/** The line stops at the last day the weight is known. Days between weigh-ins over a week apart are dashed, as on Progress. */
function path(measured: boolean): string {
  return points.value.slice(1).flatMap((point, i) => {
    const from = points.value[i];
    return (point.measured && from.measured) === measured && point.day === from.day + 1 ? [`M${x(from.day).toFixed(2)} ${y(from.kg).toFixed(2)}L${x(point.day).toFixed(2)} ${y(point.kg).toFixed(2)}`] : [];
  }).join("");
}
const ends = computed(() => {
  const [first, last] = [points.value[0], points.value.at(-1)];
  if (!first || !last) return [];
  // The start has its own number when it was weighed and the two have room beside each other.
  return [...(first.measured && last.day - first.day > 6 ? [{ ...first, side: "start" }] : []), { ...last, side: "stop" }];
});
const ticks = [1, 8, 15, 22, 29];
const near = Math.round(NUMBERS.recap.near * 100);
</script>

<template>
  <div class="col g8">
    <figure class="shape" role="img" :aria-label="shapeLabel(answer, weightUnit())" data-month-shape>
      <template v-if="has.has('weight')">
        <Icon name="scale" :size="14" class="c2 lead" />
        <div class="plot" data-shape-weight>
          <p v-if="!points.length" class="t-label c3 m0 empty">Not weighed in {{ monthName(answer.month).split(" ")[0] }}</p>
          <template v-else>
            <svg viewBox="0 0 100 48" preserveAspectRatio="none" class="fig" aria-hidden="true">
              <path :d="path(true)" class="ln" /><path :d="path(false)" class="ln dash" />
            </svg>
            <span
              v-for="end in ends" :key="end.side" class="t-capn tnum end" :class="[end.side, { below: y(end.kg) < 22 }]"
              :style="{ left: `${Math.max(0, x(end.day))}%`, top: `${(y(end.kg) / 48) * 100}%` }"
            >{{ wt(end.kg) }}</span>
          </template>
        </div>
      </template>
      <template v-if="has.has('workouts')">
        <Icon name="dumbbell" :size="14" class="c2 lead" />
        <div class="cells" data-shape-workouts><span v-for="day in days" :key="day.date" class="cell" :class="day.workouts ? 'near' : 'none'" /></div>
      </template>
      <template v-if="has.has('kcal')">
        <Icon name="food" :size="14" class="c2 lead" />
        <div class="cells" data-shape-food><span v-for="day in days" :key="day.date" class="cell" :class="foodCell(day)" /></div>
      </template>
      <span />
      <div class="ticks t-capn c3 tnum"><span v-for="day in ticks.filter((tick) => tick <= days.length)" :key="day" :style="{ left: `${x(day)}%` }">{{ day }}</span></div>
    </figure>
    <p v-if="has.has('kcal')" class="t-capn c3 m0 key">
      <span><i class="cell near" />within {{ near }}% of target</span><span><i class="cell off" />further off</span><span><i class="cell none" />not logged</span>
    </p>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
.g8 { gap: var(--space-s); }
.shape { margin: 0; display: grid; grid-template-columns: 16px minmax(0, 1fr); column-gap: var(--space-s); row-gap: var(--space-xs); align-items: center; }
.lead { justify-self: center; }
.plot { position: relative; height: 72px; }
.fig { width: 100%; height: 100%; display: block; overflow: visible; }
.end { position: absolute; transform: translateY(calc(-100% - 4px)); }
.end.below { transform: translateY(6px); }
.end.stop { transform: translate(-100%, calc(-100% - 4px)); }
.end.stop.below { transform: translate(-100%, 6px); }
.empty { position: absolute; inset: 0; display: grid; place-items: center; }
.ln { fill: none; stroke: var(--chart-line); stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linecap: round; stroke-linejoin: round; }
.dash { stroke-dasharray: 1 5; opacity: 0.7; }
.cells { display: flex; gap: 2px; }
.cell { flex: 1 1 0; height: 12px; border-radius: 3px; }
.near { background: var(--color-hit); }
.off { background: color-mix(in srgb, var(--color-hit) 42%, var(--color-border)); }
.none { background: var(--color-surface-2); }
.ticks { position: relative; height: 1.3em; }
.ticks span { position: absolute; transform: translateX(-50%); }
.key { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-m); padding-left: 24px; }
.key span { display: inline-flex; align-items: center; gap: var(--space-xs); }
.key .cell { flex: none; width: 10px; height: 10px; }
</style>
