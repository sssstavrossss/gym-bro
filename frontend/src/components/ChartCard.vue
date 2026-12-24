<script setup lang="ts" generic="P extends string">
import { computed, onBeforeUnmount, provide, ref } from "vue";
import ChartColumnScope from "./ChartColumnScope.vue";
import ProgressStrip from "./ProgressStrip.vue";
import Segmented from "./Segmented.vue";
import SwipePanels from "./SwipePanels.vue";
import { FOLD, foldCssVars, FOLDS_KEY, placeGapTags, plotBand, type Fold } from "../lib/folds";
import type { StripShape } from "../lib/progressWindow";
import { fontsReady, textWidth } from "../lib/textWidth";
import { PLOT_H, Y_COLUMN, type Readout } from "../lib/useChartHold";

/**
 * A chart card (README → Progress on Home): the title with the dates in view, a range row, and swipeable pages, each a
 * chart you can hold to read, the strip to move through time, and three numbers. The Home Progress card and the
 * exercise page are both this card; what they chart and count is theirs.
 *
 * The head is one line that never changes height from page to page: the title and the dates shorten with "…", and
 * whatever sits beside them (a page's ⓘ, tools, the action) overhangs the line instead of growing it. Slotted tools
 * and actions overhang it themselves (a .btn.sm does; see .offc in HomeProgress.vue).
 *
 * A card that folds gaps (README → Gaps fold on Home's charts) passes its folds: each draws as a band under the
 * drawing with its length inside, its dates go in a row over the plot (`placeGapTags`), the strip draws them too, and
 * the charts' frames get them (FOLDS_KEY) for the dates row.
 *
 * Each page's chart fits its y labels' column (lib/chartColumn.ts) and reports it here, so the page's folds, strip and
 * hold use that page's plot width (`--ycol` on the page).
 */
/**
 * A number under the chart. On a page of several lines each stat is a line's: `color` is its swatch, so the stats are
 * the key, and with `line` the stat is a switch that picks that line (`pressed` while picked).
 */
export interface ChartStat { label: string; value: string; sub: string; color?: string; line?: string; pressed?: boolean }

const props = defineProps<{
  /** The card's name for screen readers. */
  label: string;
  title: string;
  /** The dates in view; tapping them comes back to now when `moved`. */
  period: string;
  moved: boolean;
  ranges: readonly { value: string; label: string }[];
  range: string;
  pages: readonly P[];
  /** Each page's title, in `pages` order. */
  names: readonly string[];
  /** Each page's name for a screen reader, where it differs from its dot's (one that would repeat another on the screen). */
  pageLabels?: readonly string[];
  /** The strip under everything else, just above the dots, so a finger dragging it doesn't cover the page. */
  stripLast?: boolean;
  page: P;
  start: number;
  /** Said in place of the pages while there is nothing to show (loading, failed). */
  message?: string | null;
  /** A page that can't be hidden or moved (SwipePanels). */
  lockIndex?: number;
  /** The pages' name for screen readers, and the label of the cog that chooses them (none without it). */
  panelsLabel: string;
  settings?: string;
  /** The window: one strip per page, its span, the window's length and how far back it is. */
  strips: Record<P, StripShape>;
  stripSpan: number;
  length: number;
  offset: number;
  stats: (page: P) => ChartStat[];
  /** Extra attributes on a page's numbers (test hooks). */
  statsAttrs?: (page: P) => Record<string, string> | undefined;
  /** The hold: the readout on the current page, and the ref that wires a page's chart to it. */
  held: boolean;
  readout: Readout | null;
  chartRef: (page: P) => (el: unknown) => void;
  /** Folded gaps in the window (by day in its `length` days) and in the strip; none on a card that doesn't fold. */
  chartFolds?: readonly Fold[];
  stripFolds?: readonly Fold[];
  /** The card has gaps somewhere in its history: the row over the plot that holds their dates is there. */
  foldRow?: boolean;
}>();
const emit = defineEmits<{
  "update:range": [value: string];
  now: [];
  page: [index: number];
  move: [value: number];
  settings: [];
  /** A line's stat was tapped. */
  line: [page: P, id: string];
}>();
defineSlots<{
  /** Beside the dates (an offline mark). */
  tools?: () => unknown;
  /** At the head's end (Weigh in). */
  action?: () => unknown;
  /** The current page's ⓘ. */
  info?: (props: { page: P }) => unknown;
  /** A page's chart, in the frame the hold reads. */
  chart: (props: { page: P }) => unknown;
  /** Over a page's chart (Training's body map, its week's numbers). */
  top?: (props: { page: P }) => unknown;
  /** Between a page's chart and its strip, lined up with the plot: `plotW` px wide, `perDay` px a day. */
  under?: (props: { page: P; plotW: number; perDay: number }) => unknown;
  /** Under a page's strip, after its numbers; a page with no numbers (`stats` gives none) has only this. */
  below?: (props: { page: P }) => unknown;
}>();

const panels = ref<InstanceType<typeof SwipePanels> | null>(null);

// Folded gaps. The charts' frames read the window's folds for their dates row.
if (props.chartFolds) provide(FOLDS_KEY, computed(() => props.chartFolds ?? []));
/** Each page's y-label column, as its chart fitted it; the fallback until then. */
const columns = ref<Partial<Record<P, number>>>({});
const columnOf = (item: P) => columns.value[item] ?? Y_COLUMN;
const reporters = new Map<P, (px: number) => void>();
/** One function a page, so a re-render hands the page's scope the same one. */
function reporterOf(item: P) {
  let report = reporters.get(item);
  if (!report) {
    report = (px: number) => { if (columns.value[item] !== px) columns.value = { ...columns.value, [item]: px }; };
    reporters.set(item, report);
  }
  return report;
}

/** The chart's width with its y labels, measured on every card; a page's plot is this less its column. */
const wrapW = ref(0);
let observer: ResizeObserver | null = null;
function watchPlot(el: unknown) {
  if (!(el instanceof HTMLElement) || observer || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(() => { if (el.clientWidth) wrapW.value = el.clientWidth; });
  observer.observe(el);
}
onBeforeUnmount(() => observer?.disconnect());
const row = computed(() => (props.foldRow ? FOLD.tags.rowPx : 0));
const foldVars = { ...foldCssVars(), "--plot": `${PLOT_H}px` };

/**
 * Each page's bands on the plot, in px (centred on its folded days, at its own width, one of three by how long the gap
 * was), and the dates row over them; worked out once per window and column, not on every render.
 */
const foldLayout = computed(() => {
  void fontsReady.value;
  return Object.fromEntries(props.pages.map((item) => {
    const plotW = Math.max(0, wrapW.value - columnOf(item));
    const perDay = plotW / Math.max(1, props.length);
    const bands = (props.chartFolds ?? []).map((fold) => {
      const span = plotBand(fold, perDay);
      return { key: `${fold.start}`, short: fold.short, left: span.from * perDay, width: (span.to - span.from) * perDay };
    });
    const tags = props.length && plotW
      ? placeGapTags((props.chartFolds ?? []).map((fold) => ({ ...fold, key: fold.start })), plotW / props.length, plotW, (text) => textWidth(text))
      : [];
    return [item, { plotW, bands, tags }];
  })) as Record<P, { plotW: number; bands: { key: string; short: string; left: number; width: number }[]; tags: ReturnType<typeof placeGapTags> }>;
});

/** Each page's numbers, asked for once a render. */
const pageStats = computed(() => Object.fromEntries(props.pages.map((item) => [item, props.stats(item)])) as Record<P, ChartStat[]>);

defineExpose({ go: (index: number, behavior?: ScrollBehavior) => panels.value?.go(index, behavior) });
</script>

<template>
  <section class="card chart-card" :aria-label="label">
    <div class="chead head" data-chart-head>
      <h2 class="section-title panel-title ttl" data-progress-title>{{ title }}</h2>
      <span v-if="$slots.info" class="over"><slot name="info" :page="page" /></span>
      <!-- Moved back in time, the dates stand out, and tapping them comes back to now. -->
      <button
        v-if="period" type="button" class="t-capn period pbtn" :class="{ moved }" :disabled="!moved"
        :aria-label="moved ? `${period}. Back to now` : period" data-range-period @click="emit('now')"
      >{{ period }}</button>
      <!-- In the head, not the swipe track, so they stay put while the pages move. -->
      <slot name="tools" />
      <span class="grow" />
      <!-- A .btn.sm overhangs the line by itself (.chead in main.css). -->
      <slot name="action" />
    </div>

    <Segmented size="compact" label="Chart range" class="full ranges" :class="{ counts: chartFolds }" :model-value="range" :options="[...ranges]" @update:model-value="emit('update:range', $event)" />

    <p v-if="message" class="t-body c2 msg">{{ message }}</p>
    <SwipePanels
      v-else
      ref="panels"
      :count="pages.length"
      :lock-index="lockIndex"
      :start="start"
      :names="[...names]"
      :label="panelsLabel"
      :settings="settings"
      tight
      @change="emit('page', $event)"
      @settings="emit('settings')"
    >
      <div v-for="(item, index) in pages" :key="item" class="ppage" :style="{ '--ycol': `${columnOf(item)}px` }" :data-page="item" role="group" :aria-label="pageLabels?.[index] ?? names[index]" :aria-hidden="item === page ? undefined : 'true'">
        <slot name="top" :page="item" />
        <div :ref="chartRef(item)" class="chartwrap" :class="{ held: held && item === page, folding: chartFolds }" :style="chartFolds ? { paddingTop: `${row}px`, ...foldVars } : undefined" data-progress-chart>
          <template v-if="chartFolds">
            <!-- Under the drawing, so a last value's pill or a line crossing a short gap reads over them. -->
            <div v-if="foldLayout[item].plotW" class="folds" :style="{ top: `${row}px` }" aria-hidden="true">
              <span v-for="band in foldLayout[item].bands" :key="band.key" class="fold" :style="{ left: `${band.left}px`, width: `${band.width}px` }" data-fold />
            </div>
          </template>
          <!-- On every card: the under slot's rows (the diet ribbon, the plan strip) line up with the plot by it. -->
          <div class="plotbox" :ref="watchPlot" aria-hidden="true" />
          <ChartColumnScope :report="reporterOf(item)"><slot name="chart" :page="item" /></ChartColumnScope>
          <template v-if="chartFolds && foldLayout[item].plotW">
            <!-- Each gap's length in its band, read bottom to top as on the strip. -->
            <div class="flens" :style="{ top: `${row}px` }" aria-hidden="true">
              <span v-for="band in foldLayout[item].bands" :key="band.key" class="flen" :style="{ left: `${band.left + band.width / 2}px` }" data-gap-length>{{ band.short }}</span>
            </div>
            <div class="gapdates" aria-hidden="true">
              <span v-for="tag in foldLayout[item].tags" :key="tag.key" class="gdate" :style="{ left: `${tag.left}px`, width: `${tag.width}px` }" data-gap-dates>{{ tag.text }}</span>
            </div>
          </template>
          <template v-if="readout && item === page">
            <span class="xline" :style="{ left: `${readout.x}px` }" aria-hidden="true" />
            <span class="t-capn readout" :style="{ left: `${readout.label}px` }" data-progress-readout>{{ readout.text }}</span>
          </template>
        </div>
        <slot name="under" :page="item" :plot-w="foldLayout[item].plotW" :per-day="foldLayout[item].plotW / Math.max(1, length)" />
        <ProgressStrip v-if="!stripLast" :folds="stripFolds" :shape="strips[item]" :span="stripSpan" :length="length" :offset="offset" :label="period" @move="emit('move', $event)" />
        <div v-if="pageStats[item].length" class="pstats" v-bind="statsAttrs?.(item) ?? {}">
          <component
            :is="stat.line ? 'button' : 'div'" v-for="stat in pageStats[item]" :key="stat.label" class="cell"
            :class="{ sw: stat.line, on: stat.pressed }"
            v-bind="stat.line ? { type: 'button', 'aria-pressed': !!stat.pressed, 'data-line-key': stat.line } : {}"
            @click="stat.line && emit('line', item, stat.line)"
          >
            <span class="t-cap c2 lab"><span v-if="stat.color" class="dot" :style="{ background: stat.color }" aria-hidden="true" /><span class="labt">{{ stat.label }}</span></span>
            <span class="num" data-num>{{ stat.value }}</span>
            <span class="t-capn c2">{{ stat.sub }}</span>
          </component>
        </div>
        <slot name="below" :page="item" />
        <ProgressStrip v-if="stripLast" class="last" :folds="stripFolds" :shape="strips[item]" :span="stripSpan" :length="length" :offset="offset" :label="period" @move="emit('move', $event)" />
      </div>
    </SwipePanels>
  </section>
</template>

<style scoped>
/* No bottom padding: the dot strip ends at the card's edge, with its own 6px below the dots. */
.chart-card { gap: var(--space-m); padding-bottom: 0; min-width: 0; }
/* One line on every page: nothing wraps, and nothing beside the title makes the line taller. */
.head { flex-wrap: nowrap; min-width: 0; }
.ttl { margin: 0; flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* The dates give way first, down to nothing: a minimum here pushes the button out of the card at the largest text sizes. */
.period { flex: 0 1000 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.pbtn { padding: 0 var(--space-s); background: none; border: 0; color: var(--text-tertiary); cursor: pointer; }
.pbtn:disabled { cursor: default; opacity: 1; }
/* Moved back: the dates stand out, and tapping them comes back to now. */
.pbtn.moved { color: var(--text-primary); }
/* The ⓘ's 44px target is centred on the title and overhangs the line, as a .btn.sm does, so it takes no height. */
.over { display: inline-flex; align-items: center; flex: none; margin-block: calc((var(--control-hit) - 1rem) / -2); margin-inline: -10px -12px; }
/* Equal ranges, even when a label is wider; a first range that names its unit ("7 workouts") takes the room its words need. */
.ranges :deep(.seg-btn) { flex: 1 1 0; min-width: 0; }
.ranges.counts :deep(.seg-btn) { min-width: var(--control-hit); }
.ranges.counts :deep(.seg-btn:first-child) { flex: 0 0 auto; padding-inline: var(--space-m); }
.msg { margin: 0; min-height: 200px; display: flex; align-items: center; justify-content: center; }
.ppage { display: flex; flex-direction: column; gap: var(--space-m); min-width: 0; }
/* Stretched to the track, not 100% of it: a track as tall as its tallest page has no height to take 100% of, and a
   shorter page would stop short of the card's bottom. */
.ppage[data-page] { height: auto; align-self: stretch; }
/* At the bottom of a page the card is taller than, too. */
.ppage > .last { margin-top: auto; }
.pstats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cell { display: flex; flex-direction: column; align-items: center; gap: var(--space-2xs); min-width: 0; text-align: center; padding: 0 var(--space-xs); }
.cell + .cell { border-left: 1px solid var(--color-border); }
/* A line's stat is its key and its switch: the whole cell is the target, lit while its line is picked. */
.cell.sw { background: none; border-top: 0; border-right: 0; border-bottom: 0; color: inherit; font: inherit; cursor: pointer; border-radius: 0; padding-block: var(--space-2xs); }
.cell.sw:first-child { border-left: 0; }
.cell.sw.on { background: var(--color-hover); }
.lab { display: inline-flex; align-items: center; justify-content: center; gap: 5px; max-width: 100%; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
/* A long lift name ends in … on one line, so every page's stats stay the same height. */
.lab:has(.dot) .labt { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.num { font-size: min(1rem, 18px); line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; font-variant-numeric: tabular-nums; }
.cell .t-capn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
/* A long press on the chart must not select text or open the callout. Held, it tints so the hold reads. */
.chartwrap { position: relative; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; border-radius: var(--radius-s); transition: background-color .15s; }
.chartwrap.held { background: color-mix(in srgb, var(--color-surface-2) 70%, transparent); }
/* Folded gaps: the bands sit under the drawing (z-index −1 inside the chart), with dashed sides. */
.chartwrap.folding { isolation: isolate; }
.folds, .flens, .plotbox { position: absolute; left: 0; right: var(--ycol); pointer-events: none; }
/* Measures the chart's whole width; each page takes its own column off it. */
.plotbox { right: 0; }
.folds, .flens { height: var(--plot); }
.folds { z-index: -1; }
.plotbox { top: 0; height: 0; }
.fold { position: absolute; top: 0; bottom: 0; background: var(--color-surface); border-inline: 1px dashed color-mix(in srgb, var(--text-tertiary) 60%, transparent); }
.chartwrap.held .fold { background: none; }
.flen { position: absolute; bottom: var(--fold-len-bottom); translate: -50% 0; writing-mode: vertical-rl; rotate: 180deg; padding: 3px 1px; font-size: 10px; line-height: 1; white-space: nowrap; color: var(--text-tertiary); background: var(--color-surface); border-radius: var(--radius-xs); }
/* The row over the plot: each gap's first and last empty day either side of its band. */
.gapdates { position: absolute; top: 0; left: 0; right: 0; height: var(--fold-row); pointer-events: none; }
.gdate { position: absolute; top: var(--fold-tag-inset); height: calc(var(--fold-row) - 2 * var(--fold-tag-inset)); display: grid; place-items: center; font-size: 10.5px; line-height: 1; white-space: nowrap; color: var(--text-secondary); background: var(--color-surface); border-radius: var(--radius-xs); box-shadow: 0 0 0 1px color-mix(in srgb, var(--text-tertiary) 35%, transparent); font-variant-numeric: tabular-nums; }
.xline { position: absolute; top: 0; bottom: 20px; width: 1px; background: var(--text-tertiary); pointer-events: none; }
.readout { position: absolute; top: 2px; padding: 2px var(--space-s); border-radius: var(--radius-pill); background: var(--color-surface-2); color: var(--text-primary); white-space: nowrap; pointer-events: none; font-variant-numeric: tabular-nums; translate: -50% 0; box-shadow: 0 0 0 1px var(--color-border); }
</style>
