<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { kgAtMax, SET_DOCK } from "../lib/setDock";

// The pad on the set dock (README, *Logging a workout*): kg up, reps across, the set a dot. A kg step is as tall as a
// strip's row, so a drag of a row is one step, as on the strips. The dot follows the finger (it doesn't jump to it): a
// mostly straight drag keeps to its line (only kg, or only reps), a slanted one moves both. The view follows the dot
// near an edge and slides back to centre it when let go; a tap on a spot goes there. The solid curve is every set of
// the same est. max as the dot; the dashed one is last time's, at this RIR. `flat`: reps and RIR, no curves.
// `upUnset`, `repsUnset`: nobody picked that one yet, so it's grey and the dot is only a ring. A tap on it (or Enter) takes both.
const props = defineProps<{
  /** The number up the side (kg, or RIR on a flat pad) and the reps across. */
  kg: number; reps: number; rir: number; step: number; kgMax: number; lastMax: number | null; fmt: (value: number) => string;
  height?: number; flat?: boolean; label?: string; upUnset?: boolean; repsUnset?: boolean;
}>();
const emit = defineEmits<{ set: [kg: number, reps: number] }>();

const unset = computed(() => props.upUnset || props.repsUnset);
const said = computed(() => {
  const which = props.upUnset && props.repsUnset ? "" : props.upUnset ? (props.flat ? "RIR " : "kg ") : "reps ";
  return `${props.label ?? "kg and reps"}: ${unset.value ? `${which}not set, starts at ` : ""}${props.fmt(props.kg)} × ${props.reps}`;
});
const clip = `pad-${useId()}`;
const root = ref<HTMLElement | null>(null);
const W = ref(270);
let sizer: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  W.value = root.value.clientWidth || W.value;
  sizer = new ResizeObserver(() => { if (root.value) W.value = root.value.clientWidth || W.value; });
  sizer.observe(root.value);
});
const { rx: RX, ky: KY, repsMax } = SET_DOCK.pad;
const AXIS = SET_DOCK.pick.axis;
const H = computed(() => props.height ?? SET_DOCK.pick.height);
const cx = computed(() => W.value / 2);
const cy = computed(() => (H.value - AXIS) / 2 + 2);

// The view's centre and the dot, both in kg and reps (between steps while dragging).
const vk = ref(props.kg);
const vr = ref(props.reps);
const dk = ref(props.kg);
const dr = ref(props.reps);
let dragging = false;
let frame = 0;
watch(() => [props.kg, props.reps], ([k, r]) => {
  if (!dragging) animate(k, r);
});
onBeforeUnmount(() => { cancelAnimationFrame(frame); sizer?.disconnect(); });

const px = (r: number) => cx.value + (r - vr.value) * RX;
const py = (k: number) => cy.value - ((k - vk.value) / props.step) * KY;
const snapK = (k: number) => Math.min(props.kgMax, Math.max(0, +(Math.round(k / props.step) * props.step).toFixed(4)));
const snapR = (r: number) => Math.min(repsMax, Math.max(1, Math.round(r)));

let start: { x: number; y: number; k: number; r: number; lock: "k" | "r" | "free" | null } | null = null;
function down(event: PointerEvent) {
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  cancelAnimationFrame(frame);
  dragging = true;
  start = { x: event.clientX, y: event.clientY, k: dk.value, r: dr.value, lock: null };
}
function move(event: PointerEvent) {
  if (!start) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (!start.lock) {
    if (Math.hypot(dx, dy) < 8) return;
    start.lock = Math.abs(dy) > 2 * Math.abs(dx) ? "k" : Math.abs(dx) > 2 * Math.abs(dy) ? "r" : "free";
  }
  dr.value = Math.min(repsMax, Math.max(1, start.r + (start.lock === "k" ? 0 : dx / RX)));
  dk.value = Math.min(props.kgMax, Math.max(0, start.k - (start.lock === "r" ? 0 : (dy / KY) * props.step)));
  // The view follows the dot once it nears an edge.
  const edgeX = W.value * 0.3;
  const edgeY = H.value * 0.28;
  const x = px(dr.value);
  const y = py(dk.value);
  if (x < edgeX) vr.value -= (edgeX - x) / RX;
  if (x > W.value - edgeX) vr.value += (x - (W.value - edgeX)) / RX;
  if (y < edgeY) vk.value += ((edgeY - y) / KY) * props.step;
  if (y > H.value - AXIS - edgeY) vk.value -= ((y - (H.value - AXIS - edgeY)) / KY) * props.step;
  const k = snapK(dk.value);
  const r = snapR(dr.value);
  if (k !== props.kg || r !== props.reps) {
    emit("set", k, r);
    navigator.vibrate?.(4);
  }
}
function up(event: PointerEvent) {
  if (!start) return;
  const tap = !start.lock;
  start = null;
  dragging = false;
  let k = snapK(dk.value);
  let r = snapR(dr.value);
  if (tap && root.value) {
    const box = root.value.getBoundingClientRect();
    r = snapR(vr.value + (event.clientX - box.left - cx.value) / RX);
    k = snapK(vk.value - ((event.clientY - box.top - cy.value) / KY) * props.step);
  }
  if (tap || unset.value) emit("set", k, r);
  animate(k, r);
}
/** The system took the finger: what was dragged stays, and nothing is tapped. */
function cancel() {
  if (!start) return;
  start = null;
  dragging = false;
  animate(props.kg, props.reps);
}
defineExpose({ stop: cancel });
/** Arrow keys: up and down a kg step, left and right a rep. */
function key(event: KeyboardEvent) {
  if (event.key === "Enter" && unset.value) emit("set", props.kg, props.reps);
  const by: Record<string, [number, number]> = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
  const move = by[event.key];
  if (!move) return;
  event.preventDefault();
  emit("set", snapK(props.kg + move[0] * props.step), snapR(props.reps + move[1]));
}
/** The dot lands on its spot and the view slides to centre it. */
function animate(k: number, r: number) {
  cancelAnimationFrame(frame);
  const from = { vk: vk.value, vr: vr.value, dk: dk.value, dr: dr.value };
  const t0 = performance.now();
  const run = (now: number) => {
    const t = Math.min(1, (now - t0) / 220);
    const e = 1 - (1 - t) ** 3;
    vk.value = from.vk + (k - from.vk) * e;
    vr.value = from.vr + (r - from.vr) * e;
    dk.value = from.dk + (k - from.dk) * e;
    dr.value = from.dr + (r - from.dr) * e;
    if (t < 1) frame = requestAnimationFrame(run);
  };
  frame = requestAnimationFrame(run);
}

const span = computed(() => ({ from: Math.max(1, vr.value - W.value / 2 / RX - 1), to: vr.value + W.value / 2 / RX + 1 }));
function curve(max: number): string {
  const points: string[] = [];
  for (let r = span.value.from; r <= span.value.to; r += 0.2) points.push(`${px(r).toFixed(1)},${py(kgAtMax(max, r, props.rir)).toFixed(1)}`);
  return points.length ? `M ${points.join(" L ")}` : "";
}
const nowMax = computed(() => (props.kg * (30 + props.reps + props.rir)) / 30);
const now = computed(() => (props.flat || unset.value ? "" : curve(nowMax.value)));
const last = computed(() => (props.flat || unset.value || !props.lastMax ? "" : curve(props.lastMax)));
/** "last" by the dashed curve, near the pad's right edge, where it's on the pad. */
const lastTag = computed(() => {
  if (!last.value || !props.lastMax) return null;
  const r = vr.value + (W.value / 2 - 30) / RX;
  const y = py(kgAtMax(props.lastMax, r, props.rir));
  return y > 10 && y < H.value - AXIS - 4 ? { x: W.value - 8, y: y - 5 } : null;
});
const cols = computed(() => {
  const out: number[] = [];
  for (let r = Math.max(1, Math.floor(vr.value - W.value / 2 / RX)); r <= Math.ceil(vr.value + W.value / 2 / RX); r++) if (r <= repsMax) out.push(r);
  return out;
});
const rows = computed(() => {
  const out: number[] = [];
  const half = Math.ceil(H.value / 2 / KY) + 1;
  const base = Math.round(vk.value / props.step);
  for (let i = -half; i <= half; i++) {
    const k = +((base + i) * props.step).toFixed(4);
    if (k >= 0 && k <= props.kgMax) out.push(k);
  }
  return out;
});
</script>

<template>
  <div
    ref="root" class="pad" role="group" tabindex="0" :aria-label="said" :style="{ height: `${H}px` }" data-effort-pad
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @keydown="key"
  >
    <svg :width="W" :height="H" aria-hidden="true">
      <defs><clipPath :id="clip"><rect x="0" y="0" :width="W" :height="H - AXIS" rx="12" /></clipPath></defs>
      <rect x="0" y="0" :width="W" :height="H - AXIS" rx="12" class="bg" />
      <g :clip-path="`url(#${clip})`">
        <template v-for="r in cols" :key="`c${r}`"><circle v-for="k in rows" :key="`${r}-${k}`" :cx="px(r)" :cy="py(k)" r="1.6" class="gd" /></template>
        <line :x1="0" :x2="W" :y1="py(kg)" :y2="py(kg)" class="cross" />
        <line :x1="px(reps)" :x2="px(reps)" :y1="0" :y2="H" class="cross" />
        <path v-if="last" :d="last" class="last" data-pad-last />
        <text v-if="lastTag" :x="lastTag.x" :y="lastTag.y" class="t-capn tag">last</text>
        <path v-if="now" :d="now" class="now" />
        <text v-for="k in rows" :key="`l${k}`" x="8" :y="py(k) + 4" class="t-capn ax" :class="{ on: !upUnset && k === kg }">{{ fmt(k) }}</text>
        <circle :cx="px(dr)" :cy="py(dk)" :r="unset ? 9.5 : 11" class="dot" :class="{ unset }" />
      </g>
      <text v-for="r in cols" :key="`b${r}`" :x="px(r)" :y="H - 6" class="t-capn ax mid" :class="{ on: !repsUnset && r === reps }">{{ r }}</text>
    </svg>
  </div>
</template>

<style scoped>
.pad { position: relative; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; cursor: grab; overflow: hidden; border-radius: 12px; }
.pad:focus-visible { outline: 2px solid var(--color-action); outline-offset: 2px; }
svg { display: block; }
.bg { fill: var(--color-surface-2); }
.gd { fill: var(--text-tertiary); opacity: .6; }
.now { fill: none; stroke: var(--color-action); stroke-width: 2; opacity: .5; }
.last { fill: none; stroke: var(--text-secondary); stroke-width: 1.5; stroke-dasharray: 4 4; }
.tag { fill: var(--text-secondary); text-anchor: end; }
.cross { stroke: var(--color-action); stroke-width: 1; opacity: .25; }
.ax { fill: var(--text-tertiary); font-variant-numeric: tabular-nums; }
.ax.mid { text-anchor: middle; }
.ax.on { fill: var(--text-primary); font-weight: 700; }
.dot { fill: var(--color-action); stroke: var(--color-surface-2); stroke-width: 3; }
.dot.unset { fill: var(--color-surface-2); stroke: var(--text-tertiary); stroke-width: 2.5; }
</style>
