<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ChartCard, { type ChartStat } from "./ChartCard.vue";
import Icon from "./Icon.vue";
import ProgressChart from "./ProgressChart.vue";
import { ApiError, getProgress, getProgressWeek, type ProgressDay, type ProgressResponse } from "../api";
import { followPage, visiblePages } from "../lib/cardPages";
import { dayMonth, diffDays } from "../lib/dates";
import { countLength, daysOutsideGaps, FOLD, foldForPlot, windowFolds } from "../lib/folds";
import { formatDecimal, int } from "../lib/format";
import { fatLimits, fatLimitsOf, sodiumLimitMg, sodiumLimitOf } from "../lib/nutrientCards";
import type { IntakeDay } from "../lib/progressChart";
import { fiberMinimum, goalKind, intakeStats, LINE_WORDS, NO_FULL_DAY, PAGE_TITLES, PROGRESS_PAGES, type IntakePage, type ProgressPage } from "../lib/progressCard";
import { lineStrip, patchIntake, patchWindows, weekBarStrip, weightWindow, type StripShape } from "../lib/progressWindow";
import { useChartHold } from "../lib/useChartHold";
import { useChartWindow } from "../lib/useChartWindow";
import { rateStat } from "../lib/weightTrend";
import { cardPages, pageOrder } from "../state/cardPages";
import { connection } from "../state/connection";
import { onLogChange } from "../state/log";
import { dayNow } from "../state/newDay";
import { profile } from "../state/profile";
import { weightUnit, wt, wtUnit } from "../state/units";
import { openCardPages, openOffline, openWeight, toastError } from "../ui";

const props = defineProps<{ selected: string }>();

const rangeKey = "gymbro-home-range";
/** The swiped page, as its index in PROGRESS_PAGES (appended only), so hiding pages doesn't move it. */
const pageKey = "gymbro-home-progress-page";
const ranges = ["7d", "30d", "90d", "6m", "all"] as const;
type Range = (typeof ranges)[number];
/**
 * Each range counts days with something in them (food logged or a weigh-in), not calendar days, since gaps fold
 * (README → Gaps fold on Home's charts). The keys stay the old ones, so a saved range carries over.
 */
const rangeLabels: Record<Range, string> = { "7d": "7 days logged", "30d": "30", "90d": "90", "6m": "180", all: "All" };
const COUNTS: Partial<Record<Range, number>> = { "7d": 7, "30d": 30, "90d": 90, "6m": 180 };

function readRange(): Range {
  try {
    const stored = localStorage.getItem(rangeKey);
    if (stored && (ranges as readonly string[]).includes(stored)) return stored as Range;
  } catch {
    // 30d is the default either way.
  }
  return "30d";
}
/** The old metric pills saved a name ("protein"). Carry it over once as the starting page. */
function carryOldMetric() {
  try {
    if (localStorage.getItem(pageKey) != null) return;
    const old = localStorage.getItem("gymbro-home-metric");
    const index = old ? PROGRESS_PAGES.indexOf(old as ProgressPage) : -1;
    if (index >= 0) localStorage.setItem(pageKey, String(index));
  } catch {
    // Starts on Weight.
  }
}
carryOldMetric();

function readPage(): ProgressPage {
  try {
    return PROGRESS_PAGES[Number(localStorage.getItem(pageKey))] ?? "weight";
  } catch {
    return "weight";
  }
}
function savePage(item: ProgressPage) {
  try {
    localStorage.setItem(pageKey, String(PROGRESS_PAGES.indexOf(item)));
  } catch {
    // The page still changes for this visit.
  }
}

const range = ref<Range>(readRange());
const pages = computed(() => visiblePages(PROGRESS_PAGES, cardPages.progress, pageOrder.progress));
const titles = computed(() => pages.value.map((item) => PAGE_TITLES[item]));
const page = ref<ProgressPage>(readPage());
/** Where the card opens: the saved page, or the first page if that one is hidden. */
const start = computed(() => followPage(page.value, pages.value));
const card = ref<{ go: (index: number, behavior?: ScrollBehavior) => void } | null>(null);
const data = ref<ProgressResponse | null>(null);
const failed = ref(false);
/** A day the ranges count: food logged or a weigh-in. 14 days or more without one fold. */
const weighedDates = computed(() => new Set((data.value?.weight.weighIns ?? []).map((row) => row.date)));
const counted = (day: ProgressDay) => day.logged || weighedDates.value.has(day.date);
const folded = computed(() => {
  const n = COUNTS[range.value];
  return foldForPlot(data.value?.days ?? [], (day) => !counted(day), (list) => (n ? countLength(list, counted, n, 0) ?? list.length : list.length));
});
/** The window in view (the strip, or a held drag on the chart). Not saved: a reload or leaving Today starts at now. */
const win = useChartWindow<ProgressDay>(() => folded.value.days, range, (offset) => countLength(folded.value.days, counted, COUNTS[range.value], offset));
const { pan, span, length, stripSpanDays, stripDays, shownOffset, days, first, last, periodText } = win;
/** The window's calendar days, which a folded window has more of than it shows. */
const calendarDays = computed(() => (first.value && last.value ? diffDays(last.value, first.value) + 1 : 0));
/** All fits the plot, at the 6-month scale (months on the axis) when it's long, else the 30-day one. */
/** The window's days outside its folded gaps, which the stats count. */
const shownDays = computed(() => daysOutsideGaps(first.value, last.value, folded.value.folds));
const axisRange = computed(() => (calendarDays.value > FOLD.allMonthsOver ? "6m" : "30d"));
const folds = computed(() => windowFolds(folded.value.folds, folded.value.days.length, stripSpanDays.value, length.value, shownOffset.value, days.value.length));
/** The trend's nearest values outside the window, so it runs on to the plot's edges across a gap. */
const trendEdges = computed(() => {
  const all = folded.value.days;
  const from = all.length - shownOffset.value - days.value.length;
  const to = from + days.value.length;
  let before: { at: number; kg: number } | undefined;
  for (let i = from - 1; i >= 0; i--) if (all[i].trendKg != null) { before = { at: i - from, kg: all[i].trendKg! }; break; }
  let after: { at: number; kg: number } | undefined;
  for (let i = to; i < all.length; i++) if (all[i].trendKg != null) { after = { at: i - from, kg: all[i].trendKg! }; break; }
  return { before, after };
});
let requestId = 0;
/** Days a log change touched that the card hasn't fetched again yet (kept when offline, tried on the next change). */
const stale = new Set<string>();

/**
 * One load serves every range: everything, since a count range (and the gaps folded out of it) can reach back more
 * than a year. Each window is sliced out of it, so moving through time needs no request.
 */
async function load() {
  const id = ++requestId;
  const covered = [...stale];
  failed.value = false;
  try {
    const next = await getProgress("all");
    if (id !== requestId) return;
    data.value = next;
    for (const date of covered) stale.delete(date);
  } catch (error) {
    if (id !== requestId) return;
    failed.value = data.value == null;
    // Offline the card keeps what it shows, or says it has nothing yet; no toast on every swipe.
    if (error instanceof ApiError) toastError(error.message);
  }
}

watch(dayNow, () => void load());

function pickRange(value: string) {
  if (value === range.value || !(ranges as readonly string[]).includes(value)) return;
  win.setRange(value);
  try {
    localStorage.setItem(rangeKey, value);
  } catch {
    // The pick still applies for this visit.
  }
}

function onPage(index: number) {
  page.value = pages.value[index] ?? "weight";
  savePage(page.value);
}
// Hiding, showing or moving a page keeps the card on the same page, or sends it to the first if that one went.
watch(pages, async (next) => {
  const target = followPage(page.value, next);
  await nextTick();
  card.value?.go(target, "auto");
});

onMounted(() => { void load(); });
watch(
  () => `${profile.weight?.latestDate ?? ""}:${profile.weight?.latestKg ?? ""}:${profile.weight?.trendKg ?? ""}`,
  () => { void load(); },
);
/**
 * Adding, editing or deleting food changes only those days' intake, so the card fetches the 7 days around them and
 * puts their intake into the year it holds, instead of loading the year again on every log.
 */
async function patch(dates: string[]) {
  for (const date of dates) stale.add(date);
  const held = data.value;
  if (!held) return load();
  const asked = [...stale];
  const windows = patchWindows(asked, held.today);
  if (!windows) return load();
  if (!windows.length) return;
  try {
    const weeks = await Promise.all(windows.map(getProgressWeek));
    // A full load landed meanwhile: try again on top of it.
    if (data.value !== held) return patch([]);
    // A new day began: the year has moved on.
    if (weeks.some((week) => week.today !== held.today)) return load();
    data.value = { ...held, days: patchIntake(held.days, weeks.flatMap((week) => week.days)) };
    for (const date of asked) stale.delete(date);
  } catch {
    // Offline or the server hiccuped: the days stay stale and go with the next change or load.
  }
}
onLogChange((dates) => { void patch(dates); });

const weighIns = computed(() => data.value?.weight.weighIns ?? []);
const shownWeighIns = computed(() => weighIns.value.filter((row) => row.date >= first.value && row.date <= last.value));

type Amount = number | null | undefined;
/** Each intake page: the day's amount and its line. Saturated fat's limit follows that day's kcal target. */
const SOURCES: Record<IntakePage, { value: (day: ProgressDay) => Amount; line: (day: ProgressDay) => Amount }> = {
  kcal: { value: (day) => day.kcal, line: (day) => day.targetKcal },
  protein: { value: (day) => day.protein, line: (day) => day.targetProtein },
  fat: { value: (day) => day.fat, line: (day) => day.targetFat },
  carbs: { value: (day) => day.carbs, line: (day) => day.targetCarbs },
  fiber: { value: (day) => day.fiber, line: () => fiberMinimum(profile.saved?.sex) },
  saturatedFat: { value: (day) => day.saturatedFat, line: (day) => fatLimits(fatLimitsOf(profile.saved?.fatLimits), day.targetKcal).saturatedGrams },
  sodium: { value: (day) => day.sodiumMg, line: () => sodiumLimitMg(sodiumLimitOf(profile.saved?.sodiumLimit)) },
};
const INTAKE_PAGES = PROGRESS_PAGES.filter((item): item is IntakePage => item !== "weight" && item !== "burn");
function intakeOf(item: IntakePage, list: readonly ProgressDay[]): IntakeDay[] {
  return list.map((day) => ({ date: day.date, logged: day.logged, value: SOURCES[item].value(day) ?? null, target: SOURCES[item].line(day) ?? null }));
}
const intake = computed(() => Object.fromEntries(INTAKE_PAGES.map((item) => [item, intakeOf(item, days.value)])) as Record<IntakePage, IntakeDay[]>);
/** Each shown page's strip, drawn once per load and range (not per move). */
const strips = computed(() => {
  const list = stripDays.value;
  const dates = list.map((day) => day.date);
  return Object.fromEntries(pages.value.map((item): [ProgressPage, StripShape] => {
    if (item === "weight") return [item, lineStrip(dates, list.map((day) => ({ value: day.trendKg, spread: day.trendBandKg ?? null })))];
    if (item === "burn") return [item, lineStrip(dates, list.map((day) => ({ value: day.burnKcal ?? null, spread: day.burnSdKcal ?? null })))];
    return [item, weekBarStrip(intakeOf(item, list), goalKind(item), data.value?.today ?? "")];
  })) as Record<ProgressPage, StripShape>;
});
function unitOf(item: ProgressPage) {
  if (item === "weight") return weightUnit();
  return item === "kcal" || item === "burn" ? "kcal" : item === "sodium" ? "mg" : "g";
}
const HIT_LABEL = { target: "On target", minimum: "Reached min", limit: "Under limit" } as const;
/** Sodium in mg as salt in g (sodium × 2.5). */
function saltText(sodiumMg: number) {
  return `${formatDecimal((sodiumMg * 2.5) / 1000, 1)} g salt`;
}

function statsOf(item: ProgressPage): ChartStat[] {
  if (item === "weight") {
    // Read off the window's last day. At now that is the server's own today; an earlier window shows the trend as the
    // whole series draws it there, so the line, its end and these numbers agree.
    const at = weightWindow(data.value?.days ?? [], weighIns.value, first.value, last.value);
    const now = shownOffset.value === 0 ? data.value?.weight : null;
    const trend = now ? now.trendKg : at.trendKg;
    const bandKg = now ? now.bandKg : at.bandKg;
    const latest = now ? now.currentKg : at.latestKg;
    const band = bandKg != null ? `±${wt(bandKg)} · ` : "";
    return [
      { label: "Trend", value: trend == null ? "–" : wtUnit(trend), sub: latest == null ? "no weigh-in" : `${band}latest ${wt(latest)}` },
      { label: "Rate", ...rateStat(now ? now.rateKgPerWeek : at.rateKgPerWeek, weightUnit()) },
      { label: "Weigh-ins", value: String(at.count), sub: `in ${shownDays.value} days` },
    ];
  }
  if (item === "burn") {
    // The burn on the window's last day: at now, today's, which today's target is built on.
    const burn = shownOffset.value === 0 ? data.value?.burn : burnOn(days.value);
    if (!burn) return [{ label: "Burn", value: "–", sub: "no target yet" }, { label: "BMR", value: "–", sub: "at rest" }, { label: "Activity", value: "–", sub: "burn − BMR" }];
    const how = !burn.measured ? "formula" : burn.setOn ? dayMonth(burn.setOn) : "measured";
    return [
      { label: "Burn", value: int(burn.kcal), sub: `±${int(burn.sdKcal)} · ${how}` },
      { label: "BMR", value: int(burn.bmrKcal), sub: "at rest" },
      { label: "Activity", value: int(burn.kcal - burn.bmrKcal), sub: "burn − BMR" },
    ];
  }
  const kind = goalKind(item);
  const stats = intakeStats(intake.value[item], kind, data.value?.today ?? "");
  const unit = item === "kcal" ? "" : ` ${unitOf(item)}`;
  const goal = stats.target == null
    ? `no ${kind === "minimum" ? "minimum" : kind}`
    : item === "kcal" ? `of ${int(stats.target)}` : `${LINE_WORDS[kind]} ${int(stats.target)}${unit}`;
  // Sodium's limit is on the chart, so the salt it adds up to goes under the average.
  const averageSub = stats.average == null && stats.logged ? NO_FULL_DAY : item === "sodium" && stats.average != null ? saltText(stats.average) : goal;
  return [
    { label: "Average", value: stats.average == null ? "–" : `${int(stats.average)}${unit}`, sub: averageSub },
    { label: HIT_LABEL[kind], value: `${stats.hit} ${stats.hit === 1 ? "day" : "days"}`, sub: kind === "target" ? "within ±10%" : `of ${stats.logged} logged` },
    { label: "Logged", value: `${stats.logged} ${stats.logged === 1 ? "day" : "days"}`, sub: `of ${shownDays.value}` },
  ];
}
/** The burn in effect on the last day of `list` that has one. */
function burnOn(list: readonly ProgressDay[]) {
  for (let i = list.length - 1; i >= 0; i--) {
    const day = list[i];
    if (day.burnKcal != null && day.bmrKcal != null) return { kcal: day.burnKcal, bmrKcal: day.bmrKcal, sdKcal: day.burnSdKcal ?? 0, measured: !!day.burnMeasured, setOn: null as string | null };
  }
  return null;
}

/** Hold the chart, then drag: the day under the finger is read out. All fits the plot, so it holds too. */
const { held, readout, chartRef, end: endHold } = useChartHold(
  win,
  (item, index) => {
    const day = days.value[index];
    return day ? { date: day.date, text: readoutText(item as ProgressPage, day) } : null;
  },
  () => true,
);
function readoutText(item: ProgressPage, day: ProgressDay) {
  const date = dayMonth(day.date);
  if (item === "weight") return `${date} · ${day.trendKg == null ? "no trend" : wtUnit(day.trendKg)}`;
  if (item === "burn") return `${date} · ${day.burnKcal == null ? "no target" : `${int(day.burnKcal)} kcal`}`;
  const value = SOURCES[item].value(day);
  return `${date} · ${!day.logged || value == null ? "not logged" : `${int(value)} ${unitOf(item)}`}`;
}
const message = computed(() => {
  if (!data.value && !failed.value) return "Loading progress…";
  if (failed.value && !data.value) return connection.offline ? "Progress isn't on this phone yet. It loads when you're back online." : "Progress couldn't be loaded.";
  return null;
});
onBeforeUnmount(() => {
  endHold();
  win.stop();
});
</script>

<template>
  <ChartCard
    ref="card"
    class="home-progress"
    label="Progress"
    :title="PAGE_TITLES[page]"
    :period="periodText"
    :moved="shownOffset > 0"
    :ranges="ranges.map((item) => ({ value: item, label: rangeLabels[item] }))"
    :range="range"
    :pages="pages"
    :names="titles"
    :page="page"
    :start="start"
    :message="message"
    :lock-index="pages.indexOf('weight')"
    panels-label="Progress charts"
    settings="Choose progress pages"
    :strips="strips"
    :strip-span="stripSpanDays"
    :length="length"
    :offset="shownOffset"
    :stats="statsOf"
    :stats-attrs="(item) => (item === 'weight' ? { 'data-home-summary': '' } : undefined)"
    :held="held"
    :readout="readout"
    :chart-ref="chartRef"
    :chart-folds="folds.chart"
    :strip-folds="folds.strip"
    :fold-row="folded.folds.length > 0"
    @update:range="pickRange"
    @now="win.backToNow"
    @page="onPage"
    @move="win.moveTo"
    @settings="openCardPages('progress')"
  >
    <template #tools>
      <button v-if="connection.offline" type="button" class="offc c2" aria-label="Offline: these numbers are from the last time you were online" data-offline-card @click="openOffline">
        <Icon name="cloud-off" :size="16" />
      </button>
    </template>
    <template #action>
      <button type="button" class="btn sm primary t-label weigh" @click="openWeight()">
        <Icon name="scale" :size="14" />
        <span>Weigh in</span>
      </button>
    </template>
    <template #chart="{ page: item }">
      <ProgressChart
        v-model:pan="pan"
        :page="item"
        :title="PAGE_TITLES[item]"
        :range="axisRange"
        :days="days"
        :intake="item === 'weight' || item === 'burn' ? [] : intake[item]"
        :weigh-ins="shownWeighIns"
        :selected="readout?.date ?? props.selected"
        :unit="unitOf(item)"
        :trend-edges="trendEdges"
        @span="span = $event"
      />
    </template>
  </ChartCard>
</template>

<style scoped>
.weigh { white-space: nowrap; flex: none; }
/* A 44px target that takes no more room in the head than the 16px icon. */
.offc { display: inline-grid; place-items: center; flex: none; width: 44px; height: 44px; margin: -14px -12px -14px -10px; border-radius: 50%; background: none; border: 0; color: var(--text-secondary); cursor: pointer; }
</style>
