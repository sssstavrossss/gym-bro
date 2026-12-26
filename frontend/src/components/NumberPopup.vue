<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import Icon from "./Icon.vue";
import NumberTray from "./NumberTray.vue";
import { useBack } from "../back";
import { useDialogFocus } from "../lib/focusTrap";
import { keyNumber } from "../lib/numberKeys";
import { useNumberTray, type NumberTrayState } from "../lib/useNumberTray";
import { vp } from "../lib/viewport";
import { closeDial, ui } from "../ui";

/**
 * The number keys over whatever is on screen (README, *Picking a number*), in the place a phone's keyboard comes up.
 * They hold what `openDialRow` was given: one number, or a row that goes together. Done, Enter or a tap anywhere else
 * keeps each number that changed, with its own `save`; ×, Esc and Back keep none. An empty number shows grey and stays
 * empty until it is typed or stepped.
 */
const row = computed(() => (ui.dial?.picker === "keys" ? ui.dial : null));
const open = computed(() => row.value != null);
const root = ref<HTMLElement | null>(null);
const numbers = ref<InstanceType<typeof NumberTray> | null>(null);
const tray = shallowRef<NumberTrayState | null>(null);
/** The row's numbers as they opened, and as they are now. */
let opened: (number | null)[] = [];
const values = ref<(number | null)[]>([]);

watch(row, (now) => {
  if (!now) return;
  const { fields, at } = now;
  opened = fields.map(({ spec }) => (spec.ghost == null ? spec.value : null));
  values.value = [...opened];
  tray.value = useNumberTray({
    nums: () => fields.map(({ name, spec }, index) => keyNumber(String(index), fields.length > 1 ? name : spec.label, spec, values.value[index])),
    put: (key, value) => (values.value[Number(key)] = value),
    start: at,
  });
}, { flush: "sync" });
// The screen under the keys marks the number they are on (Quick add's outline).
watch(() => tray.value?.at, (at) => {
  if (row.value && at != null) row.value.at = at;
});
useDialogFocus(() => open.value, root);
watch(open, (now) => {
  if (now) numbers.value?.focusActive();
}, { flush: "post" });
useBack(() => open.value, closeDial);

const spec = computed(() => row.value?.fields[tray.value?.at ?? 0]?.spec);
const line = computed(() => {
  const num = tray.value?.active;
  if (!num || !spec.value) return "";
  if (num.value == null) return spec.value.hint ?? "";
  // A number half typed ("19" of a birth year) has nothing true to say yet.
  if (num.value < num.min) return "";
  return spec.value.live?.(num.value) ?? spec.value.hint ?? "";
});
/** On a desktop, a number in a sheet at the side has its keys over that sheet. */
const SIDE_PANEL = 472;
const beside = computed(() => vp.desktop && (row.value?.origin?.x ?? 0) > window.innerWidth - SIDE_PANEL);

function keep() {
  if (!row.value || !tray.value) return;
  tray.value.settle();
  const { fields } = row.value;
  closeDial();
  fields.forEach((field, index) => {
    const value = values.value[index];
    if (value != null && value !== opened[index]) field.save(value, field.spec.step);
  });
}
/**
 * As with a phone's keyboard: a tap anywhere else is still the tap it was, and the number is kept first, as the finger
 * lifts. A touch the phone takes over (the swipe from the edge that goes back, a scroll) is no tap and keeps nothing.
 */
let pressedOutside = false;
function onPointer(event: PointerEvent) {
  if (event.type === "pointerdown") pressedOutside = open.value && !root.value?.contains(event.target as Node);
  else {
    if (event.type === "pointerup" && pressedOutside && open.value) keep();
    pressedOutside = false;
  }
}
const POINTER_EVENTS = ["pointerdown", "pointerup", "pointercancel"] as const;
onMounted(() => POINTER_EVENTS.forEach((type) => document.addEventListener(type, onPointer, true)));
onBeforeUnmount(() => POINTER_EVENTS.forEach((type) => document.removeEventListener(type, onPointer, true)));

function onKey(event: KeyboardEvent) {
  const onNumber = event.target === root.value || (event.target as Element).matches("[data-cell-num]");
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Escape") closeDial();
  else if (event.key === "Enter" && onNumber) keep();
  else if (event.key === "Tab" && onNumber && tray.value!.nums.length > 1) tray.value!.go(event.shiftKey ? -1 : 1);
  else if (!tray.value!.hardwareKey(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
}
</script>

<template>
  <Transition name="keys">
    <div v-if="row && tray" ref="root" class="col popup" :class="{ beside }" role="dialog" aria-modal="true" :aria-label="row.title" tabindex="-1" data-number-popup @keydown="onKey">
      <div class="row head">
        <span class="t-bodys grow title" data-popup-title>{{ row.title }}</span>
        <button type="button" class="cbtn" aria-label="Cancel" data-popup-cancel @click="closeDial"><Icon name="x" :size="18" /></button>
      </div>
      <NumberTray ref="numbers" :tray="tray" :line="line" :line-icon="spec?.hintIcon" :tip="spec?.back" @done="keep" />
    </div>
  </Transition>
</template>

<style scoped>
.popup {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--z-dial); gap: var(--space-xs); padding: var(--space-s) var(--space-screen) max(var(--sab), var(--space-l));
  background: var(--color-surface); border-radius: var(--radius-xl) var(--radius-xl) 0 0; box-shadow: var(--d-edge), 0 -10px 30px rgb(0 0 0 / .45); outline: none;
}
.is-tablet .popup { left: max(16px, calc(50% - 300px)); right: max(16px, calc(50% - 300px)); bottom: 16px; border-radius: var(--radius-xl); }
.is-desktop .popup.beside { left: auto; right: 12px; bottom: 12px; width: 460px; }
.head { flex-wrap: nowrap; align-items: center; }
.head .cbtn { margin-right: calc(var(--space-s) * -1); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.keys-enter-active, .keys-leave-active { transition: transform .2s cubic-bezier(.2, .8, .2, 1); }
.keys-enter-from, .keys-leave-to { transform: translateY(calc(100% + 16px)); }
@media (prefers-reduced-motion: reduce) { .keys-enter-active, .keys-leave-active { transition: none; } }
</style>
