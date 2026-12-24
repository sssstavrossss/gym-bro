<script setup lang="ts">
// The line under a lift's chart when it isn't moving up (docs/training.md → Stuck lifts). Nothing otherwise.
import StallIcon from "./StallIcon.vue";
import { detailText, readText, type Read } from "../lib/plateau";

defineProps<{ read: Read | undefined; /** There was a new best since then. */ best?: boolean }>();
</script>

<template>
  <div v-if="read && readText(read)" class="row well fline" data-flat-line :data-kind="read.kind">
    <StallIcon :kind="read.kind" :size="18" :sw="2.2" class="c2 ic" />
    <span class="col grow g2">
      <span class="t-label">{{ readText(read) }}</span>
      <span class="t-capn c2">{{ detailText(read, best) }}</span>
    </span>
  </div>
</template>

<style scoped>
.g2 { gap: var(--space-2xs); min-width: 0; }
/* As tall as a row with a button in it. */
.fline { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); min-height: calc(var(--control-hit) + 2 * var(--space-s)); }
.ic { flex: none; }
</style>
