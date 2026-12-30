<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { getTrainingWeeks, type PlanWeekLine } from "../api";
import CappedList from "../components/CappedList.vue";
import Icon from "../components/Icon.vue";
import LifeCard from "../components/LifeCard.vue";
import OfflineLine from "../components/OfflineLine.vue";
import PlanLines from "../components/PlanLines.vue";
import TrainBadge from "../components/TrainBadge.vue";
import UpNextPlan from "../components/UpNextPlan.vue";
import { addDays, todayInZone, weekStart } from "../lib/dates";
import { EXERCISE_AREAS } from "../lib/exercises";
import { growsTag } from "../lib/growth";
import { backOn, busyDays, jointWords, lifeNext, lifeToday, waitWords } from "../lib/life";
import { doneThisWeek, kindOfPlan, planLine, planName, projectDays, whereLine } from "../lib/plan";
import { comingWeek, ownTaper, raceHistoryLine, raceNote } from "../lib/race";
import { kindIcon, pastNames } from "../lib/planHistory";
import { weeksNow } from "../lib/runWeeks";
import { CLASH_SHORT, clashesOf, legsNext, pairLine, sameDayTips, tipLine, weekItems, type Clash } from "../lib/sideBySide";
import { behindNames, planBehindLine, plansBehind, usingLine } from "../lib/training";
import { DONE_ALREADY, lastWorkout, repeatName, startText, trainCards, weekDiscs } from "../lib/train";
import { NUMBERS } from "../lib/trainingNumbers";
import { ownIds } from "../lib/turns";
import { historyLine, shortDay, workoutStatus, workoutTotals } from "../lib/workout";
import { waitingLines } from "../lib/waitingWorkouts";
import { asksLink, historyRowLine } from "../lib/workoutLog";
import { connection } from "../state/connection";
import { describe, loadDescribe } from "../state/describe";
import { exercises, loadExercises } from "../state/exercises";
import { life, loadLife } from "../state/life";
import { loadPastPlans, loadPlan, mainPlanId, pastPlans, plan } from "../state/plan";
import { planNext, planSkip, races, sidePlans, weekOf } from "../state/sideBySide";
import { training } from "../state/training";
import { deviceTimeZone } from "../state/profile";
import { trainingDays } from "../state/trainingDays";
import { loadHistory, newPast, openPast, pendingForPlans, quickStart, readyQuickAdd, repeatWorkout, savedRows, waitingWorkout, workout, workoutHistory } from "../state/workout";
import { openExercises, openFix, openImport, openLife, openPastPlans, openPlanAdd, openPlans, openPlanUpdate, openPlanView, openTraining, openWorkout, toastError } from "../ui";

// Training (docs/training.md): start or resume a workout, the plan and the history. The exercise library is its own
// sheet behind the search button; the list still loads here, for the names on the plan and in history.
const now = ref(Date.now());
let timer: number | undefined;
onMounted(() => {
  void loadExercises();
  void loadHistory();
  void loadPlan();
  void loadLife();
  void loadPastPlans();
  void loadDescribe();
  void loadLines();
  timer = window.setInterval(() => (now.value = Date.now()), 1000);
});
onBeforeUnmount(() => window.clearInterval(timer));

const status = computed(() => (workout.active ? workoutStatus(workout.active, now.value) : ""));
/** The plans made from older answers than Your training's (README → Your training): updated one at a time. */
const behind = computed(() => plansBehind(plan.plans, training.value));
const several = computed(() => plan.plans.length > 1);
const behindText = computed(() => {
  if (!behind.value.length) return "";
  const line = several.value ? behindNames(behind.value.map((item) => planName(item.plan))) : planBehindLine(behind.value[0].changes);
  // Go easy for good (docs/training.md → Life events): the Sore or hurt swaps stay until the plan is updated.
  const kept = [...new Set(life.events.filter((event) => event.kind === "sore" && event.answer === "keep").flatMap((event) => event.joints))]
    .filter((joint) => behind.value.some((item) => !item.plan.goEasy.includes(joint as never)));
  return kept.length ? `${line}${several.value ? "." : ""} Until you update ${behind.value.length > 1 ? "them" : "it"}, the swaps for your ${jointWords(kept)} stay.` : line;
});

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
  hasPlan: plan.plans.length > 0,
  historyState: workoutHistory.state,
  historyRows: workoutHistory.rows.length,
  waiting: workout.pending.length,
}));
// Repeat: the last workout done, again, off the plan.
// A race (docs/training.md → Race day) isn't one to repeat.
const again = computed(() => lastWorkout(workout.pending, savedRows.value.filter((row) => !races.value.some((race) => race.id === row.id))));
const startCopy = computed(() => startText(plan.plans.length > 0, describe.available, again.value));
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

// Up next (docs/training.md → Several plans): each plan's next workout, counting finished ones still waiting to send,
// with its coming days, a week's worth; the plan whose next day is soonest first. Life events shape it (docs/training.md
// → Life events): days the plans wait and a busy week's fewer days are skipped, and the workout is lighter or shorter.
const today = computed(() => todayInZone(deviceTimeZone(), new Date(now.value)));
/** The latest workout done, counting those waiting to send: after resting, the first one back is lighter. */
const lastDone = computed(() => [...workoutHistory.rows.filter((row) => row.status === "done").map((row) => row.date), ...workout.pending.map((draft) => draft.date)]
  .sort().at(-1) ?? null);
const shaped = computed(() => lifeToday(life.events, today.value, lastDone.value));
/** The plans wait today (Away, Not 100% resting): the day they pick up again. */
const backDay = computed(() => backOn(life.events, today.value));
const upNexts = computed(() => {
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  const rows = plan.plans.flatMap((current) => {
    const planned = planNext(current, waiting, today.value);
    if (!planned) return [];
    // Life events, then this week's lighter legs (docs/training.md → Plans side by side).
    const next = legsNext(lifeNext(planned, current, shaped.value), current, plan.week, today.value);
    const ids = ownIds(current);
    const doneToday = workoutHistory.rows.some((row) => row.planWorkoutId != null && ids.has(row.planWorkoutId) && row.date === today.value)
      || workout.pending.some((draft) => draft.plan && ids.has(draft.plan.workoutId) && draft.date === today.value);
    // A plan without blocks (Cardio, Mobility) counts its week instead: done from the history and waiting to send.
    const weekDone = doneThisWeek(ids, [
      ...savedRows.value,
      ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
    ], today.value);
    // With a race about (docs/training.md → Race day), its left-out days stay in, marked, for the strip and the note.
    const all = projectDays(current, next, today.value, doneToday, current.weekdays.length, planSkip(current, today.value, weekDone), weekOf(current.id, today.value), true);
    const coming = all.filter((day) => !day.out);
    // A plan that ends with its race keeps its own day before (docs/training.md → Weeks from an import).
    const weeks = weeksNow(current, pendingForPlans.value);
    const keeps = (day: (typeof all)[number]) => ownTaper(current.workouts, comingWeek(weeks, coming.indexOf(day)), true);
    const note = raceNote(kindOfPlan(current), all, races.value, today.value, keeps);
    return [{ plan: current, next, coming, all, note, day: coming[0]?.date ?? null, weekDone, busyKeep: busyDays(life.events, current.id, today.value) }];
  });
  return rows.sort((a, b) => (a.day ?? "9999") < (b.day ?? "9999") ? -1 : (a.day ?? "9999") > (b.day ?? "9999") ? 1 : 0);
});
/** The workout running is one of a plan's: that plan doesn't ask its break question until it's done. */
const runningIn = (id: string) => {
  const doing = workout.active?.plan;
  const current = plan.plans.find((item) => item.id === id);
  return !!doing && !!current && ownIds(current).has(doing.workoutId);
};
// Back after a break (docs/training.md → Long breaks): one plan asks at a time, the soonest first; the rest wait a line.
// A break told about (Away, Not 100%) isn't asked about: the plan picks up where it was.
const asksBack = (back: (typeof plan.plans)[number]["back"]) => !!back && back.choice == null && !back.told;
const asker = computed(() => upNexts.value.find((row) => asksBack(row.plan.back) && !runningIn(row.plan.id)) ?? null);
const waitingOn = (id: string) => {
  const row = upNexts.value.find((item) => item.plan.id === id);
  if (!asker.value || asker.value.plan.id === id || !asksBack(row?.plan.back)) return null;
  return planName(asker.value.plan);
};
// This week over Up next: days trained, skipped, today and every plan's coming days; with several plans, the
// badge of each day's workouts under it, as Home has them.
const week = computed(() => {
  const done = [...workoutHistory.rows.filter((row) => row.status === "done").map((row) => row.date), ...workout.pending.map((draft) => draft.date)];
  const skipped = workoutHistory.rows.filter((row) => row.status === "skipped").map((row) => row.date);
  const coming = upNexts.value.flatMap((row) => row.coming).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const monday = weekStart(today.value);
  // Race day (docs/training.md → Race day): the race's day is a flag, a day whose heavy legs are left out has a dash.
  const raceOn = Object.fromEntries(races.value.filter((race) => !race.skipped).map((race) => [race.day, race.title]));
  const out = upNexts.value.flatMap((row) => row.all.filter((day) => day.out === "legs").map((day) => day.date));
  return weekDiscs(today.value, coming, done, skipped, waitWords(life.events, Array.from({ length: 7 }, (_, at) => addDays(monday, at))), { races: raceOn, out });
});
const anyOut = computed(() => week.value.some((day) => day.out));
// Your plans this week (docs/training.md → Your plans this week): a line per plan under the week, as the server counts
// it, loaded again when a workout, a plan or a life event changes. Until it loads, its room is kept as the last visit
// had it (or a line a plan), so Up next's rows don't move.
const linesKey = "gymbro-train-plan-lines";
const weekLines = ref<PlanWeekLine[] | null>(null);
const linesKept = (() => {
  try {
    return Number(localStorage.getItem(linesKey)) || 0;
  } catch {
    return 0;
  }
})();
let linesId = 0;
async function loadLines() {
  const id = ++linesId;
  try {
    const got = await getTrainingWeeks("7d");
    if (id !== linesId) return;
    const lines = got.weeks.find((item) => item.start === weekStart(got.to))?.plans ?? [];
    weekLines.value = lines;
    try {
      localStorage.setItem(linesKey, String(lines.length));
    } catch {
      // It still shows.
    }
  } catch {
    if (id === linesId && weekLines.value == null) weekLines.value = [];
  }
}
watch([() => workoutHistory.rows, () => plan.plans, () => life.events], () => void loadLines());
const linesRoom = computed(() => (weekLines.value ? weekLines.value.length : linesKept || plan.plans.length));
const badges = computed(() => (several.value ? trainingDays(today.value) : {}));
// Plans side by side (docs/training.md → Plans side by side): the clashes between plans this week, from today on, a
// line each (two at most) with Fix, and a bar under their days; with none, a tip for days with legs and an easy run.
const sideItems = computed(() => (several.value ? weekItems(sidePlans(today.value), plan.week, today.value) : []));
const clashes = computed(() => clashesOf(sideItems.value, plan.week, today.value));
const clashLines = computed(() => clashes.value.slice(0, NUMBERS.sideBySide.clashLines));
const clashDays = computed(() => new Set(clashes.value.flatMap((clash) => [clash.a.date, clash.b.date])));
const tip = computed(() => (clashes.value.length ? "" : tipLine(sameDayTips(sideItems.value, today.value))));
const more = (clash: Clash) => (clashes.value.length > clashLines.value.length && clash === clashLines.value.at(-1) ? ` · and ${clashes.value.length - clashLines.value.length} more` : "");
const mainId = computed(() => (several.value ? mainPlanId() : null));
const SPAN_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
/** "7 – 13 Dec", or "29 Dec – 4 Jan" across a month. */
const weekSpan = computed(() => {
  const first = week.value[0];
  const last = week.value[week.value.length - 1];
  if (!first || !last) return "";
  const end = SPAN_DAY.format(new Date(`${last.date}T12:00:00`));
  return first.date.slice(0, 7) === last.date.slice(0, 7) ? `${first.number} – ${end}` : `${SPAN_DAY.format(new Date(`${first.date}T12:00:00`))} – ${end}`;
});
/** "Block 1 · week 2 of 6 · Upper B next" on Your plans; "Week 3 · Run next" for a plan without blocks. */
const whereOf = (id: string) => {
  const row = upNexts.value.find((item) => item.plan.id === id);
  return row ? whereLine({ ...row.plan, weeks: weeksNow(row.plan, pendingForPlans.value) }, row.next, today.value) : "";
};

// History: the last year, five rows and the rest scrolling in the card. Finished workouts still waiting to send show first.
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const waitingRows = computed(() => workout.pending.map((draft) => ({
  id: draft.id,
  date: draft.date,
  state: { refused: "couldn't send", sent: "sent", failed: "waiting" }[workout.tries[draft.id]?.kind ?? "failed"],
  refused: workout.tries[draft.id]?.kind === "refused",
  line: waitingLine(draft),
})));
function waitingLine(draft: (typeof workout.pending)[number]) {
  const totals = totalsOf(draft);
  return historyRowLine({ ...draft, sets: totals.sets }, historyLine({ exercises: draft.exercises.map((exercise) => exercise.exerciseId), ...totals }, nameOf));
}
function totalsOf(draft: (typeof workout.pending)[number]) {
  const totals = workoutTotals(draft);
  return { sets: totals.sets, volumeKg: totals.volumeKg, metres: totals.metres };
}
const toSend = computed(() => workout.pending.filter((draft) => waitingWorkout(draft.id)));
const waitingSays = computed(() => waitingLines(toSend.value.map((draft) => workout.tries[draft.id]), connection.offline));
/** Once there were lines, they stay while Train is open: the list under them doesn't move when the last one goes. */
const saysWaiting = ref(false);
watch(() => toSend.value.length, (count) => { if (count) saysWaiting.value = true; }, { immediate: true });
/** How it felt joins the line; a workout off the plans that a plan could count, not answered yet, says Link?. */
const rowLine = (row: (typeof workoutHistory.rows)[number]) => historyRowLine(row, historyLine(row, nameOf));
/** A race's session (docs/training.md → Race day): saved with the race's id, it has a flag and the race's line. */
const raceOf = (row: (typeof workoutHistory.rows)[number]) => races.value.find((race) => race.id === row.id) ?? null;
const asks = (row: (typeof workoutHistory.rows)[number]) => !raceOf(row) && asksLink({
  kind: row.kind, date: row.date, status: row.status, planWorkoutId: row.planWorkoutId,
  planLink: row.planLink === "instead" || row.planLink === "extra" || row.planLink === "none" ? row.planLink : null, planId: row.plan?.id ?? null,
}, plan.plans);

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

    <!-- Life happens: the events on now or coming, above the plans; every plan follows them. -->
    <LifeCard :today="today" />

    <!-- Up next: this week for every plan, then each plan's next workout, soonest first. -->
    <section v-if="upNexts.length" class="card" aria-labelledby="next-title" data-up-next>
      <div class="row thead">
        <h2 id="next-title" class="section-title c2 grow m0">Up next</h2>
        <span v-if="several" class="t-capn c3" data-week-span>{{ weekSpan }}</span>
        <button type="button" class="btn sm secondary t-label" data-life-open @click="openLife()"><Icon name="cal" :size="14" /> Life happens</button>
      </div>
      <div v-if="!asker" class="col weekbox">
      <ol class="wkstrip" aria-label="This week" data-week>
        <li v-for="day in week" :key="day.date" class="wkday" :data-state="day.state" :data-date="day.date" :data-today="day.date === today || undefined">
          <span class="t-cap c3" aria-hidden="true">{{ day.letter }}</span>
          <span class="wkdisc t-bodys" :class="{ racedisc: day.race }" aria-hidden="true" :data-race-day="day.race ? true : undefined"><Icon v-if="day.race" name="flag" :size="16" :sw="2.4" /><Icon v-else-if="day.state === 'done'" name="check" :size="16" :sw="2.6" /><template v-else>{{ day.number }}</template></span>
          <span v-if="several || anyOut" class="row wkbadges" aria-hidden="true"><TrainBadge v-for="(item, at) in (several ? badges[day.date] ?? [] : []).slice(0, 2)" :key="at" :kind="item.kind" :state="item.state" /><span v-if="day.out" class="outmark" data-out-day /></span>
          <span v-if="several" class="cmark" :class="{ on: clashDays.has(day.date) }" aria-hidden="true" :data-clash-day="clashDays.has(day.date) || undefined" />
          <span class="sr-only">{{ day.label }}</span>
        </li>
      </ol>
      <!-- Each plan's own week: its days, and what got done against what it planned. -->
      <PlanLines :lines="weekLines" :today="today" :room="linesRoom" />
      <!-- Plans side by side: a clash a line, two rows tall, with Fix; with none, the order for a day of legs and a run. -->
      <div v-if="clashLines.length || tip" class="col clashes">
        <div v-for="clash in clashLines" :key="clash.key" class="row well clash" data-clash>
          <Icon name="alert" :size="16" class="c2 cicon" />
          <span class="col grow g2 ctext">
            <span class="t-label" data-clash-pair>{{ pairLine(clash) }}</span>
            <span class="t-capn c2">{{ CLASH_SHORT[clash.kind] }}{{ more(clash) }}</span>
          </span>
          <button type="button" class="btn sm secondary t-label" :aria-label="`Fix: ${pairLine(clash)}`" data-clash-fix @click="openFix(clash.key)">Fix</button>
        </div>
        <p v-if="tip" class="t-capn c3 m0 tipline" data-side-tip>{{ tip }}</p>
      </div>
      </div>
      <ul class="list nrows">
        <UpNextPlan
          v-for="row in upNexts" :key="row.plan.id"
          :plan="row.plan" :next="row.next" :day="row.day" :today="today" :several="several"
          :asking="asker?.plan.id === row.plan.id" :waiting-on="waitingOn(row.plan.id)" :back-day="backDay" :busy-keep="row.busyKeep" :moved-from="row.coming[0]?.from ?? null"
          :race-note="row.note"
        />
      </ul>
    </section>

    <!-- Your plans: a row each, to its sheet (workouts and history), then Past plans. -->
    <section v-if="plan.plans.length" class="card" aria-labelledby="plans-title" data-plan-card>
      <div class="chead">
        <h2 id="plans-title" class="section-title c2 grow">Your plans</h2>
        <button type="button" class="btn sm secondary t-label" aria-label="Add a plan" data-plan-add @click="openPlanAdd()"><Icon name="plus" :size="14" /> Add</button>
      </div>
      <ul class="list prows">
        <li v-for="item in plan.plans" :key="item.id">
          <button type="button" class="row prow" :aria-label="`${planName(item)}: workouts and history`" :data-plan-open="planName(item)" @click="openPlanView(item.id)">
            <span class="tdisc" aria-hidden="true"><Icon :name="kindIcon(item.kind)" :size="18" :sw="2.2" /></span>
            <span class="col grow g2">
              <span class="row nhead"><span class="t-bodys">{{ planName(item) }}</span><span v-if="item.id === mainId" class="tag t-capn" data-plan-main>Main</span></span>
              <span v-if="whereOf(item.id)" class="t-capn c2" data-plan-where>{{ whereOf(item.id) }}</span>
              <span class="t-capn c3">{{ planLine(item) }}{{ growsTag(item.priorities) }}</span>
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
        <button type="button" class="ptext col grow" @click="openPlanAdd()">
          <span class="t-bodys">Make a plan</span>
          <span class="t-capn c2">Workouts for your week that get harder week by week</span>
        </button>
        <button type="button" class="btn sm primary t-label" data-see-plan @click="openPlanAdd()">Make one</button>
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
      <p v-if="saysWaiting" class="t-capn c2 m0 tnum" role="status" data-waiting-status>{{ waitingSays[0] }}<br />{{ waitingSays[1] }}</p>
      <CappedList v-if="waitingRows.length || savedRows.length" tag="ul" :max-rows="5" :watch-key="waitingRows.length + savedRows.length" class="list" data-history-list>
        <li v-for="row in waitingRows" :key="row.id">
          <button type="button" class="row hrow" :data-waiting-row="row.id" @click="openRow(row.id)">
            <span class="col grow text">
              <span class="t-body">{{ shortDay(row.date) }} <span class="t-label c2">· <span v-if="row.refused" class="qmark"><Icon name="alert" :size="13" />{{ row.state }}</span><template v-else>{{ row.state }}</template></span></span>
              <span class="t-label c2 line">{{ row.line }}</span>
            </span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
        <li v-for="row in savedRows" :key="row.id">
          <button type="button" class="row hrow" :data-workout-row="row.id" :data-race-row="raceOf(row) ? true : undefined" @click="openRow(row.id)">
            <span v-if="raceOf(row)" class="racedot" aria-hidden="true"><Icon name="flag" :size="14" :sw="2.4" /></span>
            <span class="col grow text">
              <span class="t-body">{{ row.name ?? shortDay(row.date) }}<span v-if="row.name" class="t-label c2"> · {{ shortDay(row.date) }}</span></span>
              <span class="t-label c2 line" :class="{ tnum: raceOf(row) }">{{ raceOf(row) ? raceHistoryLine(raceOf(row)!, races, today) : rowLine(row) }}</span>
            </span>
            <span v-if="asks(row)" class="tag t-label" data-link-ask>Link?</span>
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

    <!-- Your training: what every plan is made from. With plans made from older answers, Update each in turn. -->
    <div class="card prompt row" data-training-card>
      <span class="tdisc" aria-hidden="true"><Icon name="user" :size="18" /></span>
      <button type="button" class="ptext col grow" data-training-open @click="openTraining">
        <span class="t-bodys">Your training</span>
        <span class="t-capn c2">{{ usingLine(training) }}</span>
        <span v-if="behindText" class="t-capn c2" data-training-behind>{{ behindText }}</span>
      </button>
      <button v-if="behind.length" type="button" class="btn sm primary t-label" data-training-update @click="openPlanUpdate(behind[0].plan.id)">{{ several ? `Update ${planName(behind[0].plan)}` : "Update plan" }}</button>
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
      <button type="button" class="row xrow" data-explore-plans @click="openPlans()">
        <span class="tdisc" aria-hidden="true"><Icon name="layers" :size="18" /></span>
        <span class="col grow g2">
          <span class="t-bodys">Plans</span>
          <span class="t-capn c2">Written plans and the ones built for you, each fitted to you</span>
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
.thead { gap: var(--space-s); flex-wrap: nowrap; align-items: center; }
.dt-xl .thead { flex-wrap: wrap; }
.list, :deep(.list) { list-style: none; margin: 0; padding: 0; }
.hrow {
  width: 100%; min-height: 56px; gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap;
  background: none; border: 0; border-bottom: 1px solid var(--color-border); color: inherit; text-align: left;
}
.list > li:last-child > .hrow { border-bottom: 0; }
.qmark { display: inline-flex; align-items: center; gap: 3px; vertical-align: -2px; white-space: nowrap; }
.text { gap: var(--space-2xs); min-width: 0; }
.line { overflow-wrap: anywhere; }
.note { padding-block: var(--space-m); gap: var(--space-s); }
/* Up next: a row per plan, a hairline between; with several plans each day's badges under its disc. */
.nrows > :deep(li + li) { border-top: 1px solid var(--color-border); }
.wkbadges { gap: 2px; min-height: var(--badge); justify-content: center; flex-wrap: nowrap; }
/* Plans side by side: a short bar under a day in a clash, kept in place (clear) on the others. */
.cmark { width: 18px; height: 3px; border-radius: 2px; background: transparent; }
.cmark.on { background: var(--text-secondary); }
/* Race day: History's race has a small flag in the accent. */
.racedot { display: inline-grid; place-items: center; width: 24px; height: 24px; flex: none; border-radius: 50%; background: var(--color-action); color: var(--color-on-action); }
.tnum { font-variant-numeric: tabular-nums; }
/* Race day: the race's disc is a flag in the accent; a day whose heavy legs are left out has a short dash under it. */
.wkday .wkdisc.racedisc { background: var(--color-action); color: var(--color-on-action); box-shadow: var(--d-action); }
.outmark { width: 10px; height: 2px; margin-block: auto; border-radius: 1px; background: var(--text-tertiary); }
.weekbox, .clashes { gap: var(--space-s); }
.clash { gap: var(--space-s); flex-wrap: nowrap; align-items: center; padding: var(--space-s) var(--space-m); }
.cicon { flex: none; }
.ctext { min-height: calc(2 * 1.35em); }
.tipline { padding-inline: var(--space-2xs); }
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
</style>
