<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import Bar from "./Bar.vue";
import Icon from "./Icon.vue";
import PlanOffer from "./PlanOffer.vue";
import WaitingNote from "./WaitingNote.vue";
import WorkoutFeel from "./WorkoutFeel.vue";
import { getMuscles, getTrainingWeeks, type MusclesResponse, type TrainingWeeksResponse } from "../api";
import { todayInZone } from "../lib/dates";
import { muscleLabel } from "../lib/exercises";
import { doneCard, endsBlock, endsPeriod, periodAfter } from "../lib/blockReview";
import { NUMBERS } from "../lib/trainingNumbers";
import { dayLabel, planName, projectDays, scratchKind } from "../lib/plan";
import { scoreLine } from "../lib/timed";
import { ownIds } from "../lib/turns";
import { exerciseGroups, type DraftSet, type DraftWorkout } from "../lib/workout";
import {
  againstLine, beforeFromPrevious, doneRow, draftTotals, lastSameDay, muscleRows, proteinLine, recordCard, rowTotals, runLine, tilesOf, weekLine,
  type Before, type DoneRow,
} from "../lib/workoutDone";
import { log, totalsOf, viewed } from "../state/log";
import { plan } from "../state/plan";
import { planNext, planSkip, weekOf } from "../state/sideBySide";
import { deviceTimeZone, shownTargets } from "../state/profile";
import { doneNext, exerciseItem, waitingWorkout, workout, workoutHistory } from "../state/workout";
import { openBlockReview, openExercise } from "../ui";

// Workout done (README → Logging a workout → Workout done): the tiles against the last time of the same plan day,
// the record the workout set, each exercise against its own last time, and, just finished, the week and the day's
// protein. The same view opens for a saved workout from the history (`live` false), without the week and food, and
// with the workout's timeline under it (the default slot, filled by WorkoutSheet).
const props = defineProps<{ draft: DraftWorkout; live: boolean }>();
const emit = defineEmits<{ logFood: [] }>();

const today = todayInZone(deviceTimeZone());
/** Opened while it waited to send. Its note stays once it has gone, and says so, so nothing moves. */
const waited = !!waitingWorkout(props.draft.id);

// ---- The tiles, against the same plan day last time ----
const planWorkoutId = computed(() => props.draft.plan?.workoutId ?? workoutHistory.rows.find((row) => row.id === props.draft.id)?.planWorkoutId ?? null);
const lastDay = computed(() => lastSameDay(workoutHistory.rows, { id: props.draft.id, date: props.draft.date, startedAt: props.draft.startedAt, planWorkoutId: planWorkoutId.value }));
const tiles = computed(() => {
  const last = lastDay.value;
  return tilesOf(draftTotals(props.draft), last ? rowTotals(last) : null);
});
const against = computed(() => (lastDay.value ? againstLine(lastDay.value) : ""));
const scores = computed(() => exerciseGroups(props.draft.exercises).flatMap((run) => (run[0].timed ? [{ key: run[0].key, line: scoreLine(run[0].timed, run) }] : [])));

// ---- Each exercise against its own last time (its cards together) ----
function beforeOf(exerciseId: string): Before {
  if (props.live) return beforeFromPrevious(exerciseId in workout.before ? workout.before[exerciseId] : undefined);
  return workout.past?.before?.[exerciseId] ?? { last: undefined, before: undefined };
}
const rows = computed<DoneRow[]>(() => {
  const seen = new Map<string, { key: string; sets: DraftSet[]; first: DraftWorkout["exercises"][number] }>();
  for (const exercise of props.draft.exercises) {
    const held = seen.get(exercise.exerciseId);
    if (held) held.sets.push(...exercise.sets);
    else seen.set(exercise.exerciseId, { key: exercise.key, sets: [...exercise.sets], first: exercise });
  }
  return [...seen.entries()].map(([exerciseId, { key, sets, first }]) => {
    const item = exerciseItem(exerciseId);
    const { last, before } = beforeOf(exerciseId);
    return doneRow({
      key, exerciseId, name: item?.name ?? exerciseId, measure: item?.measure ?? "weight_reps", sets, last, before,
      next: props.live ? doneNext(first, sets) : "",
    });
  });
});
const card = computed(() => recordCard(rows.value));

// ---- The week (just finished): this week's workouts, the run, the plan's next day and the muscles worked ----
const weeks = ref<TrainingWeeksResponse | null>(null);
const muscles = ref<MusclesResponse | null>(null);
const weekFailed = ref(false);
const showWeek = computed(() => props.live && !waited);
onMounted(async () => {
  if (!showWeek.value) return;
  const [got, sets] = await Promise.allSettled([getTrainingWeeks("7d"), getMuscles()]);
  if (got.status === "fulfilled") weeks.value = got.value;
  if (sets.status === "fulfilled") muscles.value = sets.value;
  weekFailed.value = got.status === "rejected" && sets.status === "rejected";
});
const week = computed(() => (weeks.value ? weekLine(weeks.value.run) : weekFailed.value ? "Couldn't load this week" : ""));
const run = computed(() => (weeks.value ? runLine(weeks.value.run) : ""));
// The next of this workout's plan; for a workout off the plans, the soonest of any.
const ownPlan = computed(() => plan.plans.find((each) => ownIds(each).has(props.draft.plan?.workoutId ?? "")) ?? null);
const coming = computed(() => {
  const own = ownPlan.value;
  const plans = own ? [own] : plan.plans;
  const waiting = [...workout.pending, props.draft].flatMap((draft) => (draft.plan ? [draft.plan] : []));
  return plans.flatMap((each) => {
    const next = planNext(each, waiting, today);
    if (!next) return [];
    const doneToday = props.draft.date === today && !!own && own.id === each.id;
    const day = projectDays(each, next, today, doneToday, 1, planSkip(each, today), weekOf(each.id, today))[0];
    return [{ planId: each.id, name: day?.workout.name ?? next.workout.name, date: day?.date ?? null }];
  }).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
});
const nextDay = computed(() => {
  const first = coming.value[0];
  if (!first) return "";
  return first.date ? `Next: ${first.name} · ${dayLabel(first.date, today)}` : `Next: ${first.name}`;
});

// The block's last workout (docs/training.md → Block review): its review is the moment's news, under the tiles. The
// card is there from the start; the verdict comes with the plan, reloaded once the workout is saved.
// A Cardio or Mobility plan's 6 weeks end with a workout on or after their last planned day (endsPeriod).
const blockDone = computed(() => {
  const own = ownPlan.value;
  const position = props.draft.plan?.position;
  if (!showWeek.value || !own || position == null) return null;
  const period = scratchKind(own.kind);
  const block = period ? endsPeriod(props.draft.date, own) : endsBlock(position, own);
  if (!block) return null;
  const due = own.review?.block === block ? own.review : null;
  const next = period ? periodAfter(block, own.startDate) : coming.value.find((item) => item.planId === own.id)?.date ?? null;
  const weeks = due?.weeks ?? (period ? NUMBERS.review.periodWeeks : own.blockWeeks);
  return { planId: own.id, block, ...doneCard({ block, verdict: due?.verdict ?? "", weeks }, planName(own), next ? dayLabel(next, today) : null, own.kind), known: !!due };
});
/** The workout's main muscles: their rows show from the start, their numbers once the week is in. */
const worked = computed(() => muscleRows(
  // Warm-up and cool-down moves aren't the workout's work.
  props.draft.exercises.filter((exercise) => !exercise.part).map((exercise) => ({ primaryMuscles: exerciseItem(exercise.exerciseId)?.primaryMuscles ?? [], sets: exercise.sets })),
  muscles.value ?? { target: { low: 0, high: 0 }, muscles: [] },
));
const aim = computed(() => (muscles.value ? `Aim for ${muscles.value.target.low}–${muscles.value.target.high} sets a muscle` : ""));

// ---- Today's protein (just finished, on today) ----
const food = computed(() => {
  if (!props.live || props.draft.date !== today) return null;
  const entries = viewed.date === today ? viewed.entries : log.date === today ? log.entries : null;
  if (!entries) return null;
  const eaten = totalsOf(entries).p;
  const target = shownTargets()?.protein ?? null;
  return { line: proteinLine(eaten, target), pct: target ? Math.min(1, eaten / target) : 0, hit: !!target && eaten >= target };
});
</script>

<template>
  <div class="col body" data-workout-summary>
    <!-- The tiles; against last time, a change line on each and what they're against. Nothing to compare: no lines. -->
    <div class="col g4">
      <div class="row stats">
        <div v-for="tile in tiles" :key="tile.key" class="col stat" :data-tile="tile.key" :data-summary-distance="tile.key === 'distance' ? '' : undefined">
          <span class="t-capn c2">{{ tile.label }}</span>
          <span class="t-head num">{{ tile.value }}</span>
          <span v-if="against" class="t-capn num" :class="tile.up ? 'upc' : 'c2'" data-tile-change>{{ tile.change }}</span>
        </div>
      </div>
      <span v-if="against" class="t-capn c2" data-against>{{ against }}</span>
    </div>
    <p v-for="item in scores" :key="item.key" class="t-label m0" data-summary-score>{{ item.line }}</p>
    <WaitingNote v-if="waited" :id="draft.id" />

    <!-- The block's last workout: its review, under the tiles. -->
    <button v-if="blockDone" type="button" class="col reccard" :data-done-review="blockDone.block" @click="openBlockReview(blockDone.planId, blockDone.block, 'done')">
      <span class="row g8 rhead">
        <span class="disc" aria-hidden="true"><Icon name="layers" :size="16" /></span>
        <span class="col grow g2">
          <span class="t-capn c2">{{ blockDone.title }}</span>
          <span class="t-head" data-done-review-verdict>{{ blockDone.known ? blockDone.verdict : "\u00a0" }}</span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </span>
      <span class="t-capn c2 more">{{ blockDone.sub }}</span>
    </button>

    <!-- How it felt and a note, and for a workout off the plans, Count it for a plan (docs/training.md, Logging and links). -->
    <WorkoutFeel :draft="draft" />
    <PlanOffer :draft="draft" />

    <!-- The one record the workout announces; the others under it. -->
    <button v-if="card" type="button" class="col reccard" data-record-card @click="openExercise(card.exerciseId, 'numbers')">
      <span class="row g8 rhead">
        <span class="disc" aria-hidden="true"><Icon name="trophy" :size="16" /></span>
        <span class="col grow g2">
          <span class="t-capn c2">{{ card.title }}</span>
          <span class="row g8 base"><span class="t-head num">{{ card.value }}</span><span v-if="card.gain" class="t-label upc">{{ card.gain }}</span></span>
        </span>
        <Icon name="right" :size="16" class="c3" />
      </span>
      <span v-for="line in card.also" :key="line" class="t-capn c2 more">Also: {{ line }}</span>
    </button>

    <section v-if="rows.length" class="col" aria-labelledby="done-exercises">
      <h3 id="done-exercises" class="t-label c2 m0 sect">Exercises</h3>
      <ul class="col done">
        <li v-for="row in rows" :key="row.key" :data-done-exercise="row.exerciseId">
          <button type="button" class="row drow" @click="openExercise(row.exerciseId, 'numbers')">
            <span class="col grow dname">
              <span class="t-body">{{ row.name }}</span>
              <span class="t-capn c2 dline">{{ row.line }}</span>
              <!-- Always a line, so every row is the same height: the record it set, next time's aim, or both. -->
              <span class="row t-capn tline">
                <span v-if="row.record" class="rec" data-done-record><Icon name="trophy" :size="12" /> {{ row.record }}</span>
                <span v-if="row.next" class="c2 nline" data-done-next>{{ row.record ? "· " : "" }}{{ row.next }}</span>
                <span v-if="!row.record && !row.next" aria-hidden="true">&nbsp;</span>
              </span>
            </span>
            <span v-if="row.tag" class="tag t-label vtag" :class="row.tag.tone" data-done-tag>{{ row.tag.text }}</span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </li>
      </ul>
    </section>

    <!-- The week: its lines and the muscles' rows are there from the start, their words once loaded. -->
    <section v-if="showWeek" class="col" aria-labelledby="done-week" data-done-week>
      <h3 id="done-week" class="t-label c2 m0 sect">This week</h3>
      <div class="col well wk">
        <div class="row g8 wline">
          <span class="t-body grow" data-done-week-line>{{ week || "\u00a0" }}</span>
          <span v-if="run" class="t-label c2">{{ run }}</span>
        </div>
        <span v-if="nextDay" class="t-label" data-done-next-day>{{ nextDay }}</span>
        <template v-if="worked.length">
          <div v-for="muscle in worked" :key="muscle.muscle" class="col g2" data-done-muscle>
            <div class="row g8 wline">
              <span class="t-label grow">{{ muscleLabel(muscle.muscle) }}</span>
              <span class="t-capn c2 num">{{ muscles ? muscle.line : "\u00a0" }}</span>
            </div>
            <Bar :pct="muscles ? muscle.pct : 0" :hit="muscle.hit" :over="muscle.over" />
          </div>
          <span class="t-capn c2">{{ aim || "\u00a0" }}</span>
        </template>
      </div>
    </section>

    <!-- Where training meets the food log. -->
    <div v-if="food" class="row food" data-done-food>
      <span class="col grow g4">
        <span class="t-label">{{ food.line }}</span>
        <Bar :pct="food.pct" :hit="food.hit" />
      </span>
      <button type="button" class="btn sm secondary t-label" @click="emit('logFood')"><Icon name="plus" :size="14" /> Log food</button>
    </div>

    <slot />
  </div>
</template>

<style scoped>
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g4 { gap: var(--space-xs); min-width: 0; }
.g8 { gap: var(--space-s); min-width: 0; }
.body { gap: var(--space-l); padding-bottom: var(--space-l); min-width: 0; }
.stats { gap: var(--space-s); flex-wrap: nowrap; }
.stat { flex: 1 1 0; min-width: 0; gap: var(--space-2xs); padding: var(--space-m); border-radius: var(--radius-l); background: var(--color-surface-2); }
.dt-xl .stats { flex-wrap: wrap; }
.dt-xl .stat { flex-basis: 100%; }
.num { font-variant-numeric: tabular-nums; }
.upc { color: var(--color-action); }
.reccard { gap: var(--space-xs); padding: var(--space-m); border: 0; border-radius: var(--radius-l); background: var(--color-surface-2); color: inherit; text-align: left; font: inherit; }
.rhead { align-items: center; flex-wrap: nowrap; }
.base { align-items: baseline; }
.disc { display: grid; place-items: center; flex: none; width: var(--control-chip); height: var(--control-chip); border-radius: 50%; background: var(--color-action); color: var(--color-on-action); }
.more { padding-left: calc(var(--control-chip) + var(--space-s)); }
.sect { padding-bottom: var(--space-xs); }
.done { list-style: none; margin: 0; padding: 0; }
.drow { width: 100%; gap: var(--space-m); min-height: var(--control-hit); padding: var(--space-s) 0; border: 0; border-bottom: 1px solid var(--color-border); background: none; color: inherit; text-align: left; flex-wrap: nowrap; align-items: center; font: inherit; }
.done li:last-child .drow { border-bottom: 0; }
.dname { gap: var(--space-2xs); min-width: 0; }
.dline { overflow-wrap: anywhere; }
.tline { gap: var(--space-xs); flex-wrap: nowrap; white-space: nowrap; overflow: hidden; min-width: 0; }
.nline { overflow: hidden; text-overflow: ellipsis; }
.rec { display: inline-flex; flex: none; gap: var(--space-2xs); align-items: center; color: var(--color-action); }
.vtag { flex: none; white-space: nowrap; }
.vtag.up { color: var(--color-action); }
.vtag.same, .vtag.first, .vtag.down { color: var(--text-secondary); }
.wk { gap: var(--space-s); }
.row.wline { flex-wrap: nowrap; align-items: baseline; }
/* The large text sizes put a muscle's sets under its name. */
html.dt-xl .row.wline { flex-wrap: wrap; }
.food { gap: var(--space-m); min-height: var(--control-hit); align-items: center; flex-wrap: nowrap; }
</style>
