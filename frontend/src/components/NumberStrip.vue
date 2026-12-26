<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { SET_DOCK } from "../lib/setDock";
import { typedValue, type DialFormat } from "../lib/dial";

// One number on the set dock (README, *Logging a workout*): a vertical strip like the phone's own picker. The number in
// the band is the value, higher ones below it. Drag up for more, flick to coast, tap one above or below to step to it;
// it lands on the step. Last time's number has a quiet "last" at the strip's edge, so the number itself never moves.
// With a keyboard: ↑ ↓ a step (Page ↑ ↓ four), or type the number ("62.5", or "130" for 1:30 on a clock).
// `unset`: nobody picked the number, it is only where the strip starts, so it's grey. A tap on it (or Enter) takes it.
const props = withDefaults(defineProps<{
  modelValue: number; min: number; max: number; step: number; format: (value: number) => string; unit?: (value: number) => string;
  mark?: number | null; label: string; height?: number; row?: number; typed?: DialFormat; unset?: boolean;
}>(), { unit: () => "", mark: null, height: SET_DOCK.pick.height, row: SET_DOCK.pick.row, typed: "num" });
const emit = defineEmits<{ "update:modelValue": [value: number] }>();

const clamp = (value: number) => Math.min(props.max, Math.max(props.min, value));
const snap = (value: number) => clamp(+(Math.round(value / props.step) * props.step).toFixed(4));
/** Where the strip is, between steps while it moves. */
const pos = ref(props.modelValue);
/** The last value sent, so its echo doesn't move the strip again. */
let own: number | null = null;
let dragging = false;
let frame = 0;
watch(() => props.modelValue, (value) => {
  if (dragging || (own != null && Math.abs(value - own) < 1e-9)) return;
  own = null;
  glide(value);
});
function send(value: number) {
  own = value;
  emit("update:modelValue", value);
}
function moveTo(value: number) {
  pos.value = clamp(value);
  const shown = snap(pos.value);
  if (Math.abs(shown - props.modelValue) > 1e-9) {
    send(shown);
    navigator.vibrate?.(4);
  }
}
const perUnit = computed(() => props.row / props.step);
let startY = 0;
let startPos = 0;
let samples: { t: number; y: number }[] = [];
function down(event: PointerEvent) {
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  cancelAnimationFrame(frame);
  dragging = true;
  startY = event.clientY;
  startPos = pos.value;
  samples = [{ t: event.timeStamp, y: event.clientY }];
}
function move(event: PointerEvent) {
  if (!dragging) return;
  moveTo(startPos - (event.clientY - startY) / perUnit.value);
  samples.push({ t: event.timeStamp, y: event.clientY });
  if (samples.length > 6) samples.shift();
}
function up(event: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  // A tap: a number above or below is a step to it.
  if (Math.abs(event.clientY - startY) < 6) {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const off = event.clientY - (box.top + props.height / 2);
    land(snap(pos.value + (Math.abs(off) > props.row / 2 ? Math.round(off / props.row) * props.step : 0)));
    return;
  }
  const first = samples.find((sample) => event.timeStamp - sample.t < 100) ?? samples[0];
  let speed = (event.clientY - first.y) / Math.max(1, event.timeStamp - first.t);
  if (Math.abs(speed) < 0.15) {
    land(snap(pos.value));
    return;
  }
  let last = performance.now();
  const coast = (now: number) => {
    const dt = Math.min(32, now - last);
    last = now;
    moveTo(pos.value - (speed * dt) / perUnit.value);
    speed *= 0.94 ** (dt / 16);
    if (Math.abs(speed) > 0.03 && pos.value > props.min && pos.value < props.max) frame = requestAnimationFrame(coast);
    else land(snap(pos.value));
  };
  frame = requestAnimationFrame(coast);
}
/** The system took the finger: what was dragged stays, and nothing is tapped. */
function cancel() {
  if (!dragging) return;
  dragging = false;
  glide(props.modelValue);
}
/** Ends a drag, a coast or a number being typed: the next one can be another set's. */
function stop() {
  dragging = false;
  typing = "";
  own = null;
  glide(props.modelValue);
}
defineExpose({ stop });
/** Picks the number at once, so a Log right after takes it, and slides to it. */
function land(to: number) {
  if (props.unset || Math.abs(to - props.modelValue) > 1e-9) send(to);
  glide(to);
}
function glide(to: number) {
  cancelAnimationFrame(frame);
  const from = pos.value;
  const t0 = performance.now();
  const run = (now: number) => {
    const t = Math.min(1, (now - t0) / 160);
    pos.value = from + (to - from) * (1 - (1 - t) ** 3);
    if (t < 1) {
      frame = requestAnimationFrame(run);
      return;
    }
    pos.value = to;
  };
  frame = requestAnimationFrame(run);
}
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  window.clearTimeout(typingTimer);
});
/** What's been typed, until a pause, Enter or Esc. */
let typing = "";
let typingTimer: number | undefined;
function type(event: KeyboardEvent): boolean {
  if (event.key === "Enter" || event.key === "Escape") {
    typing = "";
    return false;
  }
  if (event.key === "Backspace") typing = typing.slice(0, -1);
  else if (/^[\d.,]$/.test(event.key)) typing += event.key;
  else return false;
  event.preventDefault();
  window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => { typing = ""; }, 1500);
  const value = typedValue(typing, props.typed);
  if (value != null) {
    cancelAnimationFrame(frame);
    pos.value = clamp(value);
    send(clamp(value));
  }
  return true;
}
function key(event: KeyboardEvent) {
  if (type(event)) return;
  if (event.key === "Enter" && props.unset) send(props.modelValue);
  const by: Record<string, number> = { ArrowUp: props.step, ArrowDown: -props.step, PageUp: props.step * 4, PageDown: -props.step * 4 };
  if (!(event.key in by)) return;
  event.preventDefault();
  const next = snap(props.modelValue + by[event.key]);
  pos.value = next;
  send(next);
}

const rows = computed(() => {
  const half = props.height / 2 / props.row + 1;
  const out: { value: number; y: number; d: number }[] = [];
  const from = Math.max(props.min, Math.floor((pos.value - half * props.step) / props.step) * props.step);
  for (let value = from; value <= Math.min(props.max, pos.value + half * props.step) + 1e-9; value = +(value + props.step).toFixed(6)) {
    const d = (value - pos.value) / props.step;
    out.push({ value, y: props.height / 2 + d * props.row, d: Math.abs(d) });
  }
  return out;
});
const said = computed(() => `${props.unset ? "not set, starts at " : ""}${props.format(props.modelValue)} ${props.unit(props.modelValue)}`.trim());
const isMark = (value: number) => props.mark != null && Math.abs(props.mark - value) < 1e-9;
</script>

<template>
  <div
    class="strip" :class="{ unset }" role="slider" tabindex="0" :aria-label="label" :aria-valuenow="modelValue" :aria-valuetext="said"
    :aria-valuemin="min" :aria-valuemax="max" :style="{ height: `${height}px`, '--row-h': `${row}px` }" data-number-strip
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @keydown="key"
  >
    <div class="band" :style="{ height: `${row}px` }" />
    <div
      v-for="each in rows" :key="each.value" class="cell" :class="{ mid: each.d < 0.5 }"
      :style="{ transform: `translateY(${each.y - row / 2}px)`, opacity: Math.max(0.12, 1 - each.d * 0.3), height: `${row}px` }"
    >
      <span class="num tnum" :class="each.d < 0.5 ? 't-nm' : 't-body'">{{ format(each.value) }}</span>
      <span v-if="each.d < 0.5 && unit(each.value)" class="unit t-capn">{{ unit(each.value) }}</span>
      <span v-if="isMark(each.value)" class="mark t-capn">last</span>
    </div>
  </div>
</template>

<style scoped>
.strip {
  position: relative; overflow: hidden; touch-action: none; cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  mask-image: linear-gradient(to bottom, transparent, #000 25%, #000 75%, transparent);
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 25%, #000 75%, transparent);
}
.strip:focus-visible { outline: none; }
.strip:focus-visible .band { box-shadow: inset 0 0 0 2px var(--color-action); }
.band { position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%); border-radius: var(--radius-m); background: var(--color-surface-2); }
.cell { position: absolute; left: 0; right: 0; top: 0; display: flex; align-items: baseline; justify-content: center; gap: 3px; }
.cell .num { line-height: var(--row-h); color: var(--text-secondary); }
.cell.mid .num { color: var(--text-primary); }
.unit { color: var(--text-secondary); }
.unset .cell.mid .num, .unset .unit { color: var(--text-tertiary); }
/* Last time's number: a quiet word at the strip's edge, so the number stays centred. */
.mark { position: absolute; right: var(--space-xs); line-height: var(--row-h); color: var(--color-action); font-weight: 600; }
.tnum { font-variant-numeric: tabular-nums; }
/* At the largest text sizes the middle number keeps to its row. */
html.dt-xl .cell .num.t-nm { font-size: min(1.6471rem, 26px); }
</style>
