<script setup lang="ts">
// The square that leads a food, recipe, saved group or logged row. On: filled in the accent with the tick.
import { computed } from "vue";
import Icon from "./Icon.vue";
import { foodIconKey, foodIconName } from "../lib/foodIcons";

const props = defineProps<{
  /** The server's kind for a food, recipe or entry; missing or unknown draws Other. */
  food?: string | null;
  /** An icon that is no food kind: Saved groups' layers. */
  name?: string;
  on?: boolean;
  /** The picker's choice: filled in the accent, keeping its icon. */
  chosen?: boolean;
}>();
const drawn = computed(() => (props.on
  ? { icon: "check", key: "check" }
  : props.name
    ? { icon: props.name, key: props.name }
    : { icon: foodIconName(props.food), key: foodIconKey(props.food) }));
</script>

<template>
  <span class="ftile" :class="{ on: on || chosen }" :data-icon="drawn.key" aria-hidden="true">
    <Icon :name="drawn.icon" :size="on ? 16 : 18" :sw="on ? 3 : 2.2" />
  </span>
</template>

<style scoped>
.ftile {
  width: var(--control-s); height: var(--control-s); flex: none; display: flex; align-items: center; justify-content: center;
  border-radius: var(--radius-m); background: var(--color-surface-2); color: var(--text-secondary); box-shadow: var(--d-edge);
  transition: background .18s ease, color .18s ease;
}
.ftile.on { background: var(--color-action); color: var(--color-on-action); box-shadow: none; }
</style>
