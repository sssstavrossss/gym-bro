<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "./Icon.vue";
import { arcGap, arcPlace, arcSteps, dialText, indexOf, stepText, valueAt, wheel, type DialFormat } from "../lib/dial";

/**
 * The number wheel (`NumberDial`, "the arc") set into a sheet instead of opening over it, for a screen of one number
 * (the weigh-in): the same ring and readout, the same gesture (a strip the browser scrolls, snapping to a step, so a
 * flick flies and lands) and the same step chips, from `lib/dial`. There is no scrim and no ✓: the number is the
 * sheet's as it turns. Until then it shows `modelValue` grey (`ghost`); a tap on the number takes it as it is. ↺ goes
 * back to `back`. ← and → step it, as on the wheel.
 */
const props = withDefaults(defineProps<{
  modelValue: number;
  min: number;
  max: number;
  steps: readonly number[];
  step: number;
  unit: string;
  label: string;
  format?: DialFormat;
  /** Grey until it's turned or tapped. */
  ghost?: boolean;
  /** ↺ goes back to it ("Back to the last weigh-in"). */
  back?: number | null;
  backLabel?: string;
}>(), { format: "num", ghost: false, back: null, backLabel: "Back" });
const emit = defineEmits<{ "update:modelValue": [value: number] }>();

/** The same slot and a slightly smaller ring than the wheel's, so it fits under a sheet's chart. */
const SLOT = 40;
const RADIUS = 150;
const stepNow = ref(props.step);
const anchor = ref(props.modelValue);
const at = ref(0);
const scroller = ref<HTMLElement | null>(null);
const w = computed(() => wheel(anchor.value, stepNow.value, props.min, props.max));
const index = computed(() => Math.max(0, Math.min(w.value.count - 1, Math.round(at.value))));
const current = computed(() => valueAt(w.value, index.value));
const text = (value: number) => dialText(value, props.format, stepNow.value, anchor.value);
const gap = computed(() => arcGap(text(current.value)));
/** Only the numbers near the middle are drawn. */
const near = computed(() => {
  const lo = Math.max(0, Math.floor(at.value) - 7);
  const hi = Math.min(w.value.count - 1, Math.ceil(at.value) + 7);
  return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
});
function place(i: number) {
  const spot = arcPlace(i - at.value, gap.value, RADIUS);
  return {
    transform: `translate(calc(${spot.x.toFixed(1)}px - 50%), calc(${spot.y.toFixed(1)}px - 50%)) scale(${spot.scale.toFixed(3)})`,
    opacity: spot.opacity.toFixed(3),
  };
}

let frame = 0;
/** True while the strip is scrolled from code (opening, a step change, ↺), so that doesn't count as turning it. */
let quiet = true;
function onScroll() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!scroller.value) return;
    at.value = scroller.value.scrollLeft / SLOT;
    if (!quiet && current.value !== props.modelValue) emit("update:modelValue", current.value);
  });
}
async function centreOn(value: number) {
  anchor.value = value;
  await nextTick();
  quiet = true;
  const i = indexOf(w.value, value);
  scroller.value?.scrollTo({ left: i * SLOT, behavior: "instant" });
  at.value = i;
  requestAnimationFrame(() => requestAnimationFrame(() => { quiet = false; }));
}
onMounted(() => void centreOn(props.modelValue));
watch(() => props.modelValue, (value) => { if (value !== current.value) void centreOn(value); });

function pickStep(next: number) {
  const value = current.value;
  stepNow.value = next;
  void centreOn(value);
}
function goBack() {
  if (props.back == null) return;
  void centreOn(props.back);
  emit("update:modelValue", props.back);
}
/** A tap on a number on the ring goes to it; a tap on the middle takes the number shown. */
function tap(event: MouseEvent) {
  const el = scroller.value;
  if (!el) return;
  const box = el.getBoundingClientRect();
  const by = arcSteps(event.clientX - (box.left + box.width / 2), gap.value, RADIUS);
  if (by) el.scrollBy({ left: by * SLOT, behavior: "smooth" });
  else emit("update:modelValue", current.value);
}
function key(event: KeyboardEvent) {
  const by = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : 0;
  if (!by) return;
  event.preventDefault();
  quiet = false;
  scroller.value?.scrollBy({ left: by * SLOT, behavior: "smooth" });
}
</script>

<template>
  <div class="iw" :style="{ '--slot': `${SLOT}px`, '--r': `${RADIUS}px` }" data-inline-dial>
    <div class="arcspace">
      <div class="point">
        <span v-for="i in near" :key="i" class="an tnum" :class="{ mid: i === index && !ghost }" :style="place(i)">{{ text(valueAt(w, i)) }}</span>
        <span class="readout tnum" :class="{ ghost }" data-inline-dial-value>{{ text(current) }}<span class="t-body runit">{{ unit }}</span></span>
      </div>
      <div
        ref="scroller" class="track" tabindex="0" role="slider" :aria-label="label" :aria-valuenow="current" :aria-valuemin="min" :aria-valuemax="max"
        :aria-valuetext="`${text(current)} ${unit}`" @scroll="onScroll" @click="tap" @keydown="key" @pointerdown="quiet = false" @touchstart.passive="quiet = false"
      >
        <span v-for="i in w.count" :key="`${stepNow}-${i}`" class="slot" />
      </div>
    </div>
    <div class="row steps" role="group" aria-label="Step">
      <span class="t-capn c2">Step</span>
      <button v-for="s in steps" :key="s" type="button" class="chip ring t-label tnum" :class="{ on: s === stepNow }" :aria-pressed="s === stepNow" @click="pickStep(s)">{{ stepText(s, format) }}</button>
      <button v-if="back != null" type="button" class="cbtn" :disabled="!ghost && current === back" :aria-label="backLabel" @click="goBack"><Icon name="undo" :size="16" /></button>
    </div>
  </div>
</template>

<style scoped>
.iw { display: flex; flex-direction: column; align-items: center; gap: var(--space-xs); user-select: none; -webkit-user-select: none; }
.tnum { font-variant-numeric: tabular-nums; }
.arcspace { position: relative; width: 100%; height: calc(var(--r) + var(--space-xs)); }
.point { position: absolute; left: 50%; bottom: 0; width: 0; height: 0; pointer-events: none; }
/* The ring's numbers and readout, as on the wheel. */
.an { position: absolute; left: 0; top: 0; font-size: min(1.15rem, 21px); font-weight: 600; white-space: nowrap; color: var(--text-secondary); }
.an.mid { color: var(--color-action); font-weight: 700; }
.readout {
  position: absolute; left: 0; top: calc(var(--r) * -0.45); transform: translate(-50%, -50%);
  font-size: min(3rem, 64px); font-weight: 700; letter-spacing: -0.03em; line-height: 1.05; white-space: nowrap; color: var(--text-primary);
}
.readout.ghost { color: var(--text-tertiary); }
.runit { margin-left: var(--space-xs); color: var(--text-secondary); font-weight: 500; letter-spacing: 0; }
.track {
  position: absolute; inset: 0; display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  padding-inline: calc(50% - var(--slot) / 2); scrollbar-width: none; overscroll-behavior-x: contain; touch-action: pan-x;
}
.track::-webkit-scrollbar { display: none; }
.track:focus-visible { outline: none; }
.arcspace:has(.track:focus-visible) .readout { text-decoration: underline; text-underline-offset: 6px; }
.slot { flex: none; width: var(--slot); scroll-snap-align: center; }
.steps { gap: var(--space-xs); flex-wrap: nowrap; justify-content: center; align-items: center; min-height: var(--control-hit); }
</style>
