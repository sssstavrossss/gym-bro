<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "./Icon.vue";
import { todayInZone } from "../lib/dates";
import { setsLabel } from "../lib/format";
import { lifeNext, lifeTag, lifeToday, waitsOn } from "../lib/life";
import { dayLabel, doneThisWeek, emptyScratch, kindOfPlan, placeLine, planBadgeKind, planName, projectDays, usualLine, workoutLine, type PlanKindId, type UpNext } from "../lib/plan";
import { legsNext } from "../lib/sideBySide";
import { KIND_ICONS } from "../lib/trainingDays";
import { ownIds } from "../lib/turns";
import { waitingLine } from "../lib/waitingWorkouts";
import { workoutStatus } from "../lib/workout";
import { effortName, logsSession, sessionLine, sessionMinutes } from "../lib/workoutLog";
import { life, loadLife } from "../state/life";
import { loadPlan, plan } from "../state/plan";
import { planNext, planSkip, weekOf } from "../state/sideBySide";
import { deviceTimeZone } from "../state/profile";
import { loadHistory, savedRows, startPlanWorkout, workout, workoutHistory } from "../state/workout";
import { openPlanWorkout, openSessionLog, openWorkout } from "../ui";

// Today's training card (docs/training.md, phase 3; Settings → Home sections → Training). It shows the
// workout in progress, or a row per plan with a workout today (to start, or done or skipped) and a line for each
// plan resting today, or, with every plan resting, a rest day. Without a plan and with nothing running it stays away.
const now = ref(Date.now());
let timer: number | undefined;
onMounted(() => {
  if (plan.state === "idle" || plan.state === "failed") void loadPlan();
  if (life.state === "idle" || life.state === "failed") void loadLife();
  if (workoutHistory.state === "idle" || workoutHistory.state === "failed") void loadHistory();
  timer = window.setInterval(() => (now.value = Date.now()), 1000);
});
onBeforeUnmount(() => window.clearInterval(timer));

const today = computed(() => todayInZone(deviceTimeZone(), new Date(now.value)));

interface PlanToday {
  id: string;
  name: string;
  kind: PlanKindId;
  blockWeeks: number;
  /** "Week 2 of 6 · 3 reps in reserve", or for a plan without blocks "1 of 2 this week". */
  place: string;
  next: UpNext;
  /** The next workout logs just the session (docs/training.md → Logging and links): Log it, not Start. */
  session: boolean;
  /** The plan workout done or skipped today, newest first: from the history, or waiting to send. */
  done: { name: string; skipped: boolean; line: string } | null;
  coming: { date: string; workout: { name: string } } | null;
  state: "today" | "done" | "rest";
}

// Each plan's day (docs/training.md → Several plans): due today, done today, or resting, with its next day. Life
// events shape it as on Train (docs/training.md → Life events): days the plans wait are rest, lighter or shorter.
const lastDone = computed(() => [...workoutHistory.rows.filter((row) => row.status === "done").map((row) => row.date), ...workout.pending.map((draft) => draft.date)]
  .sort().at(-1) ?? null);
const plans = computed<PlanToday[]>(() => {
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  const shaped = lifeToday(life.events, today.value, lastDone.value);
  return plan.plans.flatMap((current) => {
    const planned = planNext(current, waiting, today.value);
    if (!planned) return [];
    // Life events, then this week's lighter legs (docs/training.md → Plans side by side).
    const next = legsNext(lifeNext(planned, current, shaped), current, plan.week, today.value);
    const ids = ownIds(current);
    const done = doneOf(ids);
    const weekDone = doneThisWeek(ids, [
      ...savedRows.value,
      ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
    ], today.value);
    const coming = projectDays(current, next, today.value, !!done, 1, planSkip(current, today.value, weekDone), weekOf(current.id, today.value))[0] ?? null;
    const state = done ? "done" : coming?.date === today.value ? "today" : "rest";
    const session = logsSession(current, next);
    const place = placeLine(current, next, today.value);
    return [{ id: current.id, name: planName(current), kind: kindOfPlan(current), blockWeeks: current.blockWeeks, place, next, session, done, coming, state } satisfies PlanToday];
  });
});

function doneOf(ids: ReadonlySet<string>): PlanToday["done"] {
  const waiting = workout.pending.find((draft) => draft.plan && ids.has(draft.plan.workoutId) && draft.date === today.value);
  if (waiting) return { name: waiting.name ?? "Workout", skipped: !!waiting.skipped, line: waitingLine(workout.tries[waiting.id]) };
  const row = workoutHistory.rows.find((item) => item.planWorkoutId != null && ids.has(item.planWorkoutId) && item.date === today.value);
  if (!row) return null;
  const minutes = row.startedAt && row.endedAt ? Math.round((Date.parse(row.endedAt) - Date.parse(row.startedAt)) / 60_000) : null;
  const line = [minutes != null ? `${minutes} min` : "", row.sets ? setsLabel(row.sets) : "just the session", effortName(row.effort)].filter(Boolean).join(" · ");
  return { name: row.name ?? "Workout", skipped: row.status === "skipped", line };
}

const several = computed(() => plans.value.length > 1);
/** A row per plan due or done today; the plans resting today get a line each under them. */
const rows = computed(() => plans.value.filter((item) => item.state !== "rest"));
const resting = computed(() => plans.value.filter((item) => item.state === "rest" && item.coming));
/** With every plan resting: the soonest one's next day. */
const soonest = computed(() => [...resting.value].sort((a, b) => (a.coming!.date < b.coming!.date ? -1 : a.coming!.date > b.coming!.date ? 1 : 0))[0] ?? null);
const nextText = (item: PlanToday) => (item.coming ? `Next: ${item.coming.workout.name} · ${dayLabel(item.coming.date, today.value)}` : "");
const restLine = (item: PlanToday) => (item.coming ? `Next for ${item.name}: ${item.coming.workout.name} · ${dayLabel(item.coming.date, today.value)}` : "");

/** Every plan waits today (Life happens): Away or Resting, not a rest day. */
const waitTitle = computed(() => {
  const event = waitsOn(life.events, today.value);
  if (!event) return "Rest day";
  return event.kind === "away" ? "Away" : "Resting";
});

const state = computed(() => {
  if (workout.active) return "running";
  if (!plans.value.length) return "none";
  if (rows.value.some((item) => item.state === "today")) return "today";
  if (rows.value.length) return "done";
  return soonest.value ? "rest" : "none";
});

function start(item: PlanToday) {
  if (item.session) {
    openSessionLog(item.id);
    return;
  }
  if (!workout.active) startPlanWorkout(item.next);
  openWorkout();
}
</script>

<template>
  <section v-if="state === 'running'" class="card row tcard" aria-label="Today's workout" data-training-today="running">
    <span class="tdisc" aria-hidden="true"><Icon name="dumbbell" :size="18" :sw="2.2" /></span>
    <span class="col grow ttext">
      <span class="t-bodys">{{ workout.active?.name ?? "Workout" }} {{ workout.active?.startedAt ? "in progress" : "ready" }}</span>
      <span class="t-capn c2">{{ workout.active ? workoutStatus(workout.active, now) : "" }}</span>
    </span>
    <button type="button" class="btn sm primary t-label" @click="openWorkout()"><Icon name="play" :size="14" /> {{ workout.active?.startedAt ? "Resume" : "Open" }}</button>
  </section>

  <section v-else-if="(state === 'today' || state === 'done') && rows.length" class="card col tcards" aria-label="Today's workout" :data-training-today="state">
    <div v-for="item in rows" :key="item.id" class="row tcard" :data-today-plan="item.name">
      <template v-if="item.done">
        <span class="tdisc" :class="item.done.skipped ? 'rest' : 'done'" aria-hidden="true"><Icon :name="item.done.skipped ? KIND_ICONS[planBadgeKind(item.kind)] : 'check'" :size="18" :sw="item.done.skipped ? 2.2 : 2.6" /></span>
        <span class="col grow ttext">
          <span class="t-bodys">{{ item.done.name }} · {{ item.done.skipped ? "skipped" : "done" }}</span>
          <span v-if="!item.done.skipped" class="t-capn c2">{{ item.done.line }}</span>
          <span v-if="nextText(item)" class="t-capn c2">{{ nextText(item) }}</span>
        </span>
      </template>
      <template v-else>
        <span class="tdisc" aria-hidden="true"><Icon :name="KIND_ICONS[planBadgeKind(item.kind)]" :size="18" :sw="2.2" /></span>
        <span class="col grow ttext">
          <span class="t-bodys">{{ item.next.workout.name }}</span>
          <span class="t-capn c2">{{ item.session ? `${sessionLine(item.next.workout)}${lifeTag(item.next)}` : emptyScratch(item.kind, item.next.workout) ? usualLine(item.next.workout) : `${workoutLine(item.next.workout)}${lifeTag(item.next)}` }}</span>
          <span class="t-capn c2">{{ several ? `${item.name} · ` : "" }}{{ item.place }}</span>
        </span>
        <button v-if="item.session" type="button" class="btn sm primary t-label" :aria-label="`Log it, ${item.next.workout.name}`" data-today-log @click="start(item)"><Icon name="check" :size="14" /> Log it</button>
        <button v-else-if="!item.next.workout.exercises.length && !emptyScratch(item.kind, item.next.workout)" type="button" class="btn sm primary t-label" :aria-label="`Add exercises to ${item.next.workout.name}`" @click="openPlanWorkout(item.next.workout.id)"><Icon name="plus" :size="14" /> Add</button>
        <button v-else type="button" class="btn sm primary t-label" :aria-label="`Start ${item.next.workout.name}`" @click="start(item)"><Icon name="play" :size="14" /> Start</button>
      </template>
    </div>
    <span v-for="item in resting" :key="item.id" class="t-capn c3 restl" data-today-rest>{{ restLine(item) }}</span>
  </section>

  <section v-else-if="state === 'rest' && soonest" class="card row tcard" aria-label="Today's workout" data-training-today="rest">
    <span class="tdisc rest" aria-hidden="true"><Icon :name="KIND_ICONS[planBadgeKind(soonest.kind)]" :size="18" :sw="2.2" /></span>
    <span class="col grow ttext">
      <span class="t-bodys">{{ waitTitle }}</span>
      <span class="t-capn c2">{{ several ? restLine(soonest) : nextText(soonest) }} · ~{{ soonest.session ? sessionMinutes(soonest.next.workout) : soonest.next.workout.minutes }} min</span>
    </span>
    <button type="button" class="btn sm secondary t-label" :aria-label="`Train anyway: start ${soonest.next.workout.name}`" @click="start(soonest)">Train anyway</button>
  </section>
</template>

<style scoped>
.card.tcard { flex-direction: row; gap: var(--space-m); align-items: center; flex-wrap: nowrap; text-align: left; width: 100%; min-width: 0; }
.ttext { gap: var(--space-2xs); min-width: 0; }
/* A row per plan: the card is the column, each row its own line of disc, text and button. */
.card.tcards { gap: 0; }
.tcards > .tcard { gap: var(--space-m); align-items: center; flex-wrap: nowrap; min-width: 0; padding-block: var(--space-s); }
.tcards > .tcard:first-child { padding-top: 0; }
.tcards > .tcard:last-child { padding-bottom: 0; }
.tcards > .tcard + .tcard { border-top: 1px solid var(--color-border); }
.dt-xl .tcards > .tcard { flex-wrap: wrap; }
.dt-xl .tcards > .tcard .btn { flex: 1 1 100%; }
.dt-xl .card.tcard { flex-wrap: wrap; }
.dt-xl .tcard .btn { flex: 1 1 100%; }
</style>
