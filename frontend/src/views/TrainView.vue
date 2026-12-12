<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import CappedList from "../components/CappedList.vue";
import Icon from "../components/Icon.vue";
import OfflineLine from "../components/OfflineLine.vue";
import { todayInZone } from "../lib/dates";
import { EXERCISE_AREAS } from "../lib/exercises";
import { answersOf, dayLabel, droppingLine, lighterOffer, nextLine, PLAN_KINDS, planLine, planName, projectDays, returnChoices, returnLine, type ReturnChoice, upNext, weekLine } from "../lib/plan";
import { kindIcon, pastNames } from "../lib/planHistory";
import { planBehindLine, trainingChanges, trainingFrom, usingLine } from "../lib/training";
import { DONE_ALREADY, lastWorkout, repeatName, startText, trainCards, weekDiscs } from "../lib/train";
import { historyLine, shortDay, workoutStatus, workoutTotals } from "../lib/workout";
import { describe, loadDescribe } from "../state/describe";
import { exercises, loadExercises } from "../state/exercises";
import { answerReturn, endPlan, loadPastPlans, loadPlan, pastPlans, plan, setLighter } from "../state/plan";
import { training } from "../state/training";
import { deviceTimeZone } from "../state/profile";
import { loadHistory, newPast, openPast, quickStart, readyQuickAdd, repeatWorkout, skipPlanWorkout, startPlanWorkout, unskipPlanWorkout, workout, workoutHistory } from "../state/workout";
import { openExercises, openImport, openPastPlans, openPlan, openPlanAfresh, openPlans, openPlanUpdate, openPlanView, openPlanWorkout, openTraining, openWorkout, toast, toastError } from "../ui";

// Training (docs/training.md): start or resume a workout, the plan and the history. The exercise library is its own
// sheet behind the search button; the list still loads here, for the names on the plan and in history.
const now = ref(Date.now());
let timer: number | undefined;
onMounted(() => {
  void loadExercises();
  void loadHistory();
  void loadPlan();
  void loadPastPlans();
  void loadDescribe();
  timer = window.setInterval(() => (now.value = Date.now()), 1000);
});
onBeforeUnmount(() => window.clearInterval(timer));

const status = computed(() => (workout.active ? workoutStatus(workout.active, now.value) : ""));
/** Your training's answers the plan was made without (README → Your training): Update plan brings it up to them. */
const behind = computed(() => (plan.current ? trainingChanges(trainingFrom(answersOf(plan.current)), training.value) : []));

/** Quick start: the workout starts now and opens on its timeline, empty, ready for + Exercise. */
function start() {
  quickStart();
  openWorkout();
}

/** Opens Describe a workout: type what you did or will do, and the exercises found start the workout. */
function startDescribed() {
  readyQuickAdd();
  openWorkout("describe");
}

const cards = computed(() => trainCards({
  active: !!workout.active,
  planState: plan.state,
  hasPlan: !!plan.current,
  historyState: workoutHistory.state,
  historyRows: workoutHistory.rows.length,
  waiting: workout.pending.length,
}));
// Repeat: the last workout done, again, off the plan.
const again = computed(() => lastWorkout(workout.pending, workoutHistory.rows));
const startCopy = computed(() => startText(!!plan.current, describe.available, again.value));
const repeating = ref(false);
async function repeat() {
  if (!again.value || repeating.value) return;
  repeating.value = true;
  await repeatWorkout(again.value);
  repeating.value = false;
  openWorkout();
}
const areas = EXERCISE_AREAS.filter((area) => area.id !== "all");

/** Something logged, saved or waiting to send: Import offers more of it rather than asking if you trained before. */
const hasHistory = computed(() => workoutHistory.rows.length > 0 || workout.pending.length > 0);

// Up next: the plan's next workout, counting finished ones still waiting to send.
const next = computed(() => {
  if (!plan.current) return null;
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  return upNext(plan.current, waiting);
});
/** The live workout is this one: Resume instead of Start, and no Skip. */
const nextRunning = computed(() => !!next.value && workout.active?.plan?.position === next.value.position && workout.active.plan.workoutId === next.value.workout.id);
const skipping = ref(false);

// The calendar: Up next and the ones after it on your coming training days, a week's worth.
const today = computed(() => todayInZone(deviceTimeZone(), new Date(now.value)));
const doneToday = computed(() =>
  workoutHistory.rows.some((row) => row.planWorkoutId != null && row.date === today.value)
  || workout.pending.some((draft) => draft.plan && draft.date === today.value));
const coming = computed(() => (plan.current && next.value ? projectDays(plan.current, next.value, today.value, doneToday.value, plan.current.weekdays.length) : []));
const nextDay = computed(() => (coming.value[0] ? dayLabel(coming.value[0].date, today.value) : ""));
// This week under Up next: days trained, skipped, today and the plan's coming days.
const week = computed(() => {
  const done = [...workoutHistory.rows.filter((row) => row.status === "done").map((row) => row.date), ...workout.pending.map((draft) => draft.date)];
  const skipped = workoutHistory.rows.filter((row) => row.status === "skipped").map((row) => row.date);
  return weekDiscs(today.value, coming.value, done, skipped);
});

function startNext() {
  if (!next.value) return;
  if (!workout.active) startPlanWorkout(next.value);
  openWorkout();
}

// A lighter week early (docs/training.md, Rules → A lighter week early): offered when several lifts dropped two
// sessions running; Go lighter takes it now, and Undo gives it back until a workout of it is done or skipped.
const offerFor = (lighter: boolean) => {
  if (!plan.current || !next.value) return null;
  const dropping = lighterOffer(plan.current, { week: next.value.week, lighter });
  return dropping ? droppingLine(dropping.map(nameOf)) : null;
};
const offer = computed(() => (next.value ? offerFor(next.value.lighter) : null));
const undoable = computed(() => !!next.value?.early && plan.current?.lighterFrom === next.value.position);
const AFTER_LIGHTER = "After it, a new block starts at week 1";
// Go lighter and Undo swap the offer and the line after it in one slot, as tall as the taller, so the buttons stay put.
const hiddenLine = computed(() => (offer.value ? AFTER_LIGHTER : undoable.value ? offerFor(false) : null));

// Back after a break (docs/training.md → Long breaks): Up next asks once how the plan goes on, instead of the workout.
// Change brings the question back until the first workout back is done.
const asking = computed(() => !!plan.current?.back && plan.current.back.choice == null && !nextRunning.value);
const choices = computed(() => (next.value && plan.current ? returnChoices(next.value, plan.current.blockWeeks) : []));
const confirmingEnd = ref(false);
async function choose(id: ReturnChoice) {
  if (id === "end") { confirmingEnd.value = true; return; }
  confirmingEnd.value = false;
  if (id === "new") { openPlanAfresh(); return; }
  const error = await answerReturn(id);
  if (error) toastError(error);
}
async function changeReturn() {
  const error = await answerReturn(null);
  if (error) toastError(error);
}
async function endFromReturn() {
  const error = await endPlan();
  confirmingEnd.value = false;
  if (error) toastError(error);
  else toast("Plan ended");
}

async function goLighter(position: number | null) {
  const error = await setLighter(position);
  if (error) toastError(error);
}

async function skipNext() {
  const current = next.value;
  if (!current || skipping.value) return;
  skipping.value = true;
  const result = await skipPlanWorkout(current);
  skipping.value = false;
  if ("error" in result) {
    toastError(result.error);
    return;
  }
  toast(`Skipped ${current.workout.name}`, {
    label: "Undo",
    run: () => {
      void unskipPlanWorkout(result.id).then((ok) => { if (!ok) toastError("Couldn't undo the skip. Try again when you're online."); });
    },
  });
}

// History: the last year, five rows and the rest scrolling in the card. Finished workouts still waiting to send show first.
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const waitingRows = computed(() => workout.pending.map((draft) => ({
  id: draft.id,
  date: draft.date,
  line: historyLine({ exercises: draft.exercises.map((exercise) => exercise.exerciseId), ...totalsOf(draft) }, nameOf),
})));
function totalsOf(draft: (typeof workout.pending)[number]) {
  const totals = workoutTotals(draft);
  return { sets: totals.sets, volumeKg: totals.volumeKg, metres: totals.metres };
}
const rows = computed(() => workoutHistory.rows);

async function openRow(id: string) {
  if (await openPast(id, true)) openWorkout();
  else toastError("That workout needs a connection to open.");
}

function logPast() {
  newPast();
  openWorkout();
}
</script>

<template>
  <main class="screen train">
    <header class="screen-head">
      <h1 class="t-title grow">Train</h1>
      <button type="button" class="cbtn hbtn" aria-label="Exercises" data-open-exercises @click="openExercises('all', true)"><Icon name="search" :size="18" /></button>
    </header>
    <OfflineLine />

    <!-- A workout going on: the Home training card's look, with Resume. -->
    <section v-if="cards.inProgress" class="card prompt row" aria-labelledby="workout-title" data-workout-card>
      <span class="tdisc" aria-hidden="true"><Icon name="dumbbell" :size="18" :sw="2.2" /></span>
      <span class="col grow g2">
        <h2 id="workout-title" class="t-bodys m0">{{ workout.active?.name ?? "Workout" }} {{ workout.active?.startedAt ? "in progress" : "ready" }}</h2>
        <span class="t-capn c2">{{ status }}</span>
      </span>
      <button type="button" class="btn sm primary t-label" @click="openWorkout()"><Icon name="play" :size="14" /> {{ workout.active?.startedAt ? "Resume" : "Open" }}</button>
    </section>

    <!-- Start one now (live): empty, described in words, or the last one again. Home's "Log your first food today"
         shape. Under it, in the same shape, one done already (Log a workout). -->
    <div v-if="cards.start" class="card prompt startcard" data-start-workout>
      <div class="row startrow">
        <span class="tdisc" aria-hidden="true"><Icon name="bolt" :size="18" /></span>
        <button type="button" class="ptext col grow" @click="start">
          <span class="t-bodys">{{ startCopy.title }}</span>
          <span class="t-capn c2">{{ startCopy.caption }}</span>
        </button>
        <span class="apill" role="group" :aria-label="startCopy.title">
          <button type="button" aria-label="Empty workout" data-start-empty @click="start"><Icon name="plus" :size="16" :sw="2.6" /></button>
          <button v-if="describe.available" type="button" aria-label="Describe a workout" data-start-describe @click="startDescribed"><Icon name="sparkle" :size="16" /></button>
          <button v-if="again" type="button" :aria-label="`Repeat ${repeatName(again)}`" :disabled="repeating" data-start-repeat @click="repeat"><Icon name="refresh" :size="16" /></button>
        </span>
      </div>
      <div class="row startrow donerow" data-start-past>
        <span class="tdisc" aria-hidden="true"><Icon name="cal" :size="18" /></span>
        <button type="button" class="ptext col grow" @click="logPast">
          <span class="t-bodys">{{ DONE_ALREADY.title }}</span>
          <span class="t-capn c2">{{ DONE_ALREADY.caption }}</span>
        </button>
        <button type="button" class="btn sm secondary t-label" data-start-log-past @click="logPast">Log it</button>
      </div>
    </div>

    <!-- Up next: the plan's next workout, with this week above it. -->
    <section v-if="plan.current && next" class="card" aria-labelledby="next-title" data-up-next :data-position="next.position">
      <div class="row thead">
        <h2 id="next-title" class="section-title c2 grow m0">Up next</h2>
        <span v-if="nextDay" class="t-capn c3" data-next-day>{{ nextDay }}</span>
      </div>
      <template v-if="asking && plan.current.back">
        <span class="col g2">
          <span class="t-bodys" data-plan-return-title>Back to your plan?</span>
          <span class="t-capn c2">{{ returnLine(plan.current.back, next, plan.current.blockWeeks) }}</span>
        </span>
        <div class="col rlist" role="group" aria-label="How to go on" data-plan-return>
          <button v-for="row in choices" :key="row.id" type="button" class="row crow" :disabled="plan.saving" :data-return-choice="row.id" @click="choose(row.id)">
            <span class="disc" aria-hidden="true"><Icon :name="row.icon" :size="16" /></span>
            <span class="col g2 grow">
              <span class="t-body">{{ row.title }}</span>
              <span class="t-capn c2">{{ row.sub }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </div>
        <div v-if="confirmingEnd" class="well col g8" role="alertdialog" aria-labelledby="end-title" data-plan-return-end>
          <span id="end-title" class="t-bodys">End your plan?</span>
          <span class="t-capn c2">Workouts you've done stay in History.</span>
          <div class="row g8 nbtns">
            <button type="button" class="btn sm primary t-label" @click="confirmingEnd = false">Keep</button>
            <button type="button" class="btn sm secondary t-label" :disabled="plan.saving" data-plan-return-end-confirm @click="endFromReturn">End plan</button>
          </div>
        </div>
        <span class="t-capn c3">Lifts ease in either way: lighter weights that climb back over a few workouts.</span>
      </template>
      <template v-else>
      <ol class="wkstrip" aria-label="This week" data-week>
        <li v-for="day in week" :key="day.date" class="wkday" :data-state="day.state" :data-date="day.date">
          <span class="t-cap c3" aria-hidden="true">{{ day.letter }}</span>
          <span class="wkdisc t-bodys" aria-hidden="true"><Icon v-if="day.state === 'done'" name="check" :size="16" :sw="2.6" /><template v-else>{{ day.number }}</template></span>
          <span class="sr-only">{{ day.label }}</span>
        </li>
      </ol>
      <span class="col g2">
        <span class="t-bodys">{{ next.workout.name }}</span>
        <span class="t-capn c2">{{ nextLine(next) }}</span>
        <span class="t-capn c2">{{ weekLine(next, plan.current.blockWeeks) }}</span>
        <span v-if="next.workout.exercises.length" class="t-capn c3 names">{{ next.workout.exercises.map((exercise) => nameOf(exercise.exerciseId)).join(" · ") }}</span>
        <span v-if="offer || next.early" class="swap">
          <span v-if="offer" class="row t-capn c2 drop" data-lighter-offer><Icon name="alert" :size="14" class="c2" /> {{ offer }}</span>
          <span v-else class="t-capn c3" data-lighter-after>{{ AFTER_LIGHTER }}</span>
          <span v-if="hiddenLine" class="row t-capn drop ghost" aria-hidden="true"><Icon name="alert" :size="14" /> {{ hiddenLine }}</span>
        </span>
      </span>
      <p v-if="workout.active && !nextRunning" class="t-capn c2 m0">End the workout in progress to start this one.</p>
      <div class="row g8 nbtns">
        <span v-if="nextRunning" class="t-label c2" data-up-next-running>In progress</span>
        <button v-else-if="!next.workout.exercises.length" type="button" class="btn sm primary t-label" :aria-label="`Add exercises to ${next.workout.name}`" data-up-next-fill @click="openPlanWorkout(next.workout.id)"><Icon name="plus" :size="14" /> Add exercises</button>
        <button v-else-if="!workout.active" type="button" class="btn sm primary t-label" :aria-label="`Start ${next.workout.name}`" @click="startNext"><Icon name="play" :size="14" /> Start</button>
        <button v-if="offer && !nextRunning" type="button" class="btn sm secondary t-label" :disabled="plan.saving" data-go-lighter @click="goLighter(next.position)"><Icon name="feather" :size="14" /> Go lighter</button>
        <button v-else-if="undoable && !nextRunning" type="button" class="btn sm secondary t-label" aria-label="Undo the lighter week" :disabled="plan.saving" data-undo-lighter @click="goLighter(null)">Undo</button>
        <button v-if="plan.current.back?.choice && !nextRunning" type="button" class="btn sm secondary t-label" aria-label="Change how the plan goes on" :disabled="plan.saving" data-plan-return-change @click="changeReturn">Change</button>
        <button v-if="!nextRunning" type="button" class="btn sm secondary t-label" :aria-label="`Skip ${next.workout.name}`" :disabled="skipping" @click="skipNext">Skip</button>
      </div>
      </template>
    </section>

    <!-- Your plans: a row each, to its sheet (workouts and history), then Past plans. -->
    <section v-if="plan.current" class="card" aria-labelledby="plans-title" data-plan-card>
      <h2 id="plans-title" class="section-title c2 m0">Your plans</h2>
      <ul class="list prows">
        <li>
          <button type="button" class="row prow" :aria-label="`${planName(plan.current)}: workouts and history`" :data-plan-open="planName(plan.current)" @click="openPlanView()">
            <span class="tdisc" aria-hidden="true"><Icon :name="kindIcon(plan.current.kind)" :size="18" :sw="2.2" /></span>
            <span class="col grow g2">
              <span class="t-bodys">{{ planName(plan.current) }}</span>
              <span v-if="next" class="t-capn c2" data-plan-where>Block {{ next.block }} · week {{ next.week }} of {{ plan.current.blockWeeks }} · {{ next.workout.name }} next</span>
              <span class="t-capn c3">{{ planLine(plan.current) }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
        <li v-if="pastPlans.rows.length">
          <button type="button" class="row prow" data-past-plans @click="openPastPlans">
            <span class="tdisc" aria-hidden="true"><Icon name="clock" :size="18" /></span>
            <span class="col grow g2">
              <span class="t-bodys">Past plans · {{ pastPlans.rows.length }}</span>
              <span class="t-capn c2">{{ pastNames(pastPlans.rows) }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
    </section>
    <!-- Make a plan: one row. Goal and days are asked in the sheet, with the week they make. Past plans under it. -->
    <div v-else-if="cards.makePlan" class="card prompt startcard" data-plan-card>
      <div class="row startrow">
        <span class="tdisc" aria-hidden="true"><Icon name="layers" :size="18" /></span>
        <button type="button" class="ptext col grow" @click="openPlan()">
          <span class="t-bodys">Make a plan</span>
          <span class="t-capn c2">Workouts for your week that get harder week by week</span>
        </button>
        <button type="button" class="btn sm primary t-label" data-see-plan @click="openPlan()">Make one</button>
      </div>
      <button v-if="pastPlans.rows.length" type="button" class="row startrow donerow prow" data-past-plans @click="openPastPlans">
        <span class="tdisc" aria-hidden="true"><Icon name="clock" :size="18" /></span>
        <span class="ptext col grow">
          <span class="t-bodys">Past plans · {{ pastPlans.rows.length }}</span>
          <span class="t-capn c2">Use one again, or see how it went</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </button>
    </div>

    <section v-if="cards.history" class="card" aria-labelledby="history-title" data-workout-history>
      <div class="chead">
        <h2 id="history-title" class="section-title c2 grow">History</h2>
        <button type="button" class="btn sm secondary t-label" @click="logPast"><Icon name="plus" :size="14" /> Log past</button>
      </div>
      <p v-if="workout.pending.length" class="t-capn c2 m0" role="status">
        {{ workout.pending.length === 1 ? "1 workout is" : `${workout.pending.length} workouts are` }} waiting to send. They go when you're back online.
      </p>
      <CappedList v-if="waitingRows.length || rows.length" tag="ul" :max-rows="5" :watch-key="waitingRows.length + rows.length" class="list" data-history-list>
        <li v-for="row in waitingRows" :key="row.id" class="row hrow waiting">
          <span class="col grow text">
            <span class="t-body">{{ shortDay(row.date) }} <span class="t-label c2">· waiting</span></span>
            <span class="t-label c2 line">{{ row.line }}</span>
          </span>
        </li>
        <li v-for="row in rows" :key="row.id">
          <button type="button" class="row hrow" :data-workout-row="row.id" @click="openRow(row.id)">
            <span class="col grow text">
              <span class="t-body">{{ row.name ?? shortDay(row.date) }}<span v-if="row.name" class="t-label c2"> · {{ shortDay(row.date) }}</span></span>
              <span class="t-label c2 line">{{ historyLine(row, nameOf) }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </CappedList>
      <div v-else-if="workoutHistory.state === 'failed'" class="row note">
        <span class="t-label c2 grow">Couldn't load your workouts.</span>
        <button type="button" class="btn sm secondary t-label" @click="loadHistory">Try again</button>
      </div>
      <p v-else class="t-capn c2 m0" data-history-empty>Workouts you finish show here.</p>
    </section>

    <!-- Your training: what every plan is made from. With a plan made from older answers, Update plan. -->
    <div class="card prompt row" data-training-card>
      <span class="tdisc" aria-hidden="true"><Icon name="user" :size="18" /></span>
      <button type="button" class="ptext col grow" data-training-open @click="openTraining">
        <span class="t-bodys">Your training</span>
        <span class="t-capn c2">{{ usingLine(training) }}</span>
        <span v-if="behind.length" class="t-capn c2" data-training-behind>{{ planBehindLine(behind) }}</span>
      </button>
      <button v-if="behind.length" type="button" class="btn sm primary t-label" data-training-update @click="openPlanUpdate">Update plan</button>
      <button v-else type="button" class="btn sm secondary t-label" aria-label="Change Your training" @click="openTraining">Change</button>
    </div>

    <!-- Import: workouts from Strong or Hevy. With nothing logged yet, it asks if you trained before. -->
    <div class="card prompt row" data-import-card>
      <span class="tdisc" aria-hidden="true"><Icon name="download" :size="18" /></span>
      <button type="button" class="ptext col grow" @click="openImport">
        <span class="t-bodys">Import</span>
        <span class="t-capn c2">{{ hasHistory ? "Bring in workouts from Strong or Hevy" : "Trained before? Bring your history from Strong or Hevy" }}</span>
      </button>
      <button type="button" class="btn sm secondary t-label" aria-label="Import from Strong or Hevy" data-import-open @click="openImport">Import</button>
    </div>

    <!-- The library: plans and exercises to look at. -->
    <section class="card" aria-labelledby="explore-title" data-explore>
      <h2 id="explore-title" class="section-title c2 m0">Explore</h2>
      <button type="button" class="row xrow" data-explore-plans @click="openPlans">
        <span class="tdisc" aria-hidden="true"><Icon name="layers" :size="18" /></span>
        <span class="col grow g2">
          <span class="t-bodys">Plans</span>
          <span class="t-capn c2">{{ PLAN_KINDS.length }} kinds, with a week of each to look at</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </button>
      <button type="button" class="row xrow" data-explore-exercises @click="openExercises()">
        <span class="tdisc" aria-hidden="true"><Icon name="dumbbell" :size="18" :sw="2.2" /></span>
        <span class="col grow g2">
          <span class="t-bodys">Exercises</span>
          <span class="t-capn c2">{{ exercises.state === "ready" ? `${exercises.items.length} with photos and how-tos` : "With photos and how-tos" }}</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </button>
      <div class="xareas" role="group" aria-label="Exercises by body area">
        <button v-for="area in areas" :key="area.id" type="button" class="chip t-label" :data-explore-area="area.id" @click="openExercises(area.id)">{{ area.label }}</button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.m0 { margin: 0; }
/* Profile's header buttons: grey, and the last one's face lines up with the cards' edge. */
.hbtn { color: var(--text-secondary); }
.hbtn:last-child { margin-right: calc((var(--control-s) - var(--control-hit)) / 2); }
.g2 { gap: var(--space-2xs); min-width: 0; }
.dt-xl .card.prompt { flex-wrap: wrap; }
/* Quick start over Done already: two rows of the prompt's shape in one card, a hairline between. */
.card.prompt.startcard { flex-direction: column; align-items: stretch; gap: var(--space-s); }
.startrow { gap: var(--space-m); align-items: center; flex-wrap: nowrap; }
.donerow { border-top: 1px solid var(--color-border); padding-top: var(--space-s); }
.dt-xl .startrow { flex-wrap: wrap; }
/* At XL the library row keeps its disc beside the words; only the words wrap. */
.dt-xl .xrow { flex-wrap: nowrap; }
/* Explore: a library row, then its body areas as chips that open it there. */
.xrow { width: 100%; min-height: 56px; gap: var(--space-m); padding: 0; background: none; border: 0; color: inherit; text-align: left; flex-wrap: nowrap; }
.xareas { display: flex; flex-wrap: wrap; column-gap: var(--space-xs); margin-block: calc((var(--control-hit) - var(--control-chip)) / -2); }
/* Your plans: a row per plan, then Past plans, a hairline between. */
.prows > li + li { border-top: 1px solid var(--color-border); }
.prow { width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; background: none; border: 0; color: inherit; text-align: left; }
.startcard > .prow.donerow { border-top: 1px solid var(--color-border); padding: var(--space-s) 0 0; min-height: 0; }
.g8 { gap: var(--space-s); }
.nbtns { flex-wrap: wrap; }
.drop { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; }
.swap { display: grid; }
.swap > * { grid-area: 1 / 1; }
.ghost { visibility: hidden; }
.thead { gap: var(--space-s); flex-wrap: nowrap; }
.names { overflow-wrap: anywhere; }
.list, :deep(.list) { list-style: none; margin: 0; padding: 0; }
.hrow {
  width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap;
  background: none; border: 0; border-bottom: 1px solid var(--color-border); color: inherit; text-align: left;
}
.list > li:last-child > .hrow, .list > li.hrow:last-child { border-bottom: 0; }
.text { gap: var(--space-2xs); min-width: 0; }
.line { overflow-wrap: anywhere; }
.note { padding-block: var(--space-m); gap: var(--space-s); }
/* Back after a break: the plan's choices as rows, a disc, the words, a chevron. */
.rlist { gap: 0; }
.crow {
  width: 100%; min-height: var(--control-hit); gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; align-items: center;
  background: none; border: 0; border-bottom: 1px solid var(--color-border); color: inherit; text-align: left;
}
.crow:last-child { border-bottom: 0; }
</style>
