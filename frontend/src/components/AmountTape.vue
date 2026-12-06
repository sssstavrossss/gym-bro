<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { snapTo, type TapeMark, type TapeScale } from "../lib/foodTape";

/**
 * The amount tape (README *The amount screen*): a needle in the middle and a ruler that slides under it. Drag it, or
 * flick it and it coasts and lands on a tick. Marks name the food's sizes ("1 stk") and last time, and a buzz says the
 * needle reached one. It is a slider for the keyboard and screen readers: ← and → a tick, Page Up and Down ten,
 * Home to 0. What a tick is worth comes from `lib/foodTape.ts`.
 */
const props = defineProps<{
  modelValue: number;
  scale: TapeScale;
  marks: readonly TapeMark[];
  /** For screen readers: "Amount in g". */
  label: string;
  /** What the value says aloud: "112 g". */
  valueText: string;
  format: (value: number) => string;
}>();
const emit = defineEmits<{ "update:modelValue": [value: number] }>();

const root = ref<HTMLElement | null>(null);
const width = ref(340);
let sizer: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  width.value = root.value.clientWidth || width.value;
  sizer = new ResizeObserver(() => { if (root.value) width.value = root.value.clientWidth; });
  sizer.observe(root.value);
});
onBeforeUnmount(() => {
  sizer?.disconnect();
  cancelAnimationFrame(frame);
});

const clamp = (value: number) => Math.min(props.scale.max, Math.max(0, value));
const snap = (value: number) => clamp(snapTo(value, props.scale.tick));
const pos = ref(props.modelValue);
let frame = 0;
let dragging = false;
let settling = false;
/** The last value the tape itself emitted, so its own echo back through `modelValue` is not taken for an outside move. */
let echo: number | null = null;
function send(value: number) {
  echo = value;
  emit("update:modelValue", value);
}

function buzz() {
  navigator.vibrate?.(8);
}
/** Moved from outside (a fast button, typing): slide there, even mid-glide, and never send the old target back. */
watch(() => props.modelValue, (value) => {
  if (dragging || (echo != null && Math.abs(value - echo) < 1e-9)) return;
  echo = null;
  if (Math.abs(value - pos.value) > 1e-9) glide(clamp(value), false);
});

function moveTo(value: number) {
  pos.value = clamp(value);
  const shown = snap(pos.value);
  if (Math.abs(shown - props.modelValue) > 1e-9) {
    send(shown);
    if (props.marks.some((mark) => Math.abs(mark.value - shown) < 1e-9)) buzz();
  }
}

let startX = 0;
let startPos = 0;
let samples: { t: number; x: number }[] = [];
function down(event: PointerEvent) {
  (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  cancelAnimationFrame(frame);
  settling = false;
  dragging = true;
  startX = event.clientX;
  startPos = pos.value;
  samples = [{ t: event.timeStamp, x: event.clientX }];
}
function move(event: PointerEvent) {
  if (!dragging) return;
  moveTo(startPos - (event.clientX - startX) / props.scale.ppu);
  samples.push({ t: event.timeStamp, x: event.clientX });
  if (samples.length > 6) samples.shift();
}
/** Let go: a flick coasts and slows down, then lands on the nearest tick. */
function up(event: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  const first = samples.find((sample) => event.timeStamp - sample.t < 100) ?? samples[0];
  let speed = (event.clientX - first.x) / Math.max(1, event.timeStamp - first.t);
  if (Math.abs(speed) < 0.15) return glide(snap(pos.value));
  let last = performance.now();
  settling = true;
  const coast = (now: number) => {
    const step = Math.min(32, now - last);
    last = now;
    moveTo(pos.value - (speed * step) / props.scale.ppu);
    speed *= 0.95 ** (step / 16);
    if (Math.abs(speed) > 0.03 && pos.value > 0 && pos.value < props.scale.max) frame = requestAnimationFrame(coast);
    else glide(snap(pos.value));
  };
  frame = requestAnimationFrame(coast);
}
function glide(to: number, tell = true) {
  cancelAnimationFrame(frame);
  settling = true;
  const from = pos.value;
  const start = performance.now();
  const run = (now: number) => {
    const t = Math.min(1, (now - start) / 180);
    pos.value = from + (to - from) * (1 - (1 - t) ** 3);
    if (t < 1) {
      frame = requestAnimationFrame(run);
      return;
    }
    settling = false;
    pos.value = to;
    if (tell && Math.abs(to - props.modelValue) > 1e-9) send(to);
  };
  frame = requestAnimationFrame(run);
}

function key(event: KeyboardEvent) {
  const { tick, major } = props.scale;
  const by: Record<string, number> = { ArrowLeft: -tick, ArrowDown: -tick, ArrowRight: tick, ArrowUp: tick, PageDown: -major, PageUp: major };
  let next: number | null = null;
  if (event.key in by) next = snap(snap(props.modelValue) + by[event.key]);
  else if (event.key === "Home") next = 0;
  if (next == null) return;
  event.preventDefault();
  cancelAnimationFrame(frame);
  settling = false;
  pos.value = next;
  if (Math.abs(next - props.modelValue) > 1e-9) send(next);
}

const ticks = computed(() => {
  const { ppu, tick, mid, major, max } = props.scale;
  const half = width.value / 2 / ppu + major;
  const from = Math.max(0, Math.floor((pos.value - half) / tick) * tick);
  const to = Math.min(max, pos.value + half);
  const on = (value: number, every: number) => Math.abs(value / every - Math.round(value / every)) < 1e-6;
  const out: { x: number; kind: "minor" | "mid" | "major"; label: string }[] = [];
  for (let i = 0; i < 1000; i++) {
    const value = +(from + i * tick).toFixed(6);
    if (value > to + 1e-9) break;
    const kind = on(value, major) ? "major" : on(value, mid) ? "mid" : "minor";
    out.push({ x: width.value / 2 + (value - pos.value) * ppu, kind, label: kind === "major" ? props.format(value) : "" });
  }
  return out;
});
const shownMarks = computed(() => props.marks
  .map((mark) => ({ ...mark, x: width.value / 2 + (mark.value - pos.value) * props.scale.ppu }))
  .filter((mark) => mark.x > -60 && mark.x < width.value + 60));
</script>

<template>
  <div
    ref="root" class="tape" role="slider" tabindex="0" :aria-label="label" :aria-valuenow="modelValue" aria-valuemin="0" :aria-valuemax="scale.max"
    :aria-valuetext="valueText" data-amount-tape @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="key"
  >
    <svg :width="width" height="58" aria-hidden="true">
      <template v-for="(tick, i) in ticks" :key="i">
        <line :x1="tick.x" :x2="tick.x" y1="16" :y2="tick.kind === 'major' ? 36 : tick.kind === 'mid' ? 30 : 25" class="tick" :class="tick.kind" />
        <text v-if="tick.label" :x="tick.x" y="52" class="num">{{ tick.label }}</text>
      </template>
      <g v-for="mark in shownMarks" :key="mark.key" data-tape-mark>
        <text :x="mark.x" y="9" class="mtext">{{ mark.label }}</text>
        <line :x1="mark.x" :x2="mark.x" y1="13" y2="36" class="mline" />
      </g>
      <line :x1="width / 2" :x2="width / 2" y1="12" y2="44" class="needle" />
      <path :d="`M ${width / 2 - 6} 12 L ${width / 2 + 6} 12 L ${width / 2} 19 Z`" class="needlehead" />
    </svg>
  </div>
</template>

<style scoped>
/* Edge to edge in the tray, faded at both ends, 58px tall in a hit as wide as the screen. */
.tape {
  position: relative; height: 58px; margin-inline: calc(-1 * var(--space-screen)); overflow: hidden; touch-action: none; cursor: grab;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  mask-image: linear-gradient(to right, transparent, #000 15%, #000 85%, transparent);
  -webkit-mask-image: linear-gradient(to right, transparent, #000 15%, #000 85%, transparent);
}
.tape:active { cursor: grabbing; }
.tape:focus-visible { outline: none; }
.tape:focus-visible .needle { stroke-width: 4; }
svg { display: block; overflow: visible; }
.tick { stroke: var(--text-tertiary); stroke-width: 1; }
.tick.mid { stroke: var(--text-secondary); }
.tick.major { stroke: var(--text-secondary); stroke-width: 1.5; }
.num { fill: var(--text-secondary); font-size: 0.6471rem; text-anchor: middle; font-variant-numeric: tabular-nums; }
.mline { stroke: var(--color-action); stroke-width: 1.5; stroke-dasharray: 2 2; opacity: .7; }
.mtext { fill: var(--text-primary); font-size: 0.6471rem; font-weight: 600; text-anchor: middle; }
.needle { stroke: var(--color-action); stroke-width: 3; stroke-linecap: round; }
.needlehead { fill: var(--color-action); }
</style>
