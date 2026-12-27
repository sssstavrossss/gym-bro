<script setup lang="ts">
// The month recap's numbers beside the month before's, with a small picture of the last months behind them.
import { computed } from "vue";
import type { RecapRow, RecapWords } from "../lib/monthRecap";
import { NUMBERS } from "../lib/trainingNumbers";

defineProps<{ words: RecapWords }>();
const MONTHS = NUMBERS.recap.months;
const W = 54;
const H = 20;
const SLOT = W / MONTHS;
/** Bars start at zero, or hang from it when the number can fall. */
function bars(values: (number | null)[]) {
  const known = values.map((value) => value ?? 0);
  const top = Math.max(0, ...known);
  const low = Math.min(0, ...known);
  const span = top - low || 1;
  const zero = known.some(Boolean) ? (top / span) * (H - 2) + 1 : H - 1;
  return values.map((value, i) => {
    const x = i * SLOT + 1;
    if (value == null) return { x, y: zero - 1, h: 1, none: true };
    const h = Math.max(1.5, (Math.abs(value) / span) * (H - 2));
    return { x, y: value < 0 ? zero : zero - h, h, none: false };
  });
}
/** Weight and food sit far from zero, so they're a line over at least `least`. A month without the number breaks it; one on its own is a dot. */
function line(values: (number | null)[], least: number) {
  const known = values.filter((value) => value != null);
  const low = Math.min(...known);
  const high = Math.max(...known);
  const span = Math.max(least, high - low);
  const floor = low - (span - (high - low)) / 2;
  const points = values.map((value, i) => (value == null ? null : { x: (i + 0.5) * SLOT, y: 3 + (1 - (value - floor) / span) * (H - 6) }));
  const d = points.map((point, i) => (point ? `${points[i - 1] ? "L" : "M"}${point.x} ${point.y.toFixed(1)}${points[i - 1] || points[i + 1] ? "" : "h0.01"}` : "")).join("");
  return { d, end: points.at(-1) ?? null };
}
const picture = computed(() => ({ values, span }: RecapRow) => (span == null ? { bars: bars(values), line: null } : { bars: [], line: line(values, span) }));
</script>

<template>
  <table class="tab" data-recap-table>
    <thead>
      <tr class="t-capn c3"><th class="name"><span class="sr-only">Number</span></th><th class="pic">{{ MONTHS }} months</th><th>{{ words.before }}</th><th>{{ words.short }}</th></tr>
    </thead>
    <tbody>
      <tr v-for="row in words.rows" :key="row.key" :data-recap-row="row.key">
        <th scope="row" class="name"><span class="t-label">{{ row.label }}</span><span class="t-capn c3 tnum">{{ row.note }}</span></th>
        <td class="pic">
          <svg v-for="{ bars: columns, line: trend } in [picture(row)]" :key="row.key" :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" aria-hidden="true">
            <template v-if="trend">
              <path :d="trend.d" fill="none" stroke="var(--chart-line)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              <circle v-if="trend.end" :cx="trend.end.x" :cy="trend.end.y" r="2.5" fill="var(--chart-line)" />
            </template>
            <rect v-for="(bar, i) in columns" :key="i" :x="bar.x" :y="bar.y" :width="SLOT - 2" :height="bar.h" rx="1.5" :class="bar.none ? 'gone' : i === MONTHS - 1 ? 'on' : 'past'" />
          </svg>
        </td>
        <td class="t-label c2 tnum">{{ row.before }}</td>
        <td class="t-bodys tnum">{{ row.now }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.tab { width: 100%; border-collapse: collapse; }
.tab th, .tab td { padding: 0 0 0 var(--space-s); text-align: right; font-weight: inherit; white-space: nowrap; }
.tab tbody tr { height: 38px; border-top: 1px solid var(--color-border); }
.tab .name { text-align: left; padding-left: 0; width: 100%; white-space: normal; }
.tab .name span { display: block; }
.tab .pic { text-align: center; }
/* The widest number fits, so paging through months never moves a column. */
.tab th:nth-child(n + 3), .tab td:nth-child(n + 3) { min-width: 3.5rem; }
.pic svg { display: block; margin-inline: auto; }
.on { fill: var(--color-hit); }
.past { fill: color-mix(in srgb, var(--color-hit) 42%, var(--color-border)); }
.gone { fill: var(--color-border-strong); }
html.dt-xl .pic { display: none; }
</style>
