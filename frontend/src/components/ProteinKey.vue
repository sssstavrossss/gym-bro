<script setup lang="ts">
/** Which line is which on Strength's chart once protein is on it, and the target its dashes are at. */
defineProps<{ target: number }>();
</script>

<template>
  <div class="key" data-protein-key>
    <i class="sw strength" aria-hidden="true" />Strength<i class="sw protein" aria-hidden="true" />Protein a day<i class="sw target" aria-hidden="true" />target {{ target }} g
  </div>
</template>

<style scoped>
.key { display: flex; align-items: center; gap: 5px; font-size: 10px; line-height: 16px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; }
.sw { flex: none; width: 12px; height: 0; border-radius: 2px; }
.sw:not(:first-child) { margin-left: var(--space-s); }
.strength { border-top: 2.5px solid var(--chart-line); }
.protein { border-top: 1.75px solid var(--color-hit); }
.target { border-top: 1px dashed color-mix(in srgb, var(--color-hit) 60%, transparent); }
</style>
