<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ChartCard, { type ChartStat } from "./ChartCard.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import LinesChart, { type ChartLine } from "./LinesChart.vue";
import SeriesChart from "./SeriesChart.vue";
import WeekBarsChart from "./WeekBarsChart.vue";
import { ApiError, getTrainingNumbers, type TrainingNumbersResponse } from "../api";
import { followPage, visiblePages } from "../lib/cardPages";
import { dayMonth, diffDays } from "../lib/dates";
import { muscleLabel } from "../lib/exercises";
import { countLength, FOLD, foldForPlot, windowFolds } from "../lib/folds";
import { formatDecimal } from "../lib/format";
import { LINE_COLORS, nextFocus, type Edges } from "../lib/linesChart";
import { MUSCLE_SHAPES, type MuscleView } from "../lib/muscleMap";
import type { StripShape } from "../lib/progressWindow";
import {
  axisText, breakReasons, cardDays, hasData, kgText, liftSeries, lineEdges, linesStats, pageLines, readoutText, seriesStrip, shortName, stripOf,
  TRAINING_INFO, TRAINING_PAGES, TRAINING_TITLES, vo2Series, vo2Stats, weekStrip, weekWords, type CardDay, type TrainingPage,
} from "../lib/trainingCard";
import { NUMBERS, weekStart } from "../lib/trainingNumbers";
import {
  countedLifts, groupWeights, heatOf, lastTrained, liftBests, liftRows, liftWeights, muscleGrid, muscleShares, PHASE_NAMES, phaseRow, phaseRuns,
  share, shownWeek, strengthSeries, strengthSummary, TILE_LABELS, tileBars, toneOf, usualWeeks, weekPeriod, weekTiles, windowChange,
  type Tile, type Tone,
} from "../lib/trainingPages";
import { useChartHold } from "../lib/useChartHold";
import { useChartWindow } from "../lib/useChartWindow";
import { cardPages, pageOrder } from "../state/cardPages";
import { connection } from "../state/connection";
import { profile } from "../state/profile";
import { trainingCard } from "../state/trainingCard";
import { workoutHistory } from "../state/workout";
import { openCardPages, openExercise, openOffline, toastError } from "../ui";

/**
 * Home's Training card (README → Training numbers on Home): Strength (% of your best, by muscle) and This week (the
 * week against your usual, sets per muscle), then the Big three and VO2 max, on the chart card the Progress card uses.
 * Hidden until a workout is done. It loads everything once and slices each window from it. Stretches of 14 days or
 * more with no workout fold, and the ranges count workouts (README → Gaps fold on Home's charts). This week's numbers
 * and grid follow the window: moved back, they're the window's last week.
 */
const props = defineProps<{ selected: string }>();

const rangeKey = "gymbro-home-training-range";
const pageKey = "gymbro-home-training-page";
const tileKey = "gymbro-home-training-tile";
/** Set once a load had workouts, so the card keeps its place while the next load comes. */
const hasKey = "gymbro-home-training-has";
const ranges = ["30d", "90d", "6m", "all"] as const;
type Range = (typeof ranges)[number];
/** Each range counts workouts (a run counts), not calendar days. The keys stay the old ones, so a saved range carries over. */
const rangeLabels: Record<Range, string> = { "30d": "7 workouts", "90d": "30", "6m": "90", all: "All" };
const COUNTS: Partial<Record<Range, number>> = { "30d": 7, "90d": 30, "6m": 90 };

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // It still applies for this visit.
  }
}

const range = ref<Range>((ranges as readonly string[]).includes(read(rangeKey) ?? "") ? (read(rangeKey) as Range) : "90d");
const page = ref<TrainingPage>((TRAINING_PAGES as readonly string[]).includes(read(pageKey) ?? "") ? (read(pageKey) as TrainingPage) : "strength");
const data = ref<TrainingNumbersResponse | null>(null);
const failed = ref(false);
const had = ref(read(hasKey) === "1");
const card = ref<{ go: (index: number, behavior?: ScrollBehavior) => void } | null>(null);
/** The line picked in the Big three's key. */
const focus = ref<string | null>(null);

/** A day the ranges count: a lift or a run. 14 days or more without one fold. */
const trained = (day: CardDay) => Object.keys(day.lifts).length > 0 || !!day.vo2;
const raw = computed(() => (data.value ? cardDays(data.value) : []));
const folded = computed(() => {
  const n = COUNTS[range.value];
  return foldForPlot(raw.value, (day) => !trained(day), (list) => (n ? countLength(list, trained, n, 0) ?? list.length : list.length));
});
const history = computed(() => folded.value.days);
const win = useChartWindow<CardDay>(() => history.value, range, (offset) => countLength(history.value, trained, COUNTS[range.value], offset));
const { pan, span, length, stripSpanDays, stripDays, shownOffset, days, first, last, periodText } = win;
/** All fits the plot, at the 6-month scale (months on the axis) when it's long, else the 30-day one. */
const axisRange = computed(() => (first.value && last.value && diffDays(last.value, first.value) > FOLD.allMonthsOver ? "6m" : "30d"));
const folds = computed(() => windowFolds(folded.value.folds, history.value.length, stripSpanDays.value, length.value, shownOffset.value, days.value.length));
/** Where the window starts in the folded history. */
const winFrom = computed(() => history.value.length - shownOffset.value - days.value.length);
const sliceWindow = <T,>(list: readonly T[]) => list.slice(winFrom.value, winFrom.value + days.value.length);

/** The pages switched on that have something to draw; This week when none has. */
const pages = computed((): TrainingPage[] => {
  const answer = data.value;
  const on = visiblePages(TRAINING_PAGES, cardPages.training, pageOrder.training);
  if (!answer) return on.filter((item) => item === "strength" || item === "week");
  const shown = on.filter((item) => hasData(item, answer));
  return shown.length ? shown : ["week"];
});
const titles = computed(() => pages.value.map((item) => TRAINING_TITLES[item]));
/** Home's week strip is "This week" too, so the page's group says whose week it is. */
const pageLabels = computed(() => pages.value.map((item) => item === "week" ? "Your training week" : TRAINING_TITLES[item]));
const start = computed(() => followPage(page.value, pages.value));
/**
 * The card is as tall as Strength, the tallest page; This week without it. At the largest text size This week's
 * tiles and grid outgrow it, so the card takes its tallest page instead (-1).
 */
const largest = document.documentElement.classList.contains("dt-xl");
const lockIndex = computed(() => largest ? -1 : Math.max(0, pages.value.indexOf(pages.value.includes("strength") ? "strength" : "week")));
watch(pages, async (next) => {
  const target = followPage(page.value, next);
  await nextTick();
  card.value?.go(target, "auto");
});

let requestId = 0;
async function load() {
  const id = ++requestId;
  failed.value = false;
  try {
    // Everything: a count range (and the gaps folded out of it) can reach back more than a year.
    const next = await getTrainingNumbers("all");
    if (id !== requestId) return;
    data.value = next;
    trainingCard.data = next;
    had.value = next.earliest != null;
    write(hasKey, had.value ? "1" : null);
  } catch (error) {
    if (id !== requestId) return;
    failed.value = data.value == null;
    if (error instanceof ApiError) toastError(error.message);
  }
}
onMounted(() => { void load(); });
// A workout saved, edited or deleted reloads the history; a weigh-in moves the trend weight body-weight moves use,
// and a target change the diet phases.
watch(() => workoutHistory.rows, () => { void load(); });
// A line picked in the pages sheet.
watch(() => trainingCard.saved, () => { void load(); });
watch(() => `${profile.weight?.latestDate ?? ""}:${profile.weight?.trendKg ?? ""}:${profile.targets?.effectiveDate ?? ""}:${profile.targets?.kcal ?? ""}`, () => { void load(); });

function pickRange(value: string) {
  if (value === range.value || !(ranges as readonly string[]).includes(value)) return;
  win.setRange(value);
  write(rangeKey, value);
}
function onPage(index: number) {
  page.value = pages.value[index] ?? "strength";
  write(pageKey, page.value);
}

const dates = computed(() => days.value.map((day) => day.date));
const today = computed(() => data.value?.to ?? "");
const names = computed(() => data.value?.names ?? {});

// ---- Strength ----
const liftMuscles = computed(() => data.value?.muscles ?? {});
const counted = computed(() => (data.value ? countedLifts(data.value) : []));
const bests = computed(() => liftBests(raw.value));
/** The muscle picked on the map; none is all of them. */
const picked = ref<string | null>(null);
const weights = computed(() => liftWeights(picked.value, counted.value, liftMuscles.value));
/** The whole history's line, then the window's slice of it: a day reads the same wherever the window sits. */
const fullStrength = computed(() => strengthSeries(history.value, weights.value, bests.value));
const strengthByDate = computed(() => new Map(fullStrength.value.map((day) => [day.date, day])));
const strength = computed(() => sliceWindow(fullStrength.value));
const strengthEdges = computed((): Edges => lineEdges(
  history.value, winFrom.value, days.value.length,
  (list) => list.map((day) => strengthByDate.value.get(day.date) ?? { date: day.date, value: null }),
  (day) => Object.keys(weights.value).some((id) => !!day.lifts[id]),
));
/** All muscles' line, for the diet row whichever muscle is picked. */
const allStrength = computed(() => (picked.value ? strengthSeries(history.value, liftWeights(null, counted.value, liftMuscles.value), bests.value) : fullStrength.value));

const mapMuscles = [...new Set(Object.values(MUSCLE_SHAPES).flat().flatMap((shape) => (shape.muscle ? [shape.muscle] : [])))];
const muscleNow = computed(() => muscleShares(raw.value, mapMuscles, counted.value, liftMuscles.value, bests.value, today.value));
const FILLS: Record<Tone, string> = {
  t4: "var(--color-hit)",
  t3: "color-mix(in srgb, var(--color-hit) 72%, var(--color-border))",
  t2: "color-mix(in srgb, var(--color-hit) 45%, var(--color-border))",
  t1: "color-mix(in srgb, var(--color-hit) 22%, var(--color-border))",
  idle: "var(--muscle-idle)",
};
const tappable = (id: string | null) => !!id && muscleNow.value[id] != null;
function paint(id: string | null) {
  const on = !!id && picked.value === id;
  return {
    fill: id ? FILLS[toneOf(muscleNow.value[id] ?? null)] : "var(--muscle-rest)",
    stroke: on ? "var(--text-primary)" : "none",
    strokeWidth: on ? "2.2" : "0",
    paintOrder: "stroke",
    cursor: tappable(id) ? "pointer" : "default",
  };
}
function tapMuscle(id: string | null, event: Event) {
  event.stopPropagation();
  picked.value = !id || !tappable(id) || picked.value === id ? null : id;
}
const views: MuscleView[] = ["front", "back"];

const thisWeek = computed(() => (today.value ? data.value?.weeks.find((week) => week.start === weekStart(today.value)) ?? null : null));
const summary = computed(() => strengthSummary({
  window: strength.value,
  full: fullStrength.value,
  muscle: picked.value,
  week: thisWeek.value,
  lastTrained: picked.value ? lastTrained(raw.value, picked.value, liftMuscles.value) : null,
  today: today.value,
  gap: folded.value.folds.at(-1) ?? null,
}));
const groups = computed(() => {
  const change = (muscles: readonly string[]) => windowChange(sliceWindow(strengthSeries(history.value, groupWeights(muscles, counted.value, liftMuscles.value), bests.value)));
  const { push, pull, legs } = NUMBERS.card.strength.groups;
  return { push: change(push), pull: change(pull), legs: change(legs), upper: change([...push, ...pull]) };
});
const diet = computed(() => phaseRow(allStrength.value, data.value?.phases ?? []));
const lifts = computed(() => (picked.value ? liftRows(weights.value, raw.value, bests.value, names.value) : []));
const pctText = (value: number) => share(value);
const pctAxis = (value: number) => String(Math.round(value));

// ---- This week ----
const tile = ref<Tile>((Object.keys(TILE_LABELS) as Tile[]).includes(read(tileKey) as Tile) ? (read(tileKey) as Tile) : "sets");
function pickTile(item: Tile) {
  tile.value = item;
  write(tileKey, item);
}
const shown = computed(() => (last.value ? shownWeek(last.value) : today.value ? weekStart(today.value) : ""));
const bars = computed(() => tileBars(data.value?.weeks ?? [], first.value, last.value, today.value));
const tiles = computed(() => weekTiles(bars.value, shown.value, folds.value.chart));
const usualCount = computed(() => usualWeeks("sets", bars.value.sets, shown.value, folds.value.chart).length);
const grid = computed(() => muscleGrid(data.value?.weeks ?? [], shown.value, folded.value.folds));
const gridTemplate = computed(() => grid.value.cols.map((col) => (col.kind === "gap" ? "14px" : "minmax(0, 1fr)")).join(" "));
const tileAxis = (value: number) => axisText(tile.value, value);

// ---- Big three and VO2 max ----
const lines = computed(() => (data.value ? pageLines(data.value) : []));
const bigThreeLines = computed((): ChartLine[] => {
  // A line keeps its pick's colour, the one beside it in the pages sheet, even when a pick before it has no line here.
  const picks = data.value?.bigThree ?? [];
  return lines.value.map((id) => ({
    id,
    color: LINE_COLORS[picks.indexOf(id)],
    name: shortName(names.value[id] ?? id),
    days: liftSeries(days.value, id),
    edges: lineEdges(history.value, winFrom.value, days.value.length, (list) => liftSeries(list, id), (day) => !!day.lifts[id]),
  }));
});
const vo2 = computed(() => vo2Series(days.value));
const vo2Edges = computed(() => lineEdges(history.value, winFrom.value, days.value.length, vo2Series, (day) => !!day.vo2));
/** Why VO2 max is blank or wide, and each big-three lift's last day. */
const reasons = computed(() => (data.value ? breakReasons(data.value) : null));
const bigThreeText = (value: number) => kgText(value).replace(" kg", "");
const vo2Text = (value: number) => formatDecimal(value, 1);
const vo2Axis = (value: number) => String(Math.round(value));

// ---- The card's parts ----
const strips = computed(() => Object.fromEntries(pages.value.map((item): [TrainingPage, StripShape] => {
  const list = stripDays.value;
  const stripDates = list.map((day) => day.date);
  if (item === "strength") return [item, seriesStrip(stripDates, stripDates.map((date) => strengthByDate.value.get(date) ?? { value: null }))];
  if (item === "week") return [item, weekStrip(tile.value, stripDates, data.value?.weeks ?? [], undefined, undefined, folds.value.strip)];
  return [item, stripOf(item, list, lines.value)];
})) as Record<TrainingPage, StripShape>);

function statsOf(item: TrainingPage): ChartStat[] {
  if (item === "bigThree") {
    const picks = data.value?.bigThree ?? [];
    const stats = linesStats(picks, days.value, names.value, focus.value, LINE_COLORS);
    // At now, a lift with nothing here says when it was last done.
    const last = reasons.value?.lifts ?? {};
    if (shownOffset.value > 0) return stats;
    return stats.map((stat, index) => (stat.sub === "none here" && last[picks[index]] ? { ...stat, sub: last[picks[index]] } : stat));
  }
  if (item === "vo2") {
    const stats = vo2Stats(days.value);
    // At now, a blank or wide number says why under it.
    const reason = shownOffset.value === 0 ? reasons.value?.vo2 : null;
    return reason ? stats.map((stat, index) => (index === 0 ? { ...stat, sub: reason.short } : stat)) : stats;
  }
  // Strength and This week have their own rows under the strip.
  return [];
}

const { held, readout, chartRef, end: endHold } = useChartHold(
  win,
  (item, index) => {
    const day = days.value[index];
    if (!day) return null;
    const kind = item as TrainingPage;
    if (kind === "strength") {
      const value = strength.value[index]?.value;
      return { date: day.date, text: value == null ? `${dayMonth(day.date)} · no workout` : `${dayMonth(day.date)} · ${formatDecimal(value, 1)}% of best` };
    }
    if (kind === "week") {
      const bar = bars.value[tile.value].find((row) => row.start === weekStart(day.date));
      return { date: day.date, text: bar ? `Week of ${dayMonth(bar.start)} · ${weekWords(tile.value, bar.value)}` : `${dayMonth(day.date)} · no workouts` };
    }
    return { date: day.date, text: readoutText(kind, day, names.value, kind === "bigThree" ? lines.value : []) };
  },
  // All fits the plot, so it holds too.
  () => true,
);

const message = computed(() => {
  if (!data.value && !failed.value) return "Loading training…";
  if (failed.value && !data.value) return connection.offline ? "Training numbers aren't on this phone yet. They load when you're back online." : "Training numbers couldn't be loaded.";
  return null;
});
/** Shown once a workout is done, or while the first load of a phone that had them comes. */
const visible = computed(() => (data.value ? data.value.earliest != null : had.value));
const title = computed(() => (page.value === "week" && shownOffset.value > 0 && shown.value ? `Week of ${dayMonth(shown.value)}` : TRAINING_TITLES[page.value]));
const period = computed(() => (page.value === "week" && shown.value ? weekPeriod(shown.value, usualCount.value) : periodText.value));

onBeforeUnmount(() => {
  endHold();
  win.stop();
});
</script>

<template>
  <ChartCard
    v-if="visible"
    ref="card"
    class="home-training"
    label="Training numbers"
    :title="title"
    :period="period"
    :moved="shownOffset > 0"
    :ranges="ranges.map((item) => ({ value: item, label: rangeLabels[item] }))"
    :range="range"
    :pages="pages"
    :names="titles"
    :page-labels="pageLabels"
    :page="page"
    :start="start"
    :message="message"
    :lock-index="lockIndex"
    panels-label="Training charts"
    settings="Choose training pages"
    :strips="strips"
    :strip-span="stripSpanDays"
    :length="length"
    :offset="shownOffset"
    :stats="statsOf"
    :stats-attrs="() => ({ 'data-training-stats': '' })"
    :held="held"
    :readout="readout"
    :chart-ref="chartRef"
    :chart-folds="folds.chart"
    :strip-folds="folds.strip"
    :fold-row="folded.folds.length > 0"
    data-home-training
    @update:range="pickRange"
    @now="win.backToNow"
    @page="onPage"
    @move="win.moveTo"
    @settings="openCardPages('training')"
    @line="(item, id) => { if (item === 'bigThree') focus = nextFocus(focus, id); }"
  >
    <template #tools>
      <button v-if="connection.offline" type="button" class="offc c2" aria-label="Offline: these numbers are from the last time you were online" @click="openOffline">
        <Icon name="cloud-off" :size="16" />
      </button>
    </template>
    <template #info="{ page: item }">
      <InfoTip :label="`About ${TRAINING_TITLES[item]}`">{{ TRAINING_INFO[item] }}</InfoTip>
    </template>

    <template #top="{ page: item }">
      <!-- A tap on a muscle picks it; anywhere else here is all of them. -->
      <div v-if="item === 'strength'" class="row stop" data-strength-top @click="picked = null">
        <div class="map row" role="group" aria-label="Pick a muscle" data-strength-map>
          <svg v-for="view in views" :key="view" viewBox="0 0 100 210" :data-muscle-view="view" @click="tapMuscle(null, $event)">
            <template v-for="(shape, index) in MUSCLE_SHAPES[view]" :key="index">
              <path :d="shape.d" :data-muscle="shape.muscle ?? undefined" :style="paint(shape.muscle)" @click="tapMuscle(shape.muscle, $event)" />
              <path v-if="shape.mirror" :d="shape.d" transform="matrix(-1 0 0 1 100 0)" :style="paint(shape.muscle)" @click="tapMuscle(shape.muscle, $event)" />
            </template>
          </svg>
        </div>
        <div class="col grow sum" data-strength-summary>
          <span class="t-capn c2 who" data-strength-who>{{ picked ? muscleLabel(picked) : "All muscles · tap one" }}</span>
          <span class="big tnum" data-num>{{ summary.now == null ? "–" : share(summary.now) }}</span>
          <span class="t-capn c2">of your best{{ summary.best ? ` (${summary.best})` : "" }}</span>
          <span class="t-capn tnum chg">{{ summary.change >= 0 ? "▲" : "▼" }} {{ formatDecimal(Math.abs(summary.change), 1) }}% in these dates</span>
          <span class="t-capn c2 note">{{ summary.note }}</span>
          <span class="key row" aria-hidden="true">
            <i class="t1" /><i class="t2" /><i class="t3" /><i class="t4" />
            <span class="t-capn c3">→ at your best</span>
          </span>
        </div>
      </div>
      <div v-else-if="item === 'week'" class="tiles" data-week-tiles>
        <button v-for="row in tiles" :key="row.tile" type="button" class="tile col" :aria-pressed="tile === row.tile" :data-tile="row.tile" @click="pickTile(row.tile)">
          <span class="t-capn c2">{{ row.label }}</span>
          <span class="tval tnum" data-num>{{ row.value }}</span>
          <span class="t-capn c2 tnum tus"><span v-if="row.trend !== 'same'" aria-hidden="true">{{ row.trend === "up" ? "▲" : "▼" }} </span>{{ row.sub }}</span>
        </button>
      </div>
    </template>

    <template #chart="{ page: item }">
      <SeriesChart
        v-if="item === 'strength'"
        v-model:pan="pan"
        :days="strength"
        :folds="folds.lines"
        :edges="strengthEdges"
        :range="axisRange"
        :title="picked ? `${muscleLabel(picked)} strength` : 'Strength'"
        :selected="readout?.date ?? ''"
        :format="pctText"
        :axis="pctAxis"
        empty="Not enough workouts in these dates."
        @span="span = $event"
      />
      <WeekBarsChart
        v-else-if="item === 'week'"
        v-model:pan="pan"
        :dates="dates"
        :bars="bars[tile]"
        :folds="folds.chart"
        :range="axisRange"
        :title="TILE_LABELS[tile]"
        :selected="readout?.date ?? props.selected"
        :axis="tileAxis"
        empty="No workouts in these dates."
        @span="span = $event"
      />
      <LinesChart
        v-else-if="item === 'bigThree'"
        v-model:pan="pan"
        :focus="focus"
        :lines="bigThreeLines"
        :folds="folds.lines"
        :range="axisRange"
        :title="TRAINING_TITLES[item]"
        :selected="readout?.date ?? ''"
        :format="bigThreeText"
        :axis="bigThreeText"
        empty="None of these lifts in these dates."
        @span="span = $event"
      />
      <SeriesChart
        v-else
        v-model:pan="pan"
        :days="vo2"
        :folds="folds.lines"
        :edges="vo2Edges"
        :range="axisRange"
        :title="TRAINING_TITLES[item]"
        :selected="readout?.date ?? ''"
        :format="vo2Text"
        :axis="vo2Axis"
        :empty="shownOffset === 0 && reasons?.vo2 ? `${reasons.vo2.long.join('. ')}.` : 'No run of 1.5 km or more in these dates.'"
        @span="span = $event"
      />
    </template>

    <!-- The diet phases from your targets, lined up with the plot's days. -->
    <template #under="{ page: item, perDay }">
      <div v-if="item === 'strength'" class="phases" aria-label="Diet phases" data-phases>
        <span
          v-for="(run, index) in phaseRuns(dates, data?.phases ?? [], perDay)" :key="index" class="phase t-capn" :class="run.kind"
          :style="{ left: `${run.left}px`, width: `${Math.max(0, run.width - 2)}px` }" :data-phase="run.kind"
        >{{ run.width > 44 ? PHASE_NAMES[run.kind] : "" }}</span>
      </div>
    </template>

    <template #below="{ page: item }">
      <div v-if="item === 'strength'" class="col rows" data-strength-rows>
        <template v-if="!picked">
          <div class="srow row"><span class="t-label grow">Push · Pull · Legs</span><span class="t-label tnum">{{ groups.push }} · {{ groups.pull }} · {{ groups.legs }}</span></div>
          <div class="srow row" data-diet-row><span class="t-label grow ell">{{ diet.label }}</span><span class="t-label tnum">{{ diet.value }}</span></div>
          <div class="srow row"><span class="t-label grow">Upper · Lower</span><span class="t-label tnum">{{ groups.upper }} · {{ groups.legs }}</span></div>
        </template>
        <template v-else>
          <!-- Always three rows, so picking a muscle with fewer lifts doesn't move what's under it. -->
          <div v-for="index in 3" :key="index" class="srow row">
            <button v-if="lifts[index - 1]" type="button" class="row lift grow" :data-lift-row="lifts[index - 1].id" @click.stop="openExercise(lifts[index - 1].id)">
              <span class="col grow lname"><span class="t-label ell">{{ lifts[index - 1].name }}</span><span class="t-capn c2">{{ lifts[index - 1].sub }}</span></span>
              <span class="t-label tnum">{{ lifts[index - 1].share }}</span>
              <Icon name="right" :size="16" class="c3" />
            </button>
          </div>
        </template>
      </div>
      <div v-else-if="item === 'week'" class="col area" data-muscle-grid>
        <div class="row ghead">
          <span class="t-capn c2 grow">Sets per muscle · {{ grid.cols.length > 1 ? `${NUMBERS.card.week.gridWeeks} weeks` : "this week" }}</span>
          <span class="t-capn c3 days">days</span>
        </div>
        <div v-for="row in grid.rows" :key="row.name" class="grow-row row" :data-grid-row="row.name">
          <span class="t-capn gname">{{ row.name }}</span>
          <span class="cells" :style="{ gridTemplateColumns: gridTemplate }">
            <template v-for="(sets, index) in row.cells" :key="index">
              <i v-if="sets != null" :class="heatOf(sets)" :title="`${sets} sets`" />
              <i v-else class="gapcell" />
            </template>
          </span>
          <span class="t-capn tnum days" :class="row.days >= NUMBERS.card.week.trainedDays ? '' : 'c3'">{{ row.days }}×</span>
        </div>
        <div class="row gfoot">
          <span class="gname" />
          <span class="cells labels" :style="{ gridTemplateColumns: gridTemplate }">
            <span v-for="(col, index) in grid.cols" :key="index" class="t-capn c3">{{ col.kind === "gap" ? col.short : index === 0 || index === grid.cols.length - 1 ? dayMonth(col.start) : "" }}</span>
          </span>
          <span class="days" />
        </div>
      </div>
    </template>
  </ChartCard>
</template>

<style scoped>
/* A 44px target that takes no more room in the head than the 16px icon. */
.offc { display: inline-grid; place-items: center; flex: none; width: 44px; height: 44px; margin: -14px -12px -14px -10px; border-radius: 50%; background: none; border: 0; color: var(--text-secondary); cursor: pointer; }
.ell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Strength: the map, its summary, the phases under the chart, three rows. */
.stop { gap: var(--space-m); align-items: center; flex-wrap: nowrap; }
.map { gap: var(--space-xs); flex: none; }
.map svg { height: var(--muscle-map-height); aspect-ratio: 100 / 210; display: block; }
.map path { transition: fill 0.15s; }
.sum { gap: 2px; min-width: 0; }
.who { min-height: 1.3em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.big { font-size: 2rem; line-height: 1.1; font-weight: 650; }
.chg { color: var(--color-hit); }
/* Two lines kept, so a note that's shorter or none doesn't move the key. */
.note { min-height: 2.6em; }
.key { gap: 3px; align-items: center; margin-top: var(--space-2xs); }
.key i { width: 14px; height: 8px; border-radius: 2px; display: block; }
.key span { margin-left: 4px; }
.t1 { background: color-mix(in srgb, var(--color-hit) 22%, var(--color-border)); }
.t2 { background: color-mix(in srgb, var(--color-hit) 45%, var(--color-border)); }
.t3 { background: color-mix(in srgb, var(--color-hit) 72%, var(--color-border)); }
.t4 { background: var(--color-hit); }
/* Lined up with the plot: the chart less its y labels' column. */
.phases { position: relative; height: 16px; margin-top: calc(-1 * var(--space-xs)); margin-right: var(--ycol, 34px); }
.phase { position: absolute; top: 0; height: 16px; line-height: 16px; padding-left: 4px; border-radius: 3px; font-size: 10px; background: var(--color-track); color: var(--text-secondary); overflow: hidden; white-space: nowrap; }
.phase.cut { background: color-mix(in srgb, var(--color-hit) 18%, var(--color-track)); }
.phase.bulk { background: color-mix(in srgb, var(--color-action) 22%, var(--color-track)); }
.rows { gap: 0; }
.srow { min-height: var(--control-hit); gap: var(--space-s); align-items: center; flex-wrap: nowrap; border-top: 1px solid var(--color-border); }
.lift { gap: var(--space-s); align-items: center; flex-wrap: nowrap; min-height: var(--control-hit); min-width: 0; padding: 0; background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lname { gap: 0; min-width: 0; }

/* This week: six tiles, the grid. */
.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-xs); }
.tile {
  gap: 0; align-items: flex-start; text-align: left; min-height: 64px; padding: var(--space-xs) var(--space-s);
  background: var(--color-surface-2); border: 1px solid transparent; border-radius: var(--radius-m, 12px); color: inherit; font: inherit; min-width: 0; cursor: pointer;
}
.tile[aria-pressed="true"] { border-color: var(--color-action); }
.tval { font-size: 1.15rem; font-weight: 650; line-height: 1.3; white-space: nowrap; }
.tus { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.area { gap: 3px; }
.ghead { align-items: baseline; gap: var(--space-s); margin-bottom: 2px; }
.grow-row { align-items: center; gap: var(--space-s); flex-wrap: nowrap; }
.gname { width: 72px; flex: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cells { flex: 1; display: grid; gap: 3px; min-width: 0; }
.cells i { height: 13px; border-radius: 3px; display: block; }
.cells i.gapcell { border-inline: 1px dashed color-mix(in srgb, var(--text-tertiary) 60%, transparent); border-radius: 0; height: 17px; margin-block: -2px; }
.cells.labels span { white-space: nowrap; overflow: visible; font-size: 10px; text-align: center; }
.days { width: 26px; flex: none; text-align: right; }
.h0 { background: var(--color-track); }
.h1 { background: color-mix(in srgb, var(--color-hit) 25%, var(--color-track)); }
.h2 { background: color-mix(in srgb, var(--color-hit) 50%, var(--color-track)); }
.h3 { background: color-mix(in srgb, var(--color-hit) 75%, var(--color-track)); }
.h4 { background: var(--color-hit); }

/* The largest text size: two tiles a row, names and days that grow with the text, and the rows' room kept for a
   muscle's two-line lift rows, so picking one doesn't move what's under it. */
html.dt-xl .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
html.dt-xl .gname { width: 4.5rem; }
html.dt-xl .days { width: 1.6rem; }
html.dt-xl .rows { min-height: calc(3 * 2.6rem); }
html.dt-xl .lift, html.dt-xl .srow { flex-wrap: nowrap; }
</style>
