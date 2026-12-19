<script setup lang="ts">
// The one marker for a muscle left behind (docs/training.md → Muscles left behind), wherever it shows: a small ring in
// the action colour, or the on-action colour on a picked chip. Words go beside it; the ring alone never says it.
defineProps<{ on?: boolean }>();
</script>

<template>
  <i class="ring" :class="{ on }" aria-hidden="true" data-behind-ring />
</template>

<style scoped>
.ring { display: inline-block; width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--color-action); box-sizing: border-box; flex: none; }
.ring.on { border-color: var(--color-on-action); }
</style>
