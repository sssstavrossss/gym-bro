<script setup lang="ts">
import Icon from "./Icon.vue";
import type { StripName, StripSeg } from "../lib/planBands";

// A row of segments under a chart, lined up with the plot's days (the chart less its y labels' column): Home's diet
// ribbon, and the plan strip (docs/training.md → Plans on the charts), a segment per block. 16px, the track's colour,
// 10px words that stay that size at the largest text size, as the chart's dates do; 2px between segments.
defineProps<{ segs: readonly StripSeg[]; names?: readonly StripName[]; tappable?: boolean }>();
const emit = defineEmits<{ tap: [key: string] }>();
const box = (left: number, width: number) => ({ left: `${left}px`, width: `${Math.max(0, width - 2)}px` });
</script>

<template>
  <div class="ribbon" :class="{ tappable }">
    <template v-if="tappable">
      <button
        v-for="seg in segs" :key="seg.key" type="button" class="seg tap" :class="[seg.tone, { on: seg.on }]" :style="box(seg.left, seg.width)"
        :aria-label="seg.name" v-bind="seg.attrs" @click="emit('tap', seg.key)"
      >
        <span class="slab">{{ seg.label }}</span>
        <Icon v-if="seg.icon" :name="seg.icon" :size="12" class="sico" />
      </button>
    </template>
    <template v-else>
      <span v-for="seg in segs" :key="seg.key" class="seg" :class="[seg.tone, { on: seg.on }]" :style="box(seg.left, seg.width)" v-bind="seg.attrs">{{ seg.label }}</span>
    </template>
    <span
      v-for="name in names ?? []" :key="name.key" class="sname" :class="{ on: name.on }" aria-hidden="true"
      :style="{ left: `${name.left}px`, width: `${name.width}px` }"
    >{{ name.text }}</span>
  </div>
</template>

<style scoped>
/* Not tappable: taps go through to what's under it (the pages' previous/next strips at the sides). */
.ribbon { position: relative; height: 16px; margin-right: var(--ycol, 34px); pointer-events: none; }
/* Over the pages' 24px previous/next strips, which would otherwise take its ends (as the window strip is). */
.ribbon.tappable { z-index: 3; pointer-events: auto; }
.seg {
  position: absolute; top: 0; display: flex; align-items: center; gap: 2px; height: 16px; padding: 0 2px 0 4px; border: 0; border-radius: 3px;
  background: var(--color-track); color: var(--text-secondary); font: inherit; font-size: 10px; line-height: 16px; text-align: left; white-space: nowrap; overflow: hidden;
}
.seg.cut { background: color-mix(in srgb, var(--color-hit) 18%, var(--color-track)); }
.seg.bulk { background: color-mix(in srgb, var(--color-action) 22%, var(--color-track)); }
/* A block is a button: its 16px face in a 44px hit that reaches up over the chart's dates row, since the window strip
   under it takes the room below. */
.seg.tap { overflow: visible; cursor: pointer; }
.seg.tap::after { content: ""; position: absolute; left: 0; right: 0; top: -28px; bottom: 0; }
.seg > .slab { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; }
.seg > .sico { flex: none; color: var(--text-tertiary); }
.seg.on { background: color-mix(in srgb, var(--color-action) 28%, var(--color-track)); color: var(--text-primary); }
.seg.on > .sico { color: var(--text-primary); }
.sname { position: absolute; top: 0; height: 16px; padding-left: 4px; font-size: 10px; line-height: 16px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; pointer-events: none; }
.sname.on { color: var(--text-primary); }
</style>
