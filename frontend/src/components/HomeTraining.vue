<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import BehindRing from "./BehindRing.vue";
import ChartCard, { type ChartStat } from "./ChartCard.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import PlanLines from "./PlanLines.vue";
import PlanTints from "./PlanTints.vue";
import ProteinKey from "./ProteinKey.vue";
import ProteinLine from "./ProteinLine.vue";
import ProteinTile from "./ProteinTile.vue";
import SeriesChart from "./SeriesChart.vue";
import StripRow from "./StripRow.vue";
import WeekBarsChart from "./WeekBarsChart.vue";
import { ApiError, getTrainingNumbers, type TrainingNumbersResponse } from "../api";
import { RING_INFO, rowIdOf } from "../lib/behind";
import { followPage, visiblePages } from "../lib/cardPages";
import { addDays, dayMonth, diffDays, weekdayShort } from "../lib/dates";
import { muscleLabel } from "../lib/exercises";
import { cutRow } from "../lib/cut";
import { countLength, FOLD, foldForPlot, windowFolds } from "../lib/folds";
import { signed } from "../lib/format";
import { awaySpans } from "../lib/life";
import type { Edges } from "../lib/linesChart";
import { MUSCLE_SHAPES, type MuscleView } from "../lib/muscleMap";
import { tryingText, tryName, tryingWhen } from "../lib/liftTries";
import { flagged, mapNote, mapWords, readText, shortText } from "../lib/plateau";
import { foldCut, liftingPlans, planBands, STRIP_INFO, type StripSeg } from "../lib/planBands";
import { linesRoom } from "../lib/planLines";
import type { StripShape } from "../lib/progressWindow";
import { hasProtein, lineWeeks, proteinBars, proteinWords } from "../lib/protein";
import { besideLine } from "../lib/proteinLine";
import { ordinal } from "../lib/runWeeks";
import {
  axisText, barStrip, cardDays, hasData, lineEdges, seriesStrip, trainedDay as trained, TRAINING_PAGES, TRAINING_TITLES, trainingInfo, weekStrip, weekWords,
  type CardDay, type TrainingPage,
} from "../lib/trainingCard";
import { NUMBERS, weekStart } from "../lib/trainingNumbers";
import {
  change, countedLifts, gainSince, gainText, groupWeights, heatOf, lastTrained, lastValue, liftBests, liftGone, liftRows, liftWeights, muscleGrid, muscleShares,
  PHASE_NAMES, phaseRow, phaseRuns, readFrom, shownWeek, strengthLines, strengthSummary, TILE_LABELS, tileBars, toneOf, usualWeeks, weekPeriod, weekTiles,
  windowChange,
  type Tile, type Tone,
} from "../lib/trainingPages";
import { useChartHold } from "../lib/useChartHold";
import { useChartWindow } from "../lib/useChartWindow";
import { usePlanStrip } from "../lib/usePlanStrip";
import { behindMuscles, keepNumbers, numbersVersion } from "../state/behind";
import { cardPages, pageOrder } from "../state/cardPages";
import { connection } from "../state/connection";
import { diet as dietNow } from "../state/cut";
import { life, loadLife } from "../state/life";
import { dayNow } from "../state/newDay";
import { loadPlan, plan as planState } from "../state/plan";
import { plateau, tryOf } from "../state/plateau";
import { onLogChange } from "../state/log";
import { loadPlanBlocks, planBlocks } from "../state/planBlocks";
import { profile } from "../state/profile";
import { workoutHistory } from "../state/workout";
import { openBlockReview, openCardPages, openCut, openExercise, openOffline, openPlanView, toastError } from "../ui";

/**
 * Home's Training card (README → Training numbers on Home): Strength (your gain, by muscle, over your protein) and This
 * week (the week against your usual, protein a day, sets per muscle), on the chart card the Progress card uses, with the strip at the bottom
 * so a finger dragging it doesn't cover the page.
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
/** Set once the plans had a Gym or Hybrid one, so the plan strip keeps its row while they load. */
const plansKey = "gymbro-home-training-plans";
/** The most plan lines a week had at the last load, so This week keeps their room while the next load comes. */
const linesKey = "gymbro-home-training-plan-lines";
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

// A day the ranges count is a lift or a run (lib/trainingCard.ts `trainedDay`). 14 days or more without one fold.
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
/** The card is as tall as its tallest page (This week, with its grid), and Strength's map grows into the room. */
const lockIndex = -1;
watch(pages, async (next) => {
  const target = followPage(page.value, next);
  await nextTick();
  card.value?.go(target, "auto");
});

let requestId = 0;
/** `quiet` keeps an error to itself, for a reload the person didn't ask of this card: the numbers it has stay. */
async function load(quiet = false) {
  const id = ++requestId;
  const version = numbersVersion();
  failed.value = false;
  try {
    // Everything: a count range (and the gaps folded out of it) can reach back more than a year.
    const next = await getTrainingNumbers("all");
    if (id !== requestId) return;
    data.value = next;
    keepNumbers(next, version);
    had.value = next.earliest != null;
    write(hasKey, had.value ? "1" : null);
  } catch (error) {
    if (id !== requestId) return;
    failed.value = data.value == null;
    if (!quiet && error instanceof ApiError) toastError(error.message);
  }
}
onMounted(() => {
  // What's been answered about a stuck lift comes with the plan.
  if (planState.state === "idle" || planState.state === "failed") void loadPlan();
  void load();
  void loadPlanBlocks();
  if (life.state === "idle" || life.state === "failed") void loadLife();
});
// A workout saved, edited or deleted reloads the history; a weigh-in moves the trend weight body-weight moves use,
// and a target change the diet phases.
watch(() => workoutHistory.rows, () => {
  void load();
  void loadPlanBlocks();
});
// Food logged, edited or deleted moves a week's protein, on a card that shows it or could now; the dates, the muscle
// and the tile are the card's own, so they stay.
onLogChange((dates) => {
  if (!data.value || (data.value.earliest != null && (hasProtein(data.value.weeks) || dates.some((date) => date <= today.value)))) void load(true);
});
watch(() => `${profile.weight?.latestDate ?? ""}:${profile.weight?.trendKg ?? ""}:${profile.targets?.effectiveDate ?? ""}:${profile.targets?.kcal ?? ""}`, () => { void load(); });
watch(dayNow, () => {
  void load(true);
  void loadPlanBlocks();
});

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
/**
 * Every line here is worked out over the whole history as it loaded, once, and read by date from there: a range, a drag
 * or a picked muscle doesn't work any out again, and a day reads the same wherever the window sits.
 */
const lineOf = computed(() => strengthLines(raw.value));
const fullStrength = computed(() => lineOf.value(weights.value));
const strengthByDate = computed(() => new Map(fullStrength.value.map((day) => [day.date, day.value])));
const strengthOn = (date: string) => ({ date, value: strengthByDate.value.get(date) ?? null });
const strength = computed(() => days.value.map((day) => strengthOn(day.date)));
const rawEdges = computed((): Edges => lineEdges(
  history.value, winFrom.value, days.value.length,
  (list) => list.map((day) => strengthOn(day.date)),
  (day) => strengthOn(day.date).value != null,
));
/** Until a lift has been done often enough to count, there's no line whatever the dates. */
const strengthEmpty = computed(() => (counted.value.length
  ? "Not enough workouts in these dates."
  : `Strength starts at your ${ordinal(NUMBERS.card.strength.fit.fromTime)} time on an exercise.`));
/** All muscles' line, for the diet row whichever muscle is picked. */
const allStrength = computed(() => lineOf.value(liftWeights(null, counted.value, liftMuscles.value)));

const mapMuscles = [...new Set(Object.values(MUSCLE_SHAPES).flat().flatMap((shape) => (shape.muscle ? [shape.muscle] : [])))];
const muscleNow = computed(() => muscleShares(lineOf.value, mapMuscles, counted.value, liftMuscles.value, today.value));
const FILLS: Record<Tone, string> = {
  t4: "var(--color-hit)",
  t3: "color-mix(in srgb, var(--color-hit) 72%, var(--color-border))",
  t2: "color-mix(in srgb, var(--color-hit) 45%, var(--color-border))",
  t1: "color-mix(in srgb, var(--color-hit) 22%, var(--color-border))",
  idle: "var(--muscle-idle)",
};
const tappable = (id: string | null) => !!id && muscleNow.value[id] != null;
/** With a muscle picked, it takes the accent and the others with a line go pale, so it stands out from them. */
const PALE = "color-mix(in srgb, var(--color-hit) 30%, var(--color-track))";
function fillOf(id: string | null): string {
  if (!id) return "var(--muscle-rest)";
  const tone = toneOf(muscleNow.value[id] ?? null);
  if (!picked.value || tone === "idle") return FILLS[tone];
  return picked.value === id ? FILLS.t4 : PALE;
}
function paint(id: string | null) {
  const on = !!id && picked.value === id;
  return {
    fill: fillOf(id),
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
const lifted = computed(() => Object.keys(weights.value).length);
const summary = computed(() => strengthSummary({
  window: strength.value,
  full: fullStrength.value,
  lifts: lifted.value,
  muscle: picked.value,
  week: thisWeek.value,
  lastTrained: picked.value ? lastTrained(raw.value, picked.value, liftMuscles.value) : null,
  today: today.value,
  gap: folded.value.folds.at(-1) ?? null,
}));
const gone = computed(() => (data.value && picked.value ? liftGone(data.value, weights.value, liftMuscles.value, { from: first.value, to: last.value }, today.value) : null));
const groups = computed(() => {
  const moved = (muscles: readonly string[]) => {
    const of = groupWeights(muscles, counted.value, liftMuscles.value);
    return windowChange(lineOf.value(of).filter((day) => day.date >= first.value && day.date <= last.value), Object.keys(of).length);
  };
  const { push, pull, legs } = NUMBERS.card.strength.groups;
  return { push: moved(push), pull: moved(pull), legs: moved(legs), upper: moved([...push, ...pull]) };
});
const diet = computed(() => phaseRow(allStrength.value, data.value?.phases ?? [], counted.value.length));
/** The cut going now takes the row, and opens how steep it is (docs/training.md → Steep cuts). */
const cutting = computed(() => {
  const cut = dietNow.value?.cut;
  if (!cut) return null;
  const { value } = phaseRow(allStrength.value, [{ kind: "cut", from: cut.since, to: today.value }], counted.value.length);
  return { label: `Cutting since ${dayMonth(cut.since)}`, value, ...cutRow(dietNow.value!, cut, today.value) };
});
const lifts = computed(() => (picked.value ? liftRows(weights.value, raw.value, bests.value, names.value, today.value) : []));
const gainOf = computed(() => gainSince(strength.value, rawEdges.value.before));
const drawn = computed(() => strength.value.map((day) => ({ ...day, value: day.value == null ? null : gainOf.value(day.value) })));
const strengthEdges = computed((): Edges => {
  const { before, after } = rawEdges.value;
  return { before: before && { ...before, value: gainOf.value(before.value) }, after: after && { ...after, value: gainOf.value(after.value) } };
});
/** "Steady" would argue with a muscle marked flat or going down, so that one keeps its number. */
const pctText = (value: number) => (hatched(picked.value) ? change(value) : gainText(value, lifted.value));
/** A y label: "+5%", "0%", "−2.5%". */
const pctAxis = (value: number) => {
  const tidy = Math.abs(value) < 0.05 ? 0 : value;
  return `${signed(tidy, Number.isInteger(tidy) ? 0 : 1)}%`;
};

// ---- Stuck lifts (docs/training.md → Stuck lifts) ----
const muscleRead = (id: string | null) => (id ? plateau.value?.muscles[id] : undefined);
/** The muscles hatched on the map: flat or going down, the most trained first. */
const stalled = computed(() => Object.keys(plateau.value?.muscles ?? {}).filter((id) => mapMuscles.includes(id) && flagged(muscleRead(id))));
const hatched = (id: string | null) => !!id && stalled.value.includes(id);
const hatch = useId();
/** Beside the map with no muscle picked. */
const stallNote = computed(() => {
  const [first] = stalled.value;
  if (picked.value || !first) return "";
  // With something being tried for one of its lifts, the note says that instead.
  const tried = Object.keys(plateau.value?.lifts ?? {}).map((id) => (data.value?.muscles?.[id]?.main.includes(first) ? tryOf(id) : null)).find((item) => item);
  if (!tried) return mapNote(stalled.value, plateau.value?.muscles ?? {});
  return `${muscleLabel(first)}: ${tried.state === "over" ? `${tryName(tried)}, ${tryingWhen(tried)}` : tryingText(tried)}`;
});
const bigGain = computed(() => {
  const now = lastValue(drawn.value);
  return hatched(picked.value) && now?.value != null ? change(now.value) : summary.value.gain;
});
/** A picked muscle that isn't moving says so where its best would be. After a break its best line already does. */
const pickedLine = computed(() => {
  const read = muscleRead(picked.value);
  return (read?.kind !== "back" && readText(read)) || summary.value.best;
});
const mark = computed(() => {
  const read = muscleRead(picked.value);
  return flagged(read) ? { from: read.since, to: today.value, text: shortText(read) } : null;
});
const liftSub = (id: string, sub: string) => {
  const tried = tryOf(id);
  if (tried) return `${sub} · ${tried.state === "over" ? tryingWhen(tried) : tryingText(tried)}`;
  const read = plateau.value?.lifts[id];
  return flagged(read) ? `${sub} · ${shortText(read)}` : sub;
};

// ---- Protein (docs/training.md → Training card pages) ----
const proteinWeeks = computed(() => lineWeeks(data.value?.weeks ?? []));
const historyDates = computed(() => history.value.map((day) => day.date));
/** The line needs a strength chart to lie under, and a week with an average. */
const proteinShown = computed(() => proteinWeeks.value.some((week) => week.grams != null));
const proteinDrawn = computed(() => proteinShown.value
  && (strength.value.some((day) => day.value != null) || (!!rawEdges.value.before && !!rawEdges.value.after)));
/** The target of the window's last week, or the last before it. */
const keyTarget = computed(() => ([...proteinWeeks.value].reverse().find((week) => week.start <= last.value) ?? proteinWeeks.value[0])?.target ?? 0);
const proteinBeside = computed(() => (proteinDrawn.value
  ? besideLine(historyDates.value, winFrom.value, days.value.length, folds.value.lines, proteinWeeks.value)
  : undefined));
const proteinByStart = computed(() => new Map(proteinWeeks.value.map((week) => [week.start, week])));
const weekByStart = computed(() => new Map((data.value?.weeks ?? []).map((week) => [week.start, week])));

// ---- This week ----
type Picked = Tile | "protein";
const stored = read(tileKey) as Picked;
const chosen = ref<Picked>(stored === "protein" || Object.keys(TILE_LABELS).includes(stored) ? stored : "sets");
function pickTile(item: Picked) {
  chosen.value = item;
  write(tileKey, item);
}
/** The protein tile is there once a week says how it went; until then, or with it gone, its choice reads as Hard sets. */
const proteinOn = computed(() => !!data.value && hasProtein(data.value.weeks));
const tile = computed((): Picked => (chosen.value === "protein" && !proteinOn.value ? "sets" : chosen.value));
const shown = computed(() => (last.value ? shownWeek(last.value) : today.value ? weekStart(today.value) : ""));
const bars = computed(() => tileBars(data.value?.weeks ?? [], first.value, last.value, today.value));
/** Your usual: the 8 counted weeks before the shown one, whatever the range (docs/training.md → Your usual). */
const firstDay = computed(() => raw.value.find(trained)?.date ?? null);
// Weeks the plans waited (Life happens: away, resting) step out of your usual too, but never start it afresh.
const usual = computed(() => (shown.value ? usualWeeks(shown.value, firstDay.value, folded.value.folds, NUMBERS, awaySpans(life.events, today.value || shown.value)) : []));
/** The weekday a week still going is held against your usual by; none on its last day, when it's whole. */
const toDay = computed(() => (today.value && shown.value === weekStart(today.value) && today.value !== addDays(shown.value, 6) ? weekdayShort(today.value) : null));
const tiles = computed(() => weekTiles(data.value?.weeks ?? [], shown.value, usual.value, toDay.value != null));
const usualCount = computed(() => usual.value.length);
const grid = computed(() => muscleGrid(data.value?.weeks ?? [], shown.value, folded.value.folds));
/** A ring by a muscle left behind lately (docs/training.md → Muscles left behind), in a column kept for it. */
const ringed = computed(() => NUMBERS.card.week.gridRows.map((muscles) => behindMuscles.value.includes(rowIdOf(muscles) ?? "")));
const gridTemplate = computed(() => grid.value.cols.map((col) => (col.kind === "gap" ? "14px" : "minmax(0, 1fr)")).join(" "));
const tileAxis = (value: number) => axisText(tile.value === "protein" ? "sets" : tile.value, value);
const weekBarsShown = computed(() => (tile.value === "protein"
  ? proteinBars(data.value?.weeks ?? [], first.value, last.value, today.value)
  : bars.value[tile.value]));
/**
 * Your plans this week (docs/training.md → Your plans this week): the shown week's line per plan, under the tiles.
 * Their room is the most lines any week has, so moving the strip moves nothing below; until the numbers load, as the
 * last load had it.
 */
const weekLines = computed(() => (data.value ? data.value.weeks.find((week) => week.start === shown.value)?.plans ?? [] : null));
const linesKept = Number(read(linesKey)) || 0;
const planRoom = computed(() => (data.value ? linesRoom(data.value.weeks) : linesKept));
watch(() => (data.value ? planRoom.value : null), (room) => {
  if (room != null) write(linesKey, room ? String(room) : null);
});

// ---- Plans: a strip under both pages' charts and the tint behind them (docs/training.md → Plans on the charts) ----
/** Your Gym and Hybrid plans, a band a block. */
const bands = computed(() => (data.value ? planBands(liftingPlans(planBlocks.plans), data.value.to) : []));
/** The days on screen (All fits the plot here; a scrolled window would follow it). */
const shownDates = computed(() => {
  const shown = span.value;
  return shown ? dates.value.filter((date) => date >= shown.from && date <= shown.to) : dates.value;
});
/** A folded gap's days: the strip and the tint stop at its band. */
const cut = computed(() => foldCut(folds.value.chart, dates.value));
const { tints, strip, bandOf } = usePlanStrip(() => shownDates.value, () => bands.value, () => readout.value?.date, () => cut.value);
/** Any Gym or Hybrid plan trained from; until the plans load, as the last load had it, so the row doesn't push the card. */
const hadPlans = ref(read(plansKey) === "1");
const hasPlans = computed(() => liftingPlans(planBlocks.plans).some((plan) => plan.blocks.length > 0));
watch([() => planBlocks.state, hasPlans], ([state, has]) => {
  if (state !== "ready") return;
  hadPlans.value = has;
  write(plansKey, has ? "1" : null);
}, { immediate: true });
const stripShown = computed(() => (planBlocks.state === "ready" ? hasPlans.value : hadPlans.value));
/** A finished block opens its review; the block you're in opens the plan. */
function tapBlock(key: string) {
  const band = bandOf(key);
  if (!band) return;
  if (band.verdict) openBlockReview(band.planId, band.block, "home");
  else openPlanView(band.planId);
}
/** The diet phases from your targets as the strip's segments. */
const dietSegs = (perDay: number): StripSeg[] => phaseRuns(dates.value, data.value?.phases ?? [], perDay).map((run, index) => ({
  key: String(index), left: run.left, width: run.width, label: run.width > 44 ? PHASE_NAMES[run.kind] : "", tone: run.kind, attrs: { "data-phase": run.kind },
}));

// ---- The card's parts ----
const strips = computed(() => Object.fromEntries(pages.value.map((item): [TrainingPage, StripShape] => {
  const list = stripDays.value;
  const stripDates = list.map((day) => day.date);
  if (item === "strength") return [item, seriesStrip(stripDates, stripDates.map(strengthOn))];
  if (tile.value === "protein") {
    const weeks = data.value?.weeks ?? [];
    return [item, barStrip(stripDates, proteinBars(weeks, stripDates[0] ?? "", stripDates.at(-1) ?? "", today.value), undefined, folds.value.strip)];
  }
  return [item, weekStrip(tile.value, stripDates, data.value?.weeks ?? [], undefined, undefined, folds.value.strip)];
})) as Record<TrainingPage, StripShape>);

/** Both pages have their own rows instead of the three numbers. */
const statsOf = (): ChartStat[] => [];

const { held, readout, chartRef, end: endHold } = useChartHold(
  win,
  (item, index) => {
    const day = days.value[index];
    if (!day) return null;
    const kind = item as TrainingPage;
    if (kind === "strength") {
      const value = strength.value[index]?.value;
      const grams = proteinByStart.value.get(weekStart(day.date))?.grams;
      const light = Object.keys(weights.value).some((id) => day.lifts[id]?.light);
      const said = [dayMonth(day.date), value != null ? change(gainOf.value(value)) : light ? "light week" : "no workout", grams == null ? "" : `protein ${grams} g`];
      return { date: day.date, text: said.filter(Boolean).join(" · ") };
    }
    if (tile.value === "protein") {
      const start = weekStart(day.date);
      return { date: day.date, text: proteinWords(start, weekByStart.value.get(start)?.protein, start === weekStart(today.value)) };
    }
    const bar = weekBarsShown.value.find((row) => row.start === weekStart(day.date));
    return { date: day.date, text: bar ? `Week of ${dayMonth(bar.start)} · ${weekWords(tile.value, bar.value)}` : `${dayMonth(day.date)} · no workouts` };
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
const period = computed(() => (page.value === "week" && shown.value ? weekPeriod(shown.value, usualCount.value, toDay.value) : periodText.value));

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
    strip-last
  >
    <template #tools>
      <button v-if="connection.offline" type="button" class="offc c2" aria-label="Offline: these numbers are from the last time you were online" @click="openOffline">
        <Icon name="cloud-off" :size="16" />
      </button>
    </template>
    <template #info="{ page: item }">
      <InfoTip :label="`About ${TRAINING_TITLES[item]}`">{{ trainingInfo(item, item === "week" ? proteinOn : proteinShown) }}{{ bands.length ? ` ${STRIP_INFO}` : "" }}{{ item === "week" && behindMuscles.length ? ` ${RING_INFO}` : "" }}</InfoTip>
    </template>

    <template #top="{ page: item }">
      <!-- A tap on a muscle picks it; anywhere else here is all of them. -->
      <div v-if="item === 'strength'" class="row stop" data-strength-top @click="picked = null">
        <div class="map row" role="group" aria-label="Pick a muscle" data-strength-map>
          <svg v-for="view in views" :key="view" viewBox="12 0 76 210" :data-muscle-view="view" @click="tapMuscle(null, $event)">
            <defs>
              <!-- Stripes of the card's colour over the shade, so a stuck muscle doesn't rest on colour alone. -->
              <pattern :id="`${hatch}-${view}`" width="4.4" height="4.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <path d="M0 0V4.4" stroke="var(--color-surface)" stroke-width="3.6" />
              </pattern>
            </defs>
            <template v-for="(shape, index) in MUSCLE_SHAPES[view]" :key="index">
              <path :d="shape.d" :data-muscle="shape.muscle ?? undefined" :style="paint(shape.muscle)" @click="tapMuscle(shape.muscle, $event)" />
              <path v-if="shape.mirror" :d="shape.d" transform="matrix(-1 0 0 1 100 0)" :style="paint(shape.muscle)" @click="tapMuscle(shape.muscle, $event)" />
              <template v-if="hatched(shape.muscle)">
                <path :d="shape.d" class="hatch" :fill="`url(#${hatch}-${view})`" :data-stalled="shape.muscle" />
                <path v-if="shape.mirror" :d="shape.d" class="hatch" transform="matrix(-1 0 0 1 100 0)" :fill="`url(#${hatch}-${view})`" />
              </template>
            </template>
          </svg>
          <span v-if="stalled.length" class="sr-only" data-strength-stalled>{{ mapWords(stalled, plateau?.muscles ?? {}) }}</span>
        </div>
        <div class="col grow sum" data-strength-summary>
          <span class="t-capn c2 who" data-strength-who>{{ picked ? muscleLabel(picked) : "All muscles · tap one" }}</span>
          <span class="big tnum" data-num>{{ bigGain }}</span>
          <span class="t-capn c2 since">{{ summary.since }}</span>
          <!-- Three lines kept between them, so the best taking two, or a note that's shorter or none, doesn't move the key. -->
          <span class="t-capn col verdict">
            <!-- With the big lift gone, its best can't be judged: what the line is read from instead, on one line. -->
            <span v-if="gone" class="t-capn chg row from" data-strength-best>From&nbsp;<span class="ell">{{ readFrom(gone.now, names) }}</span>&nbsp;now</span>
            <span v-else class="t-capn tnum chg" data-strength-best>{{ pickedLine }}</span>
            <span v-if="gone" class="t-capn c2 note" data-strength-without><span class="ell">Without {{ names[gone.id] }}</span> <span>since {{ dayMonth(gone.since) }}</span></span>
            <span v-else-if="stallNote" class="t-capn note stall" data-stall-note><i class="hatchkey" aria-hidden="true" />{{ stallNote }}</span>
            <span v-else class="t-capn c2 note">{{ summary.note }}</span>
          </span>
          <!-- The key says what the colours mean: the shades to your best, or the picked muscle against the rest. -->
          <span v-if="!picked" class="key row" aria-hidden="true" data-map-key="shades">
            <i class="t1" /><i class="t2" /><i class="t3" /><i class="t4" />
            <span class="t-capn c3">→ at your best</span>
          </span>
          <span v-else class="key row" aria-hidden="true" data-map-key="picked">
            <i class="t4" /><span class="t-capn c3">picked</span>
            <i class="pale" /><span class="t-capn c3">others</span>
          </span>
        </div>
      </div>
      <div v-else-if="item === 'week'" class="col weektop">
        <div class="tiles" data-week-tiles>
          <button v-for="row in tiles" :key="row.tile" type="button" class="tile col" :aria-pressed="tile === row.tile" :data-tile="row.tile" @click="pickTile(row.tile)">
            <span class="t-capn c2">{{ row.label }}</span>
            <span class="tval tnum" data-num>{{ row.value }}</span>
            <span class="t-capn c2 tnum tus"><span v-if="row.trend !== 'same'" aria-hidden="true">{{ row.trend === "up" ? "▲" : "▼" }} </span>{{ row.sub }}</span>
          </button>
          <ProteinTile
            v-if="proteinOn" class="tile" :start="shown" :week="weekByStart.get(shown)?.protein ?? null" :current="shown === weekStart(today)"
            :aria-pressed="tile === 'protein'" @click="pickTile('protein')"
          />
        </div>
        <!-- Each plan's own week: its days, and what got done against what it planned. -->
        <PlanLines :lines="weekLines" :today="today" :room="planRoom" />
      </div>
    </template>

    <template #chart="{ page: item }">
      <PlanTints :tints="tints">
        <ProteinLine
          v-if="item === 'strength' && proteinDrawn" :weeks="proteinWeeks" :history="historyDates" :from="winFrom" :length="days.length" :folds="folds.lines"
        />
        <SeriesChart
          v-if="item === 'strength'"
          v-model:pan="pan"
          :days="drawn"
          :folds="folds.lines"
          :edges="strengthEdges"
          :range="axisRange"
          :title="picked ? `${muscleLabel(picked)} strength` : 'Strength'"
          :selected="readout?.date ?? ''"
          :format="pctText"
          :axis="pctAxis"
          :other="proteinBeside"
          :change-span="NUMBERS.card.strength.minSpan"
          :mark="mark"
          :empty="strengthEmpty"
          @span="span = $event"
        />
        <WeekBarsChart
          v-else
          v-model:pan="pan"
          :dates="dates"
          :bars="weekBarsShown"
          :folds="folds.chart"
          :range="axisRange"
          :title="tile === 'protein' ? 'Protein' : TILE_LABELS[tile]"
          :selected="readout?.date ?? props.selected"
          :axis="tileAxis"
          :empty="tile === 'protein' ? 'Not enough food logged in these dates.' : 'No workouts in these dates.'"
          @span="span = $event"
        />
      </PlanTints>
    </template>

    <!-- Your plans, a block a segment, on both pages once there's one; on Strength, over the diet phases from your
         targets. Both lined up with the plot's days. -->
    <template #under="{ page: item, plotW, perDay }">
      <div v-if="stripShown || item === 'strength'" class="col under">
        <ProteinKey v-if="item === 'strength' && proteinShown" :target="keyTarget" />
        <StripRow
          v-if="stripShown" tappable :segs="strip(plotW).segs" :names="strip(plotW).names" role="group" aria-label="Plans" data-plan-row
          @tap="tapBlock"
        />
        <StripRow v-if="item === 'strength'" :segs="dietSegs(perDay)" aria-label="Diet phases" data-phases />
      </div>
    </template>

    <template #below="{ page: item }">
      <div v-if="item === 'strength'" class="col rows" data-strength-rows>
        <template v-if="!picked">
          <div class="srow row"><span class="t-label grow">Push · Pull · Legs</span><span class="t-label tnum">{{ groups.push }} · {{ groups.pull }} · {{ groups.legs }}</span></div>
          <div v-if="cutting" class="srow row">
            <button type="button" class="row lift grow" data-diet-row @click.stop="openCut(cutting.value)">
              <span class="col grow lname">
                <span class="row dline"><span class="t-label ell">{{ cutting.label }}</span><span v-if="cutting.steep" class="tag t-capn" data-steep>steep</span></span>
                <span class="t-capn c2 tnum">{{ cutting.text }}</span>
              </span>
              <span class="t-label tnum best">{{ cutting.value }}</span>
              <Icon name="right" :size="16" class="c3" />
            </button>
          </div>
          <div v-else class="srow row" data-diet-row><span class="t-label grow ell">{{ diet.label }}</span><span class="t-label tnum">{{ diet.value }}</span></div>
          <div class="srow row"><span class="t-label grow">Upper · Lower</span><span class="t-label tnum">{{ groups.upper }} · {{ groups.legs }}</span></div>
        </template>
        <template v-else>
          <!-- Always three rows, so picking a muscle with fewer lifts doesn't move what's under it. -->
          <div v-for="index in 3" :key="index" class="srow row">
            <button v-if="lifts[index - 1]" type="button" class="row lift grow" :data-lift-row="lifts[index - 1].id" @click.stop="openExercise(lifts[index - 1].id)">
              <span class="col grow lname"><span class="t-label ell">{{ lifts[index - 1].name }}</span><span class="t-capn c2">{{ liftSub(lifts[index - 1].id, lifts[index - 1].sub) }}</span></span>
              <span class="t-label tnum best">{{ lifts[index - 1].best }}</span>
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
        <div v-for="(row, at) in grid.rows" :key="row.name" class="grow-row row" :data-grid-row="row.name" :data-behind="ringed[at] ? 'yes' : undefined">
          <span class="t-capn gname">{{ row.name }}</span>
          <span class="gmark"><template v-if="ringed[at]"><BehindRing /><span class="sr-only">, left behind</span></template></span>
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
          <span class="gmark" />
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
/* The map takes the page's spare height (This week's grid is taller) and the width the summary leaves, centred in
   it: a size container, so the figures never feed back into the page's height. */
.stop { gap: var(--space-m); align-items: stretch; flex-wrap: nowrap; flex: 1 0 auto; min-height: var(--muscle-map-height); }
.map {
  container-type: size; flex: 1 1 0; min-width: 0; gap: var(--space-xs); justify-content: center; align-items: center; flex-wrap: nowrap;
}
/* Cropped to the figure (x 12–88 of 100), so its height, not its empty sides, takes the width. */
.map svg { height: min(100cqh, (100cqw - var(--space-xs)) / 2 * 210 / 76); aspect-ratio: 76 / 210; display: block; flex: none; }
.map path { transition: fill 0.15s; }
.hatch { pointer-events: none; }
.stall { color: var(--text-primary); }
.hatchkey {
  display: inline-block; width: 14px; height: 8px; margin-right: var(--space-xs); border-radius: 2px;
  background: repeating-linear-gradient(135deg, var(--color-hit) 0 1.6px, transparent 1.6px 4.2px);
}
/* A fixed width, so a longer muscle name doesn't move the map. */
.sum { gap: 2px; min-width: 0; flex: 0 0 min(9rem, 48%); justify-content: center; }
.who { min-height: 1lh; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.big { font-size: 2rem; line-height: 1.1; font-weight: 650; }
.since { min-height: 1lh; }
.chg { min-height: 1lh; color: var(--color-hit); }
.from { flex-wrap: nowrap; white-space: nowrap; min-width: 0; }
.verdict { gap: 2px; min-height: calc(3lh + 4px); }
/* A lift's name keeps to the first of the note's lines. */
.note > span { display: block; }
.key { gap: 3px; align-items: center; margin-top: var(--space-2xs); }
.key i { width: 14px; height: 8px; border-radius: 2px; display: block; }
.key span { margin-left: 4px; }
.key span + i { margin-left: var(--space-xs); }
.t1 { background: color-mix(in srgb, var(--color-hit) 22%, var(--color-border)); }
.t2 { background: color-mix(in srgb, var(--color-hit) 45%, var(--color-border)); }
.t3 { background: color-mix(in srgb, var(--color-hit) 72%, var(--color-border)); }
.t4 { background: var(--color-hit); }
.pale { background: color-mix(in srgb, var(--color-hit) 30%, var(--color-track)); }
/* The plan strip and the diet ribbon (StripRow), pulled up under the chart's dates. */
.under { gap: var(--space-xs); margin-top: calc(-1 * var(--space-xs)); }
.rows { gap: 0; }
/* A 44px button and the line above it: a row with none is as tall, so picking a muscle moves nothing. */
.srow { min-height: calc(var(--control-hit) + 1px); gap: var(--space-s); align-items: center; flex-wrap: nowrap; border-top: 1px solid var(--color-border); }
.lift { gap: var(--space-s); align-items: center; flex-wrap: nowrap; min-height: var(--control-hit); min-width: 0; padding: 0; background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lname { gap: 0; min-width: 0; }
.dline { gap: var(--space-s); flex-wrap: nowrap; min-width: 0; }
.best { white-space: nowrap; }

/* This week: six tiles, your plans' lines, the grid. */
.weektop { gap: var(--space-s); }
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
/* The ring's column, kept on every row so a ring coming or going moves nothing. */
.gmark { width: 8px; flex: none; display: flex; margin-left: calc(-1 * var(--space-xs)); }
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
/* The summary's text is too wide to sit beside the map: it goes under it, and the map takes the room above. */
html.dt-xl .dline { flex-wrap: wrap; gap: 0 var(--space-s); }
html.dt-xl .dline .ell { white-space: normal; }
html.dt-xl .stop { flex-direction: column; }
html.dt-xl .map { flex: 1 1 0; min-height: var(--muscle-map-height); width: 100%; }
html.dt-xl .sum { flex: none; max-width: 100%; }
</style>
