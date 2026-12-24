<script setup lang="ts">
// The line under a lift's chart when it isn't moving up (docs/training.md → Stuck lifts). Nothing otherwise.
import Icon from "./Icon.vue";
import StallIcon from "./StallIcon.vue";
import { detailText, readText, type Read } from "../lib/plateau";

defineProps<{ read: Read | undefined }>();
</script>

<template>
  <div v-if="read && readText(read)" class="row well fline" data-flat-line :data-kind="read.kind">
    <StallIcon :kind="read.kind" :size="18" :sw="2.2" class="c2 ic" />
    <span class="col grow g2">
      <span class="t-label">{{ readText(read) }}</span>
      <span class="t-capn c2">{{ detailText(read) }}</span>
    </span>
    <Icon v-if="read.kind === 'holding'" name="check" :size="16" class="ok" />
  </div>
</template>

<style scoped>
.g2 { gap: var(--space-2xs); min-width: 0; }
/* As tall as a row with a button in it. */
.fline { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); min-height: calc(var(--control-hit) + 2 * var(--space-s)); }
.ic { flex: none; }
.ok { flex: none; color: var(--color-hit); }
</style>
