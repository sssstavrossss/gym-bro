<script setup lang="ts">
import { ref } from "vue";
import Icon from "./Icon.vue";

// A chip with a native date or time control over it: the tap lands on the control and opens the system picker.
// Add food's time (TimeChip) and the workout's times (WorkoutTimes) use it. `prime` is what an empty control
// shows when it opens, or a function asked at the tap (iOS opens an empty one on a blank wheel). Attributes (aria-label, data-*, even class) go to the control.
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{
  type: "time" | "date"; value: string; label: string; icon?: string; tone?: "plain" | "set" | "need" | "quiet"; prime?: string | (() => string); min?: string; max?: string;
}>(), { icon: undefined, tone: "plain", prime: "", min: undefined, max: undefined });
const emit = defineEmits<{ change: [string] }>();
const el = ref<HTMLInputElement | null>(null);

function primeIt() {
  const input = el.value;
  if (!input || input.value) return;
  const value = typeof props.prime === "function" ? props.prime() : props.prime;
  if (value) input.value = value;
}
const isTouch = (type: string) => type === "touch" || type === "pen";
/** How the last press began: "mouse", "touch" or "pen". Empty for a keyboard click. */
let pointer = "";
function arm(event: PointerEvent) {
  pointer = event.pointerType;
  primeIt();
  // On a phone the tap opens the picker when the finger lifts. Focusing on touch-down opened
  // it under the finger, and iOS 26 then took the lift as a tap outside and closed it again.
  if (!isTouch(pointer)) el.value?.focus({ preventScroll: true });
}
function pick() {
  const touched = isTouch(pointer);
  pointer = "";
  primeIt();
  const input = el.value;
  if (!input) return;
  // The tap already opened the picker. Asking again with showPicker, which iOS 26 honours,
  // closes it. If the tap didn't focus the field, focusing it here (still in the tap) opens it.
  if (touched) {
    if (document.activeElement !== input) input.focus({ preventScroll: true });
    return;
  }
  input.focus({ preventScroll: true });
  try { input.showPicker(); } catch { /* focus already opened the control */ }
  if (document.activeElement !== input) input.focus({ preventScroll: true });
}
function change(event: Event) {
  emit("change", (event.target as HTMLInputElement).value);
}
</script>

<template>
  <span class="tchip t-label" :class="tone">
    <Icon v-if="icon" :name="icon" :size="14" :sw="2.2" />
    <slot><span>{{ label }}</span></slot>
    <input
      ref="el" v-bind="$attrs" class="tinput" :type="type" data-no-autofocus :value="value" :min="min" :max="max"
      @pointerdown="arm" @click="pick" @change="change"
    />
  </span>
</template>

<style scoped>
.tchip { position: relative; height: var(--control-s); min-height: var(--control-s); padding: 0 var(--space-m); border-radius: calc(var(--control-s) / 2); display: inline-flex; align-items: center; gap: var(--space-s); background: var(--color-surface-2); color: var(--text-primary); box-shadow: var(--d-control); font-variant-numeric: tabular-nums; }
.tchip.quiet { color: var(--text-secondary); }
.tchip.need { box-shadow: none; outline: 1.5px dashed var(--text-primary); outline-offset: -1.5px; background: transparent; }
.tchip.set { box-shadow: inset 0 0 0 1.5px var(--text-secondary); }
/* opacity stays above 0 so WebKit will focus the control. It is still invisible. Font size stays at 16px so iOS doesn't zoom. */
.tinput { position: absolute; left: 0; right: 0; top: 50%; width: 100%; height: var(--control-hit); transform: translateY(-50%); opacity: 0.02; border: 0; padding: 0; margin: 0; cursor: pointer; font-size: 16px; color: transparent; }
/* Chrome draws its own icon inside the control; at 2% opacity it still showed as a ghost. */
.tinput::-webkit-calendar-picker-indicator { opacity: 0; }
.tchip:focus-within { outline: 2px solid var(--color-action); outline-offset: 2px; }
</style>
