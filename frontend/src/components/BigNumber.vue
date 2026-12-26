<script setup lang="ts">
import { ref, watch } from "vue";
import type { NumberTrayState } from "../lib/useNumberTray";

/**
 * One number large over the number keys (`NumberKeys`, side "single"), for a screen that is about that number: the
 * weigh-in and the goal weight. Grey until there is one; a tap takes the grey number as it is. With the focus on it, a
 * real keyboard's digits and arrows type onto it.
 */
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  tray: NumberTrayState;
  /** Its name for a screen reader: "Weight in kilograms". */
  label: string;
}>();

function take() {
  const { value, ghost } = props.tray.active;
  if (value == null) props.tray.put(ghost);
}
/** The number for a screen reader as it changes under the keys. */
const said = ref("");
watch(() => `${props.tray.text(props.tray.active)} ${props.tray.active.unit}`, (text) => (said.value = text));
</script>

<template>
  <span class="sr-only" aria-live="polite">{{ said }}</span>
  <button
    type="button" class="big" :class="{ ghost: tray.active.value == null }" :aria-label="`${label}, ${tray.text(tray.active)} ${tray.active.unit}${tray.active.value == null ? ', not set, use it' : ''}`"
    data-big-number v-bind="$attrs" @click="take" @keydown="tray.onKeydown"
  >
    <span class="figure">{{ tray.text(tray.active) }}</span>{{ " " }}<span class="t-head c2">{{ tray.active.unit }}</span>
  </button>
</template>

<style scoped>
/* The box the amount screens and the sheets' own fields put around their number. */
.big {
  display: flex; align-items: baseline; justify-content: center; gap: var(--space-s); width: 100%; min-height: 64px; padding: 10px var(--space-m); border: 0; border-radius: var(--radius-l);
  background: var(--color-surface-2); color: var(--text-primary); box-shadow: var(--d-sunk); white-space: nowrap; -webkit-tap-highlight-color: transparent;
}
.big:focus-visible { outline-offset: -2px; }
.figure { font-size: min(3rem, 64px); line-height: 1.1; font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.ghost .figure { color: var(--text-tertiary); }
</style>
