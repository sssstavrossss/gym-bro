<script setup lang="ts">
import { computed } from "vue";
import PickChip from "./PickChip.vue";
import { dayMonth, todayIso } from "../lib/dates";

const props = withDefaults(defineProps<{ modelValue: string | null; date: string; today?: string; allowNow?: boolean }>(), {
  allowNow: true,
});
const emit = defineEmits<{ "update:modelValue": [string | null] }>();
const otherDay = computed(() => props.date !== (props.today || todayIso()));
const needed = computed(() => otherDay.value && !props.modelValue);
const label = computed(() => {
  const time = props.modelValue ?? (otherDay.value || props.allowNow === false ? "Pick a time" : "Now");
  return otherDay.value ? `${dayMonth(props.date)} · ${time}` : time;
});

function nowHM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}
/** An empty control opens on the time it reads ("Now"), or on now; another day's opens empty. */
const prime = () => (otherDay.value ? "" : props.modelValue ?? nowHM());
</script>

<template>
  <span class="tchip-wrap">
    <PickChip
      type="time" icon="clock" :value="modelValue ?? ''" :label="label" :tone="modelValue ? 'set' : needed ? 'need' : 'plain'" :prime="prime"
      :aria-label="`Time: ${label}. Change time`" @change="emit('update:modelValue', $event || null)"
    />
    <button v-if="modelValue && !otherDay && allowNow" type="button" class="now t-capn c2" @click="emit('update:modelValue', null)">Now</button>
  </span>
</template>

<style scoped>
.tchip-wrap { position: relative; display: inline-flex; align-items: center; gap: var(--space-m); max-width: 100%; min-height: var(--control-hit); }
.now { min-height: var(--control-hit); min-width: var(--control-hit); padding: 0 var(--space-m); }
</style>
