<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { dayMonth } from "../lib/dates";
import { fitColumn, Y_AXIS, Y_COLUMN_KEY } from "../lib/chartColumn";
import { axisLabels, FOLDS_KEY } from "../lib/folds";
import { fontsReady, textWidth } from "../lib/textWidth";
import { chartLayout, monthTicks, visibleSpan } from "../lib/progressCard";
import { PLOT_H, Y_COLUMN } from "../lib/useChartHold";

/**
 * The frame every chart card chart draws in (ProgressChart, SeriesChart): one slot a day across the exact pixel
 * width, so text and bars never stretch, the gridlines and y labels on the right, the dates under it, and the day
 * being read marked under the axis. "All" past six months is drawn at the 6-month scale and scrolls sideways inside
 * the frame; the y labels stay put and both edges fade while there is more to see. The drawing goes in the slot,
 * which gets the width, the plot's height and each day's x.
 *
 * In a card that folds gaps (it provides FOLDS_KEY), the dates row leaves the folds out, keeps every label whole
 * inside the plot, and marks a new year with a dashed line up the plot and the year beside it (`axisLabels`).
 *
 * The y labels' column fits the widest label plus a gap (`lib/chartColumn.ts`), measured as drawn, so the text size
 * and the font count; on a chart card's page the width is reported up (Y_COLUMN_KEY) for its folds, strip and hold.
 */
const props = defineProps<{
  dates: readonly string[];
  range: string;
  title: string;
  /** Gridlines with their labels, at y in the plot. */
  yLabels: readonly { key: string; top: number; text: string }[];
  /** Said in place of the chart when there is nothing to draw. */
  empty: string;
  /** The day marked under the axis. */
  selected: string;
  /** Pixels from the right end, shared by every page so a swipe keeps the same stretch of time. */
  pan: number;
}>();
const emit = defineEmits<{
  "update:pan": [value: number];
  span: [value: { from: string; to: string } | null];
  /** The drawing's width, for a chart that lays out its marks outside the slot. */
  width: [value: number];
}>();

const H = PLOT_H;
const ylabs = ref<HTMLElement | null>(null);
/** The y labels' column, fitted once they're drawn. */
const column = ref(Y_COLUMN);
const report = inject(Y_COLUMN_KEY, null);
function fit() {
  const el = ylabs.value;
  if (!el) return;
  const next = fitColumn([...el.children].map((label) => label.getBoundingClientRect().width));
  if (next != null && next !== column.value) column.value = next;
}
watch(column, (value) => report?.(value), { immediate: true });
/** Watches each label's own size, so a change of text size fits the column again. */
let labelSize: ResizeObserver | null = null;
function watchLabels() {
  if (typeof ResizeObserver === "undefined" || !ylabs.value) return;
  labelSize ??= new ResizeObserver(fit);
  labelSize.disconnect();
  for (const label of ylabs.value.children) labelSize.observe(label);
}
// After the labels change on screen (a new range, a page's data), and again once the font has loaded.
watch(() => `${props.empty ? "" : props.yLabels.map((label) => label.text).join("|")}:${fontsReady.value}`, () => { fit(); watchLabels(); }, { flush: "post" });
const LABELS = 20;
const view = ref<HTMLElement | null>(null);
const viewWidth = ref(0);
const scrollLeft = ref(0);

const layout = computed(() => chartLayout(props.range, props.dates.length, viewWidth.value));
const W = computed(() => layout.value.contentWidth);
const n = computed(() => props.dates.length);
const slot = computed(() => (n.value ? W.value / n.value : 0));
function xAt(index: number) {
  return (index + 0.5) * slot.value;
}

/** The window's folds, when the card folds gaps. */
const folds = inject(FOLDS_KEY, null);
const foldAxis = computed(() => (folds ? axisLabels(props.dates, W.value, folds.value, props.range === "6m" || props.range === "all", (text) => textWidth(text)) : null));
const xLabels = computed(() => {
  const list = props.dates;
  if (foldAxis.value) return foldAxis.value.labels.map((label) => ({ key: label.key, x: label.x, text: label.text, anchor: "start" }));
  if (!list.length || W.value <= 0) return [];
  if (props.range === "6m" || props.range === "all") {
    return monthTicks(list, W.value).map((tick) => ({ key: tick.text + tick.index, x: xAt(tick.index), text: tick.text, anchor: "middle" }));
  }
  const last = list.length - 1;
  const picks = last === 0 ? [0] : [0, Math.floor(last / 2), last];
  return [...new Set(picks)].map((index, i, all) => ({
    key: list[index],
    x: i === 0 ? 0 : i === all.length - 1 && all.length > 1 ? W.value : xAt(index),
    text: dayMonth(list[index]),
    anchor: i === 0 ? "start" : i === all.length - 1 && all.length > 1 ? "end" : "middle",
  }));
});
const marker = computed(() => {
  const index = props.dates.indexOf(props.selected);
  return index < 0 ? null : xAt(index);
});

// Scrolling ("All" past six months)
const maxScroll = computed(() => Math.max(0, W.value - viewWidth.value));
const fadeLeft = computed(() => layout.value.scrollable && scrollLeft.value > 1);
const fadeRight = computed(() => layout.value.scrollable && scrollLeft.value < maxScroll.value - 1);
let frame = 0;
function onScroll() {
  const el = view.value;
  if (!el) return;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    scrollLeft.value = el.scrollLeft;
    if (!layout.value.scrollable) return;
    emit("update:pan", Math.round(maxScroll.value - el.scrollLeft));
    emit("span", visibleSpan(props.dates, el.scrollLeft, viewWidth.value, W.value));
  });
}
function place() {
  const el = view.value;
  if (!el) return;
  if (!layout.value.scrollable) {
    el.scrollLeft = 0;
    scrollLeft.value = 0;
    return;
  }
  const target = Math.max(0, Math.min(maxScroll.value, maxScroll.value - props.pan));
  if (Math.abs(el.scrollLeft - target) > 1) el.scrollLeft = target;
  scrollLeft.value = el.scrollLeft;
  emit("span", visibleSpan(props.dates, el.scrollLeft, viewWidth.value, W.value));
}
let resize: ResizeObserver | null = null;
onMounted(() => {
  fit();
  watchLabels();
  if (view.value) viewWidth.value = view.value.clientWidth;
  if (typeof ResizeObserver !== "undefined" && view.value) {
    resize = new ResizeObserver(() => {
      if (view.value) viewWidth.value = view.value.clientWidth;
    });
    resize.observe(view.value);
  }
  void nextTick(place);
});
onBeforeUnmount(() => {
  resize?.disconnect();
  labelSize?.disconnect();
  cancelAnimationFrame(frame);
});
// Each source on its own, so a redraw that hands over equal dates doesn't place the view again mid-swipe.
watch([W, () => props.range, () => props.dates.length], () => { void nextTick(place); });
watch(W, (value) => emit("width", value), { immediate: true });
watch(() => props.pan, () => {
  const el = view.value;
  if (!el || !layout.value.scrollable) return;
  if (Math.abs(maxScroll.value - el.scrollLeft - props.pan) > 2) place();
});
</script>

<template>
  <div class="pchart" :style="{ '--plot': `${H}px`, '--ycol': `${column}px`, '--ygap': `${Y_AXIS.gap}px` }">
    <p v-if="empty" class="t-body c2 none">{{ empty }}</p>
    <div class="plotrow">
      <div ref="view" class="view" :class="{ scroll: layout.scrollable }" data-chart-view @scroll.passive="onScroll">
        <svg v-if="W > 0 && !empty" :width="W" :height="H + LABELS" :viewBox="`0 0 ${W} ${H + LABELS}`" class="fig" role="img" :aria-label="`${title} chart`">
          <line v-for="label in yLabels" :key="label.key" x1="0" :x2="W" :y1="label.top" :y2="label.top" stroke="var(--text-primary)" stroke-opacity="0.07" />
          <line v-for="x in foldAxis?.lines ?? []" :key="`year${x}`" :x1="x" :x2="x" y1="0" :y2="H + LABELS" class="yline" data-year-line />
          <slot :w="W" :h="H" :xAt="xAt" :slotWidth="slot" />
          <circle v-if="marker != null" :cx="marker" :cy="H + 3" r="2.2" fill="var(--text-primary)" data-selected-day />
          <text v-for="label in xLabels" :key="label.key" :x="label.x" :y="H + LABELS - 3" :text-anchor="label.anchor" class="tag">{{ label.text }}</text>
        </svg>
      </div>
      <div ref="ylabs" class="ylabs" aria-hidden="true">
        <span v-for="label in (empty ? [] : yLabels)" :key="label.key" class="ylab" :style="{ top: `${label.top}px` }">{{ label.text }}</span>
      </div>
      <span v-show="fadeLeft" class="edge left" aria-hidden="true" data-fade-left />
      <span v-show="fadeRight" class="edge right" aria-hidden="true" data-fade-right />
    </div>
  </div>
</template>

<style scoped>
.pchart { position: relative; min-width: 0; }
.none { position: absolute; inset: 0 var(--ycol) 20px 0; display: flex; align-items: center; justify-content: center; margin: 0; text-align: center; }
.plotrow { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) var(--ycol); height: calc(var(--plot) + 20px); min-width: 0; }
.view { min-width: 0; overflow: hidden; }
/* A sideways drag pans the chart and stops at its ends instead of turning the page. */
.view.scroll { overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.view.scroll::-webkit-scrollbar { display: none; }
.fig { display: block; }
.yline { stroke: color-mix(in srgb, var(--text-tertiary) 70%, transparent); stroke-width: 1; stroke-dasharray: 3 3; }
.fig :deep(.tag), .tag { font-size: 10.5px; fill: var(--text-tertiary); font-family: inherit; }
.fig :deep(.pill) { font-size: 10.5px; font-weight: 700; fill: var(--text-primary); font-family: inherit; font-variant-numeric: tabular-nums; }
.ylabs { position: relative; }
/* Each label starts just past the plot, so a short one sits as close as the widest. */
.ylab { position: absolute; left: var(--ygap); transform: translateY(-50%); font-size: min(0.6471rem, 13px); line-height: 1; color: var(--text-tertiary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.edge { position: absolute; top: 0; bottom: 0; width: 22px; pointer-events: none; }
.edge.left { left: 0; background: linear-gradient(to right, var(--color-surface), transparent); }
.edge.right { right: var(--ycol); background: linear-gradient(to left, var(--color-surface), transparent); }
</style>
