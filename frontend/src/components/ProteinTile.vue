<script setup lang="ts">
import { computed } from "vue";
import type { WeekProtein } from "../api";
import { proteinTile } from "../lib/protein";

/** This week's protein tile: the shown week's average beside a bar a day under the target. A tile like the six over it. */
const props = defineProps<{ start: string; week: WeekProtein | null; current: boolean }>();

/** The bars' height in px, and the day letters' under them. */
const BARS = 30;
const LETTERS = 13;
const text = computed(() => proteinTile(props.start, props.week, props.current, BARS));
</script>

<template>
  <button type="button" class="ptile" :aria-label="text.label" data-protein>
    <span class="col num">
      <span class="t-capn c2">Protein a day</span>
      <span class="value tnum" data-num>{{ text.value }} <small class="t-capn c2">{{ text.sub }}</small></span>
      <span class="t-capn c2 tnum target">{{ text.target }}</span>
    </span>
    <span class="bars" aria-hidden="true" :style="{ height: `${BARS + LETTERS}px` }">
      <span v-if="text.targetPx != null" class="goal" :style="{ bottom: `${text.targetPx + LETTERS}px` }" />
      <span v-for="(day, at) in text.days" :key="at" class="day">
        <i :class="day.state" :style="day.px ? { height: `${day.px}px` } : undefined" />
        <span class="letter">{{ day.letter }}</span>
      </span>
    </span>
  </button>
</template>

<style scoped>
.ptile { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--space-m); }
.num { gap: 0; min-width: 0; }
.value { font-size: 1.15rem; font-weight: 650; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.value small { font-weight: 400; }
/* Its line is kept for a week with no target, so the tile doesn't shrink on the way past one. */
.target { min-height: 1lh; }
.bars { position: relative; display: grid; grid-template-columns: repeat(7, 12px); column-gap: var(--space-s); align-items: end; }
.day { display: flex; flex-direction: column; align-items: center; gap: 1px; }
.day i { width: 12px; display: block; border-radius: 3px; box-sizing: border-box; }
/* A day with food but no protein in it still shows as logged. */
.day i.hit, .day i.short, .day i.today { min-height: 3px; }
.day i.hit { background: var(--chart-line); }
.day i.short { background: color-mix(in srgb, var(--chart-line) 45%, transparent); }
.day i.today { border: 1.5px solid var(--chart-line); }
.day i.none { height: 2px; border-radius: 1px; background: var(--text-tertiary); }
.day i.coming { height: 2px; border-radius: 1px; background: color-mix(in srgb, var(--text-tertiary) 35%, transparent); }
.letter { font-size: 10px; line-height: 12px; color: var(--text-tertiary); }
.goal { position: absolute; left: -4px; right: -4px; border-top: 1px dashed var(--text-tertiary); }
/* The per-kg goes under the grams when the largest text leaves it no room beside them. */
html.dt-xl .value small { display: block; }
</style>
