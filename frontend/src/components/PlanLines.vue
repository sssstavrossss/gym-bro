<script setup lang="ts">
import { computed } from "vue";
import type { PlanWeekLine } from "../api";
import { planLines } from "../lib/planLines";
import Icon from "./Icon.vue";

// Your plans this week (docs/training.md → Your plans this week): a line per plan, the name, a dot a planned day and
// what got done against what it planned. Rows are kept for `room` lines, so a week with fewer (or lines still loading)
// moves nothing below.
const props = defineProps<{ lines: readonly PlanWeekLine[] | null; today: string; room: number }>();

const views = computed(() => planLines(props.lines ?? [], props.today));
const spare = computed(() => Math.max(0, props.room - views.value.length));
</script>

<template>
  <ul v-if="views.length || spare" class="list plines" aria-label="Your plans this week" data-plan-lines>
    <li v-for="line in views" :key="line.id" class="pline" :data-plan-line="line.name">
      <span class="sr-only">{{ line.label }}</span>
      <span class="pname t-capn" aria-hidden="true">{{ line.name }}</span>
      <span class="pips" aria-hidden="true">
        <i v-for="(pip, at) in line.pips" :key="at" class="pip" :class="pip" :data-pip="pip" />
      </span>
      <span class="pamt t-capn tnum" :class="line.finished ? 'c1' : 'c2'" aria-hidden="true" data-plan-amount>
        <Icon v-if="line.finished" name="check" :size="12" :sw="2.6" class="pchk" data-plan-done />{{ line.amount }}
      </span>
    </li>
    <!-- Kept room: as tall as a line, at every text size. -->
    <li v-for="at in spare" :key="`spare${at}`" class="pline spare" aria-hidden="true">
      <span class="pname t-capn">&nbsp;</span>
      <span class="pamt t-capn">&nbsp;</span>
    </li>
  </ul>
</template>

<style scoped>
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pline {
  display: grid; grid-template-columns: minmax(0, 1fr) auto 8.25rem; align-items: center; column-gap: var(--space-s);
  min-height: 24px; padding-block: 2px;
}
.pname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-primary); }
.pips { display: flex; gap: 4px; align-items: center; }
.pip { width: 8px; height: 8px; border-radius: 50%; display: block; box-sizing: border-box; }
.pip.done { background: var(--color-action); }
.pip.passed { border: 1.5px solid var(--text-tertiary); }
.pip.today { border: 2px solid var(--color-action); }
.pip.coming { background: color-mix(in srgb, var(--text-tertiary) 40%, transparent); }
/* A workout past the plan's days, or linked as extra: counted, not planned. */
.pip.extra { width: 6px; height: 6px; background: color-mix(in srgb, var(--color-action) 55%, transparent); margin-left: 2px; }
.pamt { display: inline-flex; justify-content: flex-end; align-items: center; gap: 3px; white-space: nowrap; }
.pchk { color: var(--color-action); flex: none; }
.spare .pamt { grid-column: 3; }
/* The largest text size: the name on its own row, the amount and the dots under it. */
html.dt-xl .pline { grid-template-columns: minmax(0, 1fr) auto; row-gap: 0; padding-block: var(--space-2xs); }
html.dt-xl .pname { grid-column: 1 / -1; }
html.dt-xl .pamt { justify-content: flex-start; grid-column: 1; grid-row: 2; }
html.dt-xl .pips { grid-column: 2; grid-row: 2; }
</style>
