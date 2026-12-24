<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import ChartCard from "./ChartCard.vue";
import FlatLine from "./FlatLine.vue";
import Icon from "./Icon.vue";
import InfoTip from "./InfoTip.vue";
import PlanTints from "./PlanTints.vue";
import SeriesChart from "./SeriesChart.vue";
import StripRow from "./StripRow.vue";
import { getExerciseNumbers, type ExerciseNumbersResponse } from "../api";
import { dayMonth } from "../lib/dates";
import {
  axisText, chartDays, pageInfo, pagesFor, pageTitle, readoutOf, recordRows, repEstimates, repLabel, repRows, repsText, seriesOf, statsOf, stripOf, valueText, workoutRows,
  type ChartDay,
} from "../lib/exerciseNumbers";
import type { ExerciseMeasure } from "../lib/exercises";
import { flagged, shortText } from "../lib/plateau";
import { planBands, plansOf, STRIP_INFO } from "../lib/planBands";
import { WINDOW_DAYS } from "../lib/progressCard";
import type { StripShape } from "../lib/progressWindow";
import type { RecordKind } from "../lib/trainingNumbers";
import { useChartHold } from "../lib/useChartHold";
import { useChartWindow } from "../lib/useChartWindow";
import { usePlanStrip } from "../lib/usePlanStrip";
import { numbersAtHand, trainingNumbers } from "../state/behind";
import { connection } from "../state/connection";
import { loadPlanBlocks, planBlocks } from "../state/planBlocks";
import { plateau, usePlateau } from "../state/plateau";
import { openPast } from "../state/workout";
import { openBlockReview, openPlanView, openWorkout, toastError, ui } from "../ui";

// The exercise page's Numbers (README → Exercise library → Numbers): the Home Progress card with a page per record
// the exercise keeps, then its records, the best weight for each rep count, and its workouts in the dates in view.
const props = defineProps<{ exerciseId: string; measure: ExerciseMeasure }>();

const rangeKey = "gymbro-exercise-range";
const RANGES = [
  { value: "30d", label: "30d" },
  { value: "90d", label: "90d" },
  { value: "6m", label: "6m" },
  { value: "all", label: "All" },
] as const;
function readRange(): string {
  try {
    const stored = localStorage.getItem(rangeKey);
    if (stored && RANGES.some((item) => item.value === stored)) return stored;
  } catch {
    // 90d either way.
  }
  return "90d";
}

const answer = ref<ExerciseNumbersResponse | null>(null);
const state = ref<"loading" | "ready" | "failed">("loading");
/** Whether the training numbers were here when the page was drawn: ones that land later would move it, so they wait for the next time. */
const drawnWith = ref(false);
let latest = 0;
async function load(id: string) {
  const ticket = ++latest;
  state.value = "loading";
  answer.value = null;
  try {
    // An exercise's whole history is small: one load serves every range and every move through time.
    const [next] = await Promise.all([getExerciseNumbers(id, "all"), numbersAtHand()]);
    if (ticket !== latest) return;
    drawnWith.value = plateau.value != null;
    answer.value = next;
    state.value = "ready";
  } catch {
    if (ticket === latest) state.value = "failed";
  }
}

// Whether the lift is stuck, and which of its days were light, come from the training numbers
// (docs/training.md → Stuck lifts): the page's own answer says neither.
usePlateau();
const lightDays = computed(() => new Set(
  trainingNumbers.value?.lifts.find((lift) => lift.exerciseId === props.exerciseId)?.points.flatMap((point) => (point.light ? [point.date] : [])),
));
const read = computed(() => (drawnWith.value ? plateau.value?.lifts[props.exerciseId] : undefined));
/** The records "no new best" would deny: a workout's totals aren't among them. */
const BESTS: readonly RecordKind[] = ["estimatedMax", "heaviest", "mostReps"];
const bestSince = computed(() => {
  const since = read.value?.since;
  return since != null && !!answer.value?.days.some((day) => day.date > since && day.new.some((kind) => BESTS.includes(kind)));
});
const mark = computed(() => (flagged(read.value) && answer.value ? { from: read.value.since, to: answer.value.to, text: shortText(read.value) } : null));

const LIGHT_INFO = "A pale dot is a workout in a light week, left out of the line.";
const range = ref(readRange());
const days = computed<ChartDay[]>(() => (answer.value ? chartDays(answer.value.days, answer.value.to, lightDays.value) : []));
const win = useChartWindow<ChartDay>(() => days.value, range);
const { pan, span, length, stripSpanDays, stripDays, shownOffset, first, last, periodText } = win;

const pages = computed(() => pagesFor(props.measure));
const titles = computed(() => pages.value.map(pageTitle));
const pageAt = ref(0);
const page = computed<RecordKind>(() => pages.value[pageAt.value] ?? pages.value[0]);
const card = ref<{ go: (index: number, behavior?: ScrollBehavior) => void } | null>(null);

watch(() => props.exerciseId, (id) => {
  pageAt.value = 0;
  win.backToNow();
  void load(id);
  void loadPlanBlocks();
}, { immediate: true });

function pickRange(value: string) {
  if (value === range.value) return;
  win.setRange(value);
  try {
    localStorage.setItem(rangeKey, value);
  } catch {
    // The pick still applies for this visit.
  }
}

const strips = computed(() => Object.fromEntries(pages.value.map((kind) => [kind, stripOf(kind, stripDays.value)])) as Record<RecordKind, StripShape>);
const records = computed(() => answer.value?.records ?? []);
const stats = (kind: RecordKind) => statsOf(kind, win.days.value, records.value);

const { held, readout, chartRef, end } = useChartHold(
  win,
  (kind, index) => readoutOf(kind as RecordKind, win.days.value, index),
  () => range.value !== "all" || win.days.value.length <= WINDOW_DAYS,
);
onBeforeUnmount(() => {
  end();
  win.stop();
});

const message = computed(() => {
  if (state.value === "loading") return "Loading numbers…";
  if (state.value === "failed") return connection.offline ? "These numbers aren't on this phone yet. They load when you're back online." : "The numbers couldn't be loaded.";
  return null;
});

// ---- The plan strip and the tint behind the line (docs/training.md → Plans on the charts) ----
/** The plans this exercise's workouts were done from, a band a block. */
const bands = computed(() => (answer.value ? planBands(plansOf(planBlocks.plans, answer.value.days), answer.value.to) : []));
const windowDates = computed(() => win.days.value.map((day) => day.date));
/** The days on screen: All scrolls past 6 months, and the strip and tint follow it. */
const shownDates = computed(() => {
  const shown = span.value;
  return shown ? windowDates.value.filter((date) => date >= shown.from && date <= shown.to) : windowDates.value;
});
/**
 * The strip's row: there once the exercise has a workout from a plan, kept while the plans load (its days say so
 * first), so it doesn't push the page down when they come.
 */
const stripShown = computed(() => bands.value.length > 0 || ((planBlocks.state === "idle" || planBlocks.state === "loading") && !!answer.value?.days.some((day) => day.planId)));
const { tints, strip, bandOf } = usePlanStrip(() => shownDates.value, () => bands.value, () => readout.value?.date);
/** A finished block opens its review over the page; the block you're in opens the plan. */
function tapBlock(key: string) {
  const band = bandOf(key);
  if (!band) return;
  if (band.verdict) openBlockReview(band.planId, band.block, "exercise");
  else openPlanView(band.planId);
}

const recordList = computed(() => recordRows(records.value, pages.value));
const repList = computed(() => repRows(answer.value?.repRecords ?? []));
const repGuesses = computed(() => repEstimates(answer.value?.repRecords ?? [], records.value));
const workouts = computed(() => (answer.value && first.value ? workoutRows(answer.value.days, first.value, last.value, props.measure) : []));

/** A record's row shows its page on the card. */
function showPage(index: number) {
  if (index < 0) return;
  card.value?.go(index);
}
/** A workout opens as History opens it; not over a workout being logged, which the workout sheet holds. */
const canOpen = computed(() => ui.sheet !== "workout");
async function openRow(id: string) {
  if (await openPast(id, true)) openWorkout();
  else toastError("That workout needs a connection to open.");
}
</script>

<template>
  <div class="col numbers" data-exercise-numbers>
    <section v-if="state === 'ready' && !answer?.days.length" class="col empty" data-numbers-empty>
      <span class="t-body">No numbers yet</span>
      <span class="t-label c2">Your records, a chart and each workout show here after the first one.</span>
    </section>

    <template v-else>
      <ChartCard
        ref="card"
        class="xcard"
        label="Numbers"
        :title="pageTitle(page)"
        :period="periodText"
        :moved="shownOffset > 0"
        :ranges="RANGES"
        :range="range"
        :pages="pages"
        :names="titles"
        :page="page"
        :start="0"
        :message="message"
        panels-label="Exercise charts"
        :strips="strips"
        :strip-span="stripSpanDays"
        :length="length"
        :offset="shownOffset"
        :stats="stats"
        :held="held"
        :readout="readout"
        :chart-ref="chartRef"
        data-exercise-card
        @update:range="pickRange"
        @now="win.backToNow"
        @page="(index) => (pageAt = index)"
        @move="win.moveTo"
      >
        <!-- Every page has its ⓘ, so the title row is the same on all of them. -->
        <template #info="{ page: kind }">
          <InfoTip :label="`About ${pageTitle(kind)}`">{{ pageInfo(kind) }}{{ kind === "estimatedMax" && lightDays.size ? ` ${LIGHT_INFO}` : "" }}{{ bands.length ? ` ${STRIP_INFO}` : "" }}</InfoTip>
        </template>
        <template #chart="{ page: kind }">
          <PlanTints :tints="bands.length ? tints : []">
            <SeriesChart
              v-model:pan="pan"
              :days="seriesOf(kind, win.days.value)"
              :range="range"
              :title="pageTitle(kind)"
              :selected="readout?.date ?? ''"
              :format="(value) => valueText(kind, value)"
              :axis="(value) => axisText(kind, value)"
              empty="No workouts in these dates."
              :mark="kind === 'estimatedMax' ? mark : null"
              @span="span = $event"
            />
          </PlanTints>
        </template>
        <!-- The plans this exercise was done from, a block a segment; there at every range once there's one. -->
        <template #under="{ plotW }">
          <StripRow
            v-if="stripShown" class="plans" tappable :segs="strip(plotW).segs" :names="strip(plotW).names"
            role="group" aria-label="Plans" data-plan-row @tap="tapBlock"
          />
        </template>
      </ChartCard>

      <template v-if="answer">
        <FlatLine v-if="drawnWith" :exercise-id="exerciseId" :read="read" :best="bestSince" />

        <section v-if="recordList.length" class="col" aria-labelledby="ex-records">
          <h3 id="ex-records" class="t-label c2 m0 sect">Records</h3>
          <div class="col rows" data-exercise-records>
            <button
              v-for="row in recordList" :key="row.kind" type="button" class="row rrow" :disabled="row.page < 0"
              :data-record="row.kind" @click="showPage(row.page)"
            >
              <span class="col grow g2">
                <span class="t-body">{{ row.label }}</span>
                <span class="t-capn c2">{{ row.sub }}</span>
              </span>
              <span class="t-bodys num">{{ row.value }}</span>
              <span v-if="row.page >= 0" class="sr-only">. Show on the chart</span>
            </button>
          </div>
        </section>

        <section v-if="repList.length" class="col" aria-labelledby="ex-reps">
          <h3 id="ex-reps" class="t-label c2 m0 sect">Best weight for reps</h3>
          <div class="col rows" data-exercise-reps>
            <div v-for="row in repList" :key="row.from" class="row prow">
              <span class="t-body grow">{{ repLabel(row) }}</span>
              <span class="t-capn c2">× {{ row.setReps }} · {{ dayMonth(row.date) }}</span>
              <span class="t-bodys num kgcol">{{ valueText("heaviest", row.kg) }}</span>
            </div>
            <!-- Rep counts not reached yet, greyed: what the est. max puts on them. -->
            <div v-for="row in repGuesses" :key="`e${row.reps}`" class="row prow" :data-rep-estimate="row.reps">
              <span class="t-body c2 grow">{{ repsText(row.reps) }}</span>
              <span class="t-capn c2">{{ row.rough ? "rough estimate" : "estimate" }}</span>
              <span class="t-bodys c2 num kgcol"><span aria-hidden="true">≈ </span><span class="sr-only">about </span>{{ valueText("heaviest", row.kg) }}</span>
            </div>
          </div>
        </section>

        <section class="col" aria-labelledby="ex-workouts">
          <h3 id="ex-workouts" class="t-label c2 m0 sect">Workouts · {{ periodText }}</h3>
          <p v-if="!workouts.length" class="t-label c2 m0">None in these dates.</p>
          <div v-else class="col rows hist" data-exercise-workouts>
            <component
              :is="canOpen ? 'button' : 'div'" v-for="row in workouts" :key="row.workoutId" :type="canOpen ? 'button' : undefined"
              class="row hrow" :data-workout="row.workoutId" @click="canOpen && openRow(row.workoutId)"
            >
              <span class="t-label c2 num when">{{ dayMonth(row.date) }}</span>
              <span class="col grow g2">
                <span class="t-body num">{{ row.sets }}</span>
                <!-- Always a line, so a trophy or a comparison doesn't make the row taller than the next. -->
                <span class="row t-capn tagsline">
                  <span v-if="row.record" class="rec" data-workout-record><Icon name="trophy" :size="12" /> {{ row.record }}</span>
                  <span v-if="row.against" class="c2" data-workout-against>{{ row.record ? "· " : "" }}{{ row.against }}</span>
                  <span v-if="!row.record && !row.against" aria-hidden="true">&nbsp;</span>
                </span>
              </span>
              <span class="t-label c2 num">{{ row.value }}</span>
              <Icon v-if="canOpen" name="right" :size="16" class="c3" />
            </component>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
.numbers { gap: var(--space-l); min-width: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.sect { padding-bottom: var(--space-xs); }
.rows { gap: 0; min-width: 0; }
.rrow, .prow, .hrow { gap: var(--space-m); min-height: var(--control-hit); padding: var(--space-xs) 0; border: 0; border-bottom: 1px solid var(--color-border); background: none; color: inherit; text-align: left; flex-wrap: nowrap; align-items: center; }
.rrow:disabled { opacity: 1; cursor: default; }
.rows > :last-child { border-bottom: 0; }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.kgcol { min-width: 4.5rem; text-align: right; }
.when { width: 3.6rem; flex: none; }
/* Five workouts show; the rest scroll inside the list. */
.hist { max-height: calc(5 * (var(--control-hit) + var(--space-xs) * 2 + 1px)); overflow-y: auto; overscroll-behavior: contain; }
.tagsline { gap: var(--space-xs); flex-wrap: nowrap; min-width: 0; white-space: nowrap; overflow: hidden; }
.rec { display: inline-flex; gap: var(--space-2xs); align-items: center; color: var(--color-action); }
/* Pulled up under the chart's dates, as Home's diet ribbon is. */
.plans { margin-top: calc(-1 * var(--space-xs)); }
.empty { gap: var(--space-xs); padding: var(--space-l) var(--space-m); border-radius: var(--radius-m); background: var(--color-surface-2); }
</style>
