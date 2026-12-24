<script setup lang="ts">
// A line that climbs and then stays, or falls: what a lift is doing (docs/training.md → Stuck lifts). Drawn like the
// app's icons.
import type { Kind } from "../lib/plateau";

withDefaults(defineProps<{ kind: Kind; size?: number; sw?: number }>(), { size: 18, sw: 2 });
const PATHS: Partial<Record<Kind, string>> = { flat: "M3 18 10 8h11", slip: "M3 7h7l10 10M20 11v6h-6", holding: "M20 6 9 17l-5-5", back: "M3 6l6 11 4-5 8-4" };
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="sw" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="PATHS[kind]" />
  </svg>
</template>
