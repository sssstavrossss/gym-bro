<script setup lang="ts">
import type { Tint } from "../lib/planBands";
import { PLOT_H } from "../lib/useChartHold";

// A chart with its plans behind the line (docs/training.md → Plans on the charts): a plan's blocks 1, 3, 5… as faint
// columns, lined up with their segments in the strip under the chart, and the held day's block in the accent. Nothing
// is written on the chart; the names are in the strip.
defineProps<{ tints: readonly Tint[] }>();
const at = (tint: Tint) => ({
  left: `calc((100% - var(--ycol, 34px)) * ${tint.left})`,
  width: `max(0px, calc((100% - var(--ycol, 34px)) * ${tint.width} - 2px))`,
  height: `${PLOT_H}px`,
});
</script>

<template>
  <div class="tinted">
    <span v-for="tint in tints" :key="tint.key" class="tint" :class="{ held: tint.held }" :style="at(tint)" aria-hidden="true" :data-plan-tint="tint.held ? 'held' : 'faint'" />
    <slot />
  </div>
</template>

<style scoped>
/* Its own layer, so the columns sit under the drawing and over nothing else. */
.tinted { position: relative; isolation: isolate; min-width: 0; }
.tint { position: absolute; top: 0; z-index: -1; border-radius: 3px; pointer-events: none; background: color-mix(in srgb, var(--text-primary) 4%, transparent); }
.tint.held { background: color-mix(in srgb, var(--color-action) 12%, transparent); }
</style>
