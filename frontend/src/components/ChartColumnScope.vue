<script setup lang="ts">
import { provide } from "vue";
import { Y_COLUMN_KEY } from "../lib/chartColumn";

/** Around a chart card page's chart: the chart's frame reports the y-label column it fitted (lib/chartColumn.ts). */
const props = defineProps<{ report: (px: number) => void }>();
provide(Y_COLUMN_KEY, (px: number) => props.report(px));
</script>

<template>
  <slot />
</template>
