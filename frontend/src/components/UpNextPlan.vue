<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import Icon from "./Icon.vue";
import StallIcon from "./StallIcon.vue";
import { fewerLine } from "../lib/across";
import { dueLine } from "../lib/blockReview";
import { shortName } from "../lib/exercisePicker";
import { stepLine } from "../lib/growth";
import { jointWords, lifeTag } from "../lib/life";
import { dayShort } from "../lib/sideBySide";
import { tryingText, tryingWhen } from "../lib/liftTries";
import { nextText, stuckIn } from "../lib/plateau";
import { awayText } from "../lib/progression";
import { dayLabel, droppingLine, emptyScratch, kindOfPlan, lighterOffer, nextLine, placeLine, planBadgeKind, planName, returnChoices, returnLine, usualLine, type Plan, type ReturnChoice, type UpNext } from "../lib/plan";
import { againLine, buildsOn, doneLine, hardLine, isBike, keepLine, pickLine, placeLine as weeksPlace, repeatPending, runWords, showsWhatNext, targetLine, targetOf, weeksNow, type RunTarget } from "../lib/runWeeks";
import { racePlace, raceTag } from "../lib/race";
import { KIND_ICONS } from "../lib/trainingDays";
import { NUMBERS } from "../lib/trainingNumbers";
import { logsSession, sessionLine } from "../lib/workoutLog";
import { exercises } from "../state/exercises";
import { library, loadLibrary } from "../state/library";
import { answerReturn, endPlan, keepWeeks, plan as plans, repeatWeek, setLighter } from "../state/plan";
import { liftAnswers, plateau, usePlateau } from "../state/plateau";
import { pendingForPlans, skipPlanWorkout, startPlanWorkout, unskipPlanWorkout, workout } from "../state/workout";
import { openBlockReview, openPlanAfresh, openPlans, openPlanWorkout, openSessionLog, openStuckLift, openWorkout, toast, toastError } from "../ui";

/**
 * One plan's row in Train's Up next (docs/training.md → Several plans): its next workout with Start, Go lighter and
 * Skip, or, back after a break, its question. Only one plan asks at a time: the others wait a line (`waitingOn`).
 */
const props = defineProps<{
  plan: Plan;
  next: UpNext;
  /** The plan's first coming day, if any. */
  day: string | null;
  today: string;
  /** More than one plan: rows are named, and the question names its plan. */
  several: boolean;
  /** Back after a break, this plan asks: its choices show. */
  asking: boolean;
  /** Back after a break too, but another plan asks first: its name. */
  waitingOn: string | null;
  /** The plans wait today (Life happens: Away, Not 100% resting): the day they pick up again. */
  backDay?: string | null;
  /** A busy week with fewer days: the days this plan keeps. */
  busyKeep?: number | null;
  /** Fix moved its next workout this week (Plans side by side): the day it was on. */
  movedFrom?: string | null;
  /** The race days ahead in its coming days (lib/race.ts `raceNote`): "Lower B on Fri is left out; upper days carry on." */
  raceNote?: string;
}>();

const name = computed(() => planName(props.plan));
const icon = computed(() => KIND_ICONS[planBadgeKind(kindOfPlan(props.plan))]);
const nameOf = (id: string) => exercises.items.find((item) => item.id === id)?.name ?? id;
const nextDay = computed(() => (props.day ? dayLabel(props.day, props.today) : ""));
/** Just the session (docs/training.md, Logging and links): Log it instead of Start, its time instead of its sets. */
const session = computed(() => logsSession(props.plan, props.next));
/** A Cardio or Mobility workout with nothing in it, on Every set: its usual time, and Start opens it empty. */
const bare = computed(() => emptyScratch(props.plan.kind, props.next.workout));

/** A block just over, or a Cardio or Mobility plan's 6 weeks (docs/training.md → Block review): a line to its review until it's opened. */
const due = computed(() => (props.plan.review ? dueLine(props.plan.review, props.plan.kind) : null));

/** The live workout is this one: In progress instead of Start, and no Skip. */
const running = computed(() => workout.active?.plan?.position === props.next.position && workout.active.plan.workoutId === props.next.workout.id);

// A lighter week early (docs/training.md, Rules → A lighter week early): offered when several lifts dropped two
// sessions running; Go lighter takes it now, and Undo gives it back until a workout of it is done or skipped.
const offerFor = (lighter: boolean) => {
  // Not 100% or just back from resting: a dip is expected, so no offer (docs/training.md → Life events).
  if (props.next.life?.lighter || props.backDay) return null;
  const dropping = lighterOffer(props.plan, { week: props.next.week, lighter });
  return dropping ? droppingLine(dropping.map(nameOf)) : null;
};
const offer = computed(() => offerFor(props.next.lighter));
/** A week that steps up: "+1 set on chest and biceps" (docs/training.md → Plans that grow). */
const step = computed(() => stepLine(props.plan, props.next));
const undoable = computed(() => !!props.next.early && props.plan.lighterPlaces?.at(-1) === props.next.position);
const AFTER_LIGHTER = "After it, a new block starts at week 1";
// Go lighter and Undo swap the offer and the line after it in one slot, as tall as the taller, so the buttons stay put.
const hiddenLine = computed(() => (offer.value ? AFTER_LIGHTER : undoable.value ? offerFor(false) : null));

// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks): the session is this week's run, the
// place is the week and the session in it, and a week that felt Hard is offered again (Undo until a session is done).
const weeks = computed(() => weeksNow(props.plan, pendingForPlans.value));
const bike = computed(() => isBike(props.next.workout.name, props.next.life));
const target = computed(() => targetOf(props.next.workout, weeks.value));
/** On the bike as the plan was fitted, for a joint you go easy on; a life event's bike says so in its own tag. */
const bikeJoint = computed(() => {
  if (!bike.value || props.next.life?.bike) return null;
  const joint = props.plan.goEasy.find((item) => NUMBERS.life.bikeFor.includes(item));
  return joint ? jointWords([joint]) : null;
});
const place = computed(() => (weeks.value ? weeksPlace(weeks.value, target.value, bikeJoint.value) : placeLine(props.plan, props.next, props.today)));
const hardWeek = computed(() => (props.backDay || !weeks.value ? null : weeks.value.hard));
const repeating = computed(() => (weeks.value && repeatPending(weeks.value) ? weeks.value.week : null));
// The offer and the line after it swap in one slot, as tall as the taller, so the buttons stay put.
const weekHidden = computed(() => (hardWeek.value ? againLine(hardWeek.value) : repeating.value ? hardLine(repeating.value) : null));

// A lift in this workout that hasn't got stronger (docs/training.md → Stuck lifts). One thing at a time: not while the
// row already speaks of a lighter or a hard week, or of coming back.
usePlateau();
/** The reads as the row was drawn: ones that land after would move Start under a thumb, so they wait for the next workout, or the next time. */
const reads = shallowRef(plateau.value);
watch(() => props.next.position, () => { reads.value = plateau.value; });
const stuck = computed(() => {
  if (offer.value || props.next.early || hardWeek.value || repeating.value || props.backDay || props.plan.back) return null;
  // The short name, so the line stays one line; the full ones are just above it.
  const short = (id: string) => shortName(nameOf(id)) || nameOf(id);
  const ids = props.next.workout.exercises.map((exercise) => exercise.exerciseId);
  // Something being tried for one of these comes first; a swap has the other exercise in the workout.
  const tried = plans.tries.find((item) => item.planId === props.plan.id && item.state !== "quiet" && (ids.includes(item.exerciseId) || (!!item.swapTo && ids.includes(item.swapTo))));
  if (tried) {
    const read = reads.value?.lifts[tried.exerciseId];
    return { exerciseId: tried.exerciseId, kind: read?.kind === "slip" ? "slip" as const : "flat" as const, text: `${short(tried.exerciseId)}: ${tryingText(tried)}, ${tryingWhen(tried)}`, button: "Change" };
  }
  // Answered since the row was drawn counts too: the reads don't know of it.
  const found = stuckIn(ids.filter((id) => !liftAnswers.value[id]), reads.value?.lifts ?? {});
  return found ? { exerciseId: found.id, kind: found.read.kind, text: nextText(short(found.id), found.read), button: "What to try" } : null;
});

async function repeat(week: number | null) {
  const error = await repeatWeek(props.plan.id, week);
  if (error) {
    toastError(error);
    return;
  }
  const now = week === null ? null : targetOf(props.next.workout, { week });
  if (now) toast(`Week ${week} again: ${runWords(now, bike.value)}`);
}

// After the last week (What next): once, until a pick or for a while; the plan it leads on to, or Keep it up. One
// with no next of its own (an import) offers Pick a plan: Plans on Cardio, the library's that builds on it first.
const whatNext = computed(() => !props.backDay && showsWhatNext(weeks.value, props.today));
const nextPlan = computed(() => (weeks.value?.next ? library.plans.find((item) => item.id === weeks.value!.next) ?? null : null));
const pickWords = computed(() => pickLine(buildsOn(props.plan.workouts, library.plans)));
watch(whatNext, (shown) => { if (shown && library.state === "idle") void loadLibrary(); }, { immediate: true });
const lastTargets = computed(() => {
  const lasts = props.plan.workouts.flatMap((item) => (item.weeks?.length ? [item.weeks.at(-1)!] : []));
  return [...new Map(lasts.map((item) => [JSON.stringify(item), item] as [string, RunTarget])).values()];
});
const doneWords = computed(() => {
  const first = props.plan.workouts.find((item) => item.weeks?.length)?.weeks?.[0] ?? null;
  const last = lastTargets.value.find((item) => item.km) ?? lastTargets.value[0] ?? null;
  return doneLine(first, last, bike.value);
});
const keepWords = computed(() => (weeks.value ? keepLine(weeks.value, lastTargets.value, bike.value) : ""));
const nextSub = computed(() => (nextPlan.value ? `${nextPlan.value.for.replace(/\.$/, "")}${nextPlan.value.weeks ? ` · ${nextPlan.value.weeks} weeks` : ""}` : "A written plan, fitted to you"));

async function keep() {
  const error = await keepWeeks(props.plan.id);
  if (error) toastError(error);
  else toast(`${keepWords.value}${nextPlan.value ? `. ${nextPlan.value.name} stays in Explore → Plans` : ""}`);
}

const choices = computed(() => returnChoices(props.next, props.plan.blockWeeks));
/** Back after a break told about (Away, Not 100%): no question, a line until the first workout back. */
const told = computed(() => (props.plan.back?.told && props.plan.back.choice == null ? props.plan.back : null));
/** "6 exercises · 12 sets · ~40 min · lighter, not 100%"; while the plans wait, that it waits. */
const line = computed(() => {
  if (props.backDay) return "Waits until you're back";
  // Race day (docs/training.md → Race day): a run the race shapes says how: "45 min, was 60 · taper".
  if (props.next.race?.line) return `${props.next.race.line}${lifeTag(props.next)}`;
  if (target.value && (session.value || bare.value)) return `${targetLine(target.value, props.next.workout.name, bike.value)}${lifeTag(props.next)}`;
  if (session.value) return `${sessionLine(props.next.workout)}${lifeTag(props.next)}`;
  if (bare.value) return usualLine(props.next.workout);
  return `${nextLine(props.next)}${lifeTag(props.next)}${raceTag(props.next)}`;
});
const busyLine = computed(() => (props.busyKeep ? ` · busy week, ${props.busyKeep} ${props.busyKeep === 1 ? "day" : "days"}` : "")
  + (props.movedFrom && !props.backDay ? ` · moved from ${dayShort(props.movedFrom)}` : ""));
/** "4 sets fewer with Hyrox": what it gives up while the main plan runs (lib/across.ts). */
const fewer = computed(() => fewerLine(props.next));
const confirmingEnd = ref(false);
const skipping = ref(false);

function start() {
  if (!workout.active) startPlanWorkout(props.next);
  openWorkout();
}

async function choose(id: ReturnChoice) {
  if (id === "end") { confirmingEnd.value = true; return; }
  confirmingEnd.value = false;
  if (id === "new") { openPlanAfresh(props.plan.id); return; }
  const error = await answerReturn(props.plan.id, id);
  if (error) toastError(error);
}
async function changeReturn() {
  const error = await answerReturn(props.plan.id, null);
  if (error) toastError(error);
}
async function endFromReturn() {
  const ended = name.value;
  const error = await endPlan(props.plan.id);
  confirmingEnd.value = false;
  if (error) toastError(error);
  else toast(props.several ? `${ended} ended` : "Plan ended");
}

async function goLighter(position: number | null) {
  const error = await setLighter(props.plan.id, position);
  if (error) toastError(error);
}

async function skip() {
  const current = props.next;
  if (skipping.value) return;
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
</script>

<template>
  <li class="col g8 nrow" :data-up-next-plan="name" :data-position="next.position">
    <!-- Back after a break: this plan asks how it goes on, instead of its workout. -->
    <template v-if="asking && plan.back">
      <div class="row top">
        <span class="tdisc" aria-hidden="true"><Icon :name="icon" :size="18" :sw="2.2" /></span>
        <span class="col grow g2">
          <span class="t-bodys" data-plan-return-title>{{ several ? `Back to ${name}?` : "Back to your plan?" }}</span>
          <span class="t-capn c2">{{ returnLine(plan.back, next, plan.blockWeeks) }}</span>
        </span>
      </div>
      <div class="col rlist indent" role="group" aria-label="How to go on" data-plan-return>
        <button v-for="row in choices" :key="row.id" type="button" class="row crow" :disabled="plans.saving" :data-return-choice="row.id" @click="choose(row.id)">
          <span class="disc" aria-hidden="true"><Icon :name="row.icon" :size="16" /></span>
          <span class="col g2 grow">
            <span class="t-body">{{ row.title }}</span>
            <span class="t-capn c2">{{ row.sub }}</span>
          </span>
          <Icon name="right" :size="16" class="c3" />
        </button>
      </div>
      <div v-if="confirmingEnd" class="well col g8 indent-well" role="alertdialog" :aria-labelledby="`end-${plan.id}`" data-plan-return-end>
        <span :id="`end-${plan.id}`" class="t-bodys">End {{ several ? name : "your plan" }}?</span>
        <span class="t-capn c2">Workouts you've done stay in History.</span>
        <div class="row g8 nbtns">
          <button type="button" class="btn sm primary t-label" @click="confirmingEnd = false">Keep</button>
          <button type="button" class="btn sm secondary t-label" :disabled="plans.saving" data-plan-return-end-confirm @click="endFromReturn">End plan</button>
        </div>
      </div>
      <span class="t-capn c3 indent">Lifts ease in either way: lighter weights that climb back over a few workouts.</span>
    </template>

    <!-- Back after a break as well, but another plan asks first: one line until it's answered. -->
    <div v-else-if="waitingOn && plan.back" class="row top" data-plan-return-waiting>
      <span class="tdisc rest" aria-hidden="true"><Icon :name="icon" :size="18" :sw="2.2" /></span>
      <span class="col grow g2">
        <span class="t-bodys">Back to {{ name }}?</span>
        <span class="t-capn c2">Asks once {{ waitingOn }} is answered</span>
      </span>
    </div>

    <template v-else>
      <div v-if="told" class="row well blkline" data-plan-told>
        <Icon name="feather" :size="16" class="c2" />
        <span class="col grow g2"><span class="t-label">Back after {{ awayText(told.days) }}</span><span class="t-capn c2">Where you left off, lifts easing back in. No question: you said you were away.</span></span>
      </div>
      <!-- All the weeks done: What next, once, until a pick. -->
      <div v-if="whatNext && weeks" class="well col g8 donewell" data-weeks-done>
        <span class="row g8 dhead"><Icon name="flag" :size="16" class="c2" /><span class="t-label grow">All {{ weeks.of }} weeks done</span></span>
        <span class="t-capn c2">{{ doneWords }}</span>
        <div class="col rlist" role="group" aria-label="What next">
          <button v-if="weeks.next" type="button" class="row crow" data-weeks-next @click="openPlans('cardio', 'explore', weeks.next)">
            <span class="disc" aria-hidden="true"><Icon name="layers" :size="16" /></span>
            <span class="col g2 grow"><span class="t-body">{{ nextPlan?.name ?? "The next plan" }}</span><span class="t-capn c2">{{ nextSub }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
          <button v-else type="button" class="row crow" data-weeks-pick @click="openPlans('cardio', 'explore')">
            <span class="disc" aria-hidden="true"><Icon name="layers" :size="16" /></span>
            <span class="col g2 grow"><span class="t-body">Pick a plan</span><span class="t-capn c2">{{ pickWords }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
          <button type="button" class="row crow" :disabled="plans.saving" data-weeks-keep @click="keep">
            <span class="disc" aria-hidden="true"><Icon name="refresh" :size="16" /></span>
            <span class="col g2 grow"><span class="t-body">Keep it up</span><span class="t-capn c2">{{ keepWords }}</span></span>
            <Icon name="right" :size="16" class="c3" />
          </button>
        </div>
      </div>
      <button v-if="due && plan.review" type="button" class="row well blkline" :data-review-due="plan.review.block" @click="openBlockReview(plan.id, plan.review.block, 'train')">
        <Icon name="layers" :size="16" class="c2" />
        <span class="col grow g2"><span class="t-label">{{ due.title }}</span><span class="t-capn c2">{{ due.sub }}</span></span>
        <Icon name="right" :size="16" class="c3" />
      </button>
      <div class="row top">
        <span class="tdisc" aria-hidden="true"><Icon :name="icon" :size="18" :sw="2.2" /></span>
        <span class="col grow g2">
          <span class="row nhead">
            <span class="t-bodys grow">{{ next.workout.name }}</span>
            <span v-if="nextDay" class="t-capn c3" data-next-day>{{ nextDay }}</span>
          </span>
          <span class="t-capn c2" data-next-line>{{ line }}</span>
          <span class="t-capn c2" data-next-place>{{ several ? `${name} · ` : "" }}{{ place }}{{ backDay ? "" : racePlace(next) }}{{ busyLine }}<template v-if="step && !backDay"> · <span class="c1" data-next-step>{{ step }}</span></template><template v-if="fewer && !backDay"> · <span class="c1" data-next-across>{{ fewer }}</span></template></span>
          <span v-if="next.workout.exercises.length && !session && !backDay" class="t-capn c3 names">{{ next.workout.exercises.map((exercise) => nameOf(exercise.exerciseId)).join(" · ") }}</span>
          <span v-if="stuck" class="row t-capn c2 drop" data-next-stuck><StallIcon :kind="stuck.kind" :size="14" class="c2" /> {{ stuck.text }}</span>
          <span v-if="raceNote && !backDay" class="t-capn c3" data-race-note>{{ raceNote }}</span>
          <span v-if="offer || next.early" class="swap">
            <span v-if="offer" class="row t-capn c2 drop" data-lighter-offer><Icon name="alert" :size="14" class="c2" /> {{ offer }}</span>
            <span v-else class="t-capn c3" data-lighter-after>{{ AFTER_LIGHTER }}</span>
            <span v-if="hiddenLine" class="row t-capn drop ghost" aria-hidden="true"><Icon name="alert" :size="14" /> {{ hiddenLine }}</span>
          </span>
          <span v-if="hardWeek || repeating" class="swap">
            <span v-if="hardWeek" class="row t-capn c2 drop" data-week-hard><Icon name="alert" :size="14" class="c2" /> {{ hardLine(hardWeek) }}</span>
            <span v-else class="row t-capn c3 drop" data-week-again><Icon name="refresh" :size="14" /> {{ againLine(repeating!) }}</span>
            <span v-if="weekHidden" class="row t-capn drop ghost" aria-hidden="true"><Icon name="alert" :size="14" /> {{ weekHidden }}</span>
          </span>
        </span>
      </div>
      <p v-if="workout.active && !running && !session" class="t-capn c2 m0 indent">End the workout in progress to start this one.</p>
      <div class="row g8 nbtns indent">
        <span v-if="running" class="t-label c2" data-up-next-running>In progress</span>
        <button v-else-if="session" type="button" class="btn sm t-label" :class="backDay ? 'secondary' : 'primary'" :aria-label="`${backDay ? 'Log anyway' : 'Log it'}, ${next.workout.name}`" data-up-next-log @click="openSessionLog(plan.id, !!next.life?.bike)"><Icon name="check" :size="14" /> {{ backDay ? "Log anyway" : "Log it" }}</button>
        <button v-else-if="!next.workout.exercises.length && !bare" type="button" class="btn sm primary t-label" :aria-label="`Add exercises to ${next.workout.name}`" data-up-next-fill @click="openPlanWorkout(next.workout.id)"><Icon name="plus" :size="14" /> Add exercises</button>
        <button v-else-if="!workout.active" type="button" class="btn sm t-label" :class="backDay ? 'secondary' : 'primary'" :aria-label="`${backDay ? 'Train anyway' : 'Start'} ${next.workout.name}`" data-up-next-start @click="start"><Icon name="play" :size="14" /> {{ backDay ? "Train anyway" : "Start" }}</button>
        <button v-if="offer && !running" type="button" class="btn sm secondary t-label" :disabled="plans.saving" data-go-lighter @click="goLighter(next.position)"><Icon name="feather" :size="14" /> Go lighter</button>
        <button v-else-if="undoable && !running" type="button" class="btn sm secondary t-label" aria-label="Undo the lighter week" :disabled="plans.saving" data-undo-lighter @click="goLighter(null)">Undo</button>
        <button v-else-if="hardWeek && !running" type="button" class="btn sm secondary t-label" :disabled="plans.saving" data-repeat-week @click="repeat(hardWeek)"><Icon name="refresh" :size="14" /> Repeat week {{ hardWeek }}</button>
        <button v-else-if="repeating && !running" type="button" class="btn sm secondary t-label" :aria-label="`Undo repeating week ${repeating}`" :disabled="plans.saving" data-undo-repeat @click="repeat(null)">Undo</button>
        <button v-if="stuck && !running" type="button" class="btn sm secondary t-label" data-next-try @click="openStuckLift(stuck.exerciseId)">{{ stuck.button }}</button>
        <button v-if="plan.back?.choice && !running" type="button" class="btn sm secondary t-label" :aria-label="`Change how ${several ? name : 'the plan'} goes on`" :disabled="plans.saving" data-plan-return-change @click="changeReturn">Change</button>
        <button v-if="!running && !backDay" type="button" class="btn sm secondary t-label" :aria-label="`Skip ${next.workout.name}`" :disabled="skipping" @click="skip">Skip</button>
      </div>
    </template>
  </li>
</template>

<style scoped>
.c1 { color: var(--text-primary); }
.m0 { margin: 0; }
.g2 { gap: var(--space-2xs); min-width: 0; }
.g8 { gap: var(--space-s); }
.nrow { padding-block: var(--space-m); }
.nrow:first-child { padding-top: 0; }
.nrow:last-child { padding-bottom: 0; }
.row.top { gap: var(--space-m); flex-wrap: nowrap; align-items: flex-start; }
.row.nhead { gap: 0 var(--space-s); flex-wrap: wrap; align-items: baseline; }
/* Under the words, past the disc, so the buttons line up with the name. */
.indent { padding-left: calc(var(--control-s) + var(--space-m)); }
.indent-well { margin-left: calc(var(--control-s) + var(--space-m)); }
.nbtns { flex-wrap: wrap; }
.drop { gap: var(--space-xs); flex-wrap: nowrap; align-items: center; }
.swap { display: grid; }
.swap > * { grid-area: 1 / 1; }
.ghost { visibility: hidden; }
.names { overflow-wrap: anywhere; }
/* A block's review, until it's opened: a line in a well over the plan's next workout. */
.blkline { width: 100%; gap: var(--space-s); flex-wrap: nowrap; align-items: center; min-height: var(--control-hit); padding: var(--space-xs) var(--space-m); border: 0; color: inherit; text-align: left; font: inherit; }
/* Back after a break: the plan's choices as rows, a disc, the words, a chevron. */
.rlist { gap: 0; }
.crow {
  width: 100%; min-height: var(--control-hit); gap: var(--space-m); padding: var(--space-s) 0; flex-wrap: nowrap; align-items: center;
  background: none; border: 0; border-bottom: 1px solid var(--color-border); color: inherit; text-align: left;
}
.crow:last-child { border-bottom: 0; }
/* All the weeks done: What next, in a well over the next session. */
.donewell { padding: var(--space-m); }
.dhead { flex-wrap: nowrap; }
.donewell .crow:last-child { padding-bottom: 0; }
</style>
