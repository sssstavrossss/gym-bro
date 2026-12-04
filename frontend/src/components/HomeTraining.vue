<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ChartCard, { type ChartStat } from "./ChartCard.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import LinesChart, { type ChartLine } from "./LinesChart.vue";
import SeriesChart from "./SeriesChart.vue";
import WeekBarsChart from "./WeekBarsChart.vue";
import { ApiError, getTrainingNumbers, type CardWeek, type TrainingNumbersResponse } from "../api";
import { followPage, visiblePages } from "../lib/cardPages";
import { formatDecimal } from "../lib/format";
import { LINE_COLORS, nextFocus } from "../lib/linesChart";
import type { StripShape } from "../lib/progressWindow";
import {
  axisText, cardDays, hasData, isWeekPage, kgText, liftSeries, lineStats, linesStats, pageLines, pct, percentSeries, readoutText,
  relativeSeries, shortName, strengthIndex, stripOf, TRAINING_INFO, TRAINING_PAGES, TRAINING_TITLES, vo2Series, weekBars, weekStats,
  type CardDay, type TrainingPage, type WeekPage,
} from "../lib/trainingCard";
import { weekStart } from "../lib/trainingNumbers";
import { useChartHold } from "../lib/useChartHold";
import { useChartWindow } from "../lib/useChartWindow";
import { WINDOW_DAYS } from "../lib/progressCard";
import { cardPages, pageOrder } from "../state/cardPages";
import { connection } from "../state/connection";
import { profile } from "../state/profile";
import { trainingCard } from "../state/trainingCard";
import { workoutHistory } from "../state/workout";
import { openCardPages, openOffline, toastError } from "../ui";

/**
 * Home's Training numbers card (README → Training numbers on Home): the weeks' workouts and the strength and cardio
 * charts, on the chart card the Progress card uses. Hidden until a workout is done. It loads a year (or everything on
 * All) once and slices each window from it; the Strength Index and the % lines are worked out for the window.
 */
const props = defineProps<{ selected: string }>();

const rangeKey = "gymbro-home-training-range";
const pageKey = "gymbro-home-training-page";
/** Set once a load had workouts, so the card keeps its place while the next load comes. */
const hasKey = "gymbro-home-training-has";
const ranges = ["30d", "90d", "6m", "all"] as const;
type Range = (typeof ranges)[number];
const rangeLabels: Record<Range, string> = { "30d": "30d", "90d": "90d", "6m": "6m", all: "All" };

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
const page = ref<TrainingPage>((TRAINING_PAGES as readonly string[]).includes(read(pageKey) ?? "") ? (read(pageKey) as TrainingPage) : "workouts");
const data = ref<TrainingNumbersResponse | null>(null);
const failed = ref(false);
const had = ref(read(hasKey) === "1");
const card = ref<{ go: (index: number, behavior?: ScrollBehavior) => void } | null>(null);
/** The line picked in a lines page's key, by page. */
const focus = ref<Record<"bigThree" | "lifts", string | null>>({ bigThree: null, lifts: null });

const history = computed(() => (data.value ? cardDays(data.value) : []));
const win = useChartWindow<CardDay>(() => history.value, range);
const { pan, span, length, stripSpanDays, stripDays, shownOffset, days, first, last, periodText } = win;

/** The pages switched on that have something to draw; Workouts always. */
const pages = computed(() => {
  const answer = data.value;
  const on = visiblePages(TRAINING_PAGES, cardPages.training, pageOrder.training);
  return answer ? on.filter((item) => hasData(item, answer)) : on.filter((item) => item === "workouts");
});
const titles = computed(() => pages.value.map((item) => TRAINING_TITLES[item]));
const start = computed(() => followPage(page.value, pages.value));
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
    const next = await getTrainingNumbers(range.value === "all" ? "all" : "1y");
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
// A workout saved, edited or deleted reloads the history; a weigh-in moves the trend weight body-weight moves and
// Strength for your weight use.
watch(() => workoutHistory.rows, () => { void load(); });
// A line picked in the pages sheet.
watch(() => trainingCard.saved, () => { void load(); });
watch(() => `${profile.weight?.latestDate ?? ""}:${profile.weight?.trendKg ?? ""}`, () => { void load(); });

const partial = computed(() => {
  const loaded = data.value;
  return !!loaded && loaded.range !== "all" && loaded.earliest != null && loaded.from > loaded.earliest;
});
function pickRange(value: string) {
  if (value === range.value || !(ranges as readonly string[]).includes(value)) return;
  win.setRange(value);
  write(rangeKey, value);
  if (value === "all" && partial.value) void load();
}
function onPage(index: number) {
  page.value = pages.value[index] ?? "workouts";
  write(pageKey, page.value);
}

const dates = computed(() => days.value.map((day) => day.date));
const today = computed(() => data.value?.to ?? "");
const names = computed(() => data.value?.names ?? {});
const lines = computed(() => ({
  bigThree: data.value ? pageLines("bigThree", data.value) : [],
  lifts: data.value ? pageLines("lifts", data.value) : [],
}));
const bars = computed(() => {
  const weeks = data.value?.weeks ?? [];
  return Object.fromEntries((["workouts", "cardio", "records", "sets", "volume", "time"] as WeekPage[])
    .map((item) => [item, weekBars(item, weeks, first.value, last.value, today.value)])) as Record<WeekPage, ReturnType<typeof weekBars>>;
});
const series = computed(() => ({
  index: strengthIndex(days.value),
  relative: relativeSeries(days.value),
  vo2: vo2Series(days.value),
}));
function linesOf(item: "bigThree" | "lifts"): ChartLine[] {
  // A line keeps its pick's colour, the one beside it in the pages sheet, even when a pick before it has no line here.
  const picks = (item === "bigThree" ? data.value?.bigThree : data.value?.picks) ?? [];
  return lines.value[item].map((id) => ({
    id,
    color: LINE_COLORS[picks.indexOf(id)],
    name: shortName(names.value[id] ?? id),
    days: item === "bigThree" ? liftSeries(days.value, id) : percentSeries(days.value, id),
  }));
}
// Worked out once per window, not on every render: a page turning mid-swipe re-renders the card, and fresh lines or
// functions here would make every chart work its drawing out again.
const chartLines = computed(() => ({ bigThree: linesOf("bigThree"), lifts: linesOf("lifts") }));
const axes = Object.fromEntries(TRAINING_PAGES.map((item) => [
  item,
  (value: number) => (item === "vo2" ? String(Math.round(value)) : axisText(item, value)),
])) as Record<TrainingPage, (value: number) => string>;
const bigThreeText = (value: number) => kgText(value).replace(" kg", "");

const strips = computed(() => Object.fromEntries(pages.value.map((item): [TrainingPage, StripShape] => [
  item,
  stripOf(item, stripDays.value, data.value?.weeks ?? [], item === "bigThree" || item === "lifts" ? lines.value[item] : []),
])) as Record<TrainingPage, StripShape>);

function statsOf(item: TrainingPage): ChartStat[] {
  if (isWeekPage(item)) return weekStats(item, bars.value[item], data.value?.run ?? null, shownOffset.value === 0);
  if (item === "bigThree" || item === "lifts") {
    const picks = (item === "bigThree" ? data.value?.bigThree : data.value?.picks) ?? [];
    return linesStats(item, picks, days.value, names.value, focus.value[item], LINE_COLORS);
  }
  return lineStats(item, days.value, series.value[item]);
}
/** Every page's numbers, kept until the window, the data or a picked line changes. */
const allStats = computed(() => Object.fromEntries(pages.value.map((item) => [item, statsOf(item)])) as Partial<Record<TrainingPage, ChartStat[]>>);
const statsFor = (item: TrainingPage) => allStats.value[item] ?? statsOf(item);

const weekOf = (date: string): CardWeek | null => data.value?.weeks.find((week) => week.start === weekStart(date)) ?? null;
const { held, readout, chartRef, end: endHold } = useChartHold(
  win,
  (item, index) => {
    const day = days.value[index];
    if (!day) return null;
    const kind = item as TrainingPage;
    const ids = kind === "bigThree" || kind === "lifts" ? lines.value[kind] : [];
    return { date: day.date, text: readoutText(kind, day, isWeekPage(kind) ? weekOf(day.date) : null, names.value, ids) };
  },
  () => range.value !== "all" || days.value.length <= WINDOW_DAYS,
);

const message = computed(() => {
  if (!data.value && !failed.value) return "Loading training…";
  if (failed.value && !data.value) return connection.offline ? "Training numbers aren't on this phone yet. They load when you're back online." : "Training numbers couldn't be loaded.";
  return null;
});
/** Shown once a workout is done, or while the first load of a phone that had them comes. */
const visible = computed(() => (data.value ? data.value.earliest != null : had.value));

onBeforeUnmount(() => {
  endHold();
  win.stop();
});

const percent = (value: number) => pct(value);
const vo2Text = (value: number) => formatDecimal(value, 1);
</script>

<template>
  <ChartCard
    v-if="visible"
    ref="card"
    class="home-training"
    label="Training numbers"
    :title="TRAINING_TITLES[page]"
    :period="periodText"
    :moved="shownOffset > 0"
    :ranges="ranges.map((item) => ({ value: item, label: rangeLabels[item] }))"
    :range="range"
    :pages="pages"
    :names="titles"
    :page="page"
    :start="start"
    :message="message"
    :lock-index="pages.indexOf('workouts')"
    panels-label="Training charts"
    settings="Choose training pages"
    :strips="strips"
    :strip-span="stripSpanDays"
    :length="length"
    :offset="shownOffset"
    :stats="statsFor"
    :stats-attrs="() => ({ 'data-training-stats': '' })"
    :held="held"
    :readout="readout"
    :chart-ref="chartRef"
    data-home-training
    @update:range="pickRange"
    @now="win.backToNow"
    @page="onPage"
    @move="win.moveTo"
    @settings="openCardPages('training')"
    @line="(item, id) => { if (item === 'bigThree' || item === 'lifts') focus[item] = nextFocus(focus[item], id); }"
  >
    <template #tools>
      <button v-if="connection.offline" type="button" class="offc c2" aria-label="Offline: these numbers are from the last time you were online" @click="openOffline">
        <Icon name="cloud-off" :size="16" />
      </button>
    </template>
    <template #info="{ page: item }">
      <InfoTip :label="`About ${TRAINING_TITLES[item]}`">{{ TRAINING_INFO[item] }}</InfoTip>
    </template>
    <template #chart="{ page: item }">
      <WeekBarsChart
        v-if="isWeekPage(item)"
        v-model:pan="pan"
        :dates="dates"
        :bars="bars[item]"
        :range="range"
        :title="TRAINING_TITLES[item]"
        :selected="readout?.date ?? props.selected"
        :axis="axes[item]"
        empty="No workouts in these dates."
        @span="span = $event"
      />
      <LinesChart
        v-else-if="item === 'bigThree' || item === 'lifts'"
        v-model:pan="pan"
        :focus="focus[item]"
        :lines="chartLines[item]"
        :range="range"
        :title="TRAINING_TITLES[item]"
        :selected="readout?.date ?? ''"
        :format="item === 'bigThree' ? bigThreeText : percent"
        :axis="axes[item]"
        empty="None of these lifts in these dates."
        @span="span = $event"
      />
      <SeriesChart
        v-else
        v-model:pan="pan"
        :days="series[item]"
        :range="range"
        :title="TRAINING_TITLES[item]"
        :selected="readout?.date ?? ''"
        :format="item === 'vo2' ? vo2Text : percent"
        :axis="axes[item]"
        :empty="item === 'vo2' ? 'No run of 1.5 km or more in these dates.' : 'Not enough workouts in these dates.'"
        @span="span = $event"
      />
    </template>
  </ChartCard>
</template>

<style scoped>
/* A 44px target that takes no more room in the head than the 16px icon. */
.offc { display: inline-grid; place-items: center; flex: none; width: 44px; height: 44px; margin: -14px -12px -14px -10px; border-radius: 50%; background: none; border: 0; color: var(--text-secondary); cursor: pointer; }
</style>
