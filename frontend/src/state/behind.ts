import { computed, shallowRef, watch } from "vue";
import { getTrainingNumbers, type TrainingNumbersResponse } from "../api";
import { behindIds, behindOf, behindWeeks, type Behind } from "../lib/behind";
import { awaySpans } from "../lib/life";
import { kindOfPlan } from "../lib/plan";
import { musclesOf, picksOf, volumeAim } from "../lib/priorities";
import { life, loadLife } from "./life";
import { loadPlan, plan } from "./plan";
import { training } from "./training";
import { workoutHistory } from "./workout";

/**
 * Muscles left behind (docs/training.md → Muscles left behind): worked out on the phone from the training numbers
 * Home's card loads, over the same weeks as your usual. Progress's Last 8 weeks card, Priorities and Home's grid all
 * read this one copy, so they always agree.
 */
const numbers = shallowRef<TrainingNumbersResponse | null>(null);
/** `numbersVersion()` when the answer was asked for. */
let asOf = 0;
let refreshes = 0;
let loading: { version: number; done: Promise<void> } | null = null;

/** The one copy of the training numbers, for what else is read from them (state/plateau.ts). */
export const trainingNumbers = computed(() => numbers.value);

/** Goes up with everything that moves the numbers: read before asking for them, it says which of two answers is newer. */
export const numbersVersion = () => workoutHistory.changes + refreshes;

/** Keeps an answer, unless one asked for later is here. Home's card hands over its own, so the rings need no load of theirs. */
export function keepNumbers(answer: TrainingNumbersResponse, version: number): void {
  if (version < asOf) return;
  numbers.value = answer;
  asOf = version;
}

/** No answer yet, or something has moved them since it was asked for. */
export const numbersStale = () => !numbers.value || asOf !== numbersVersion();

/** Asks for the numbers, or joins the ask already on the way. Kept offline, like Home's card; a failure says nothing. */
export function loadNumbers(): Promise<void> {
  const version = numbersVersion();
  if (loading?.version === version) return loading.done;
  const done = getTrainingNumbers("all")
    .then((answer) => keepNumbers(answer, version))
    .catch(() => undefined)
    .finally(() => { if (loading?.done === done) loading = null; });
  loading = { version, done };
  return done;
}

/** Asks again after something other than a workout moved them: the rate, the burn or an answer about the cut. */
export function refreshNumbers(): Promise<void> {
  refreshes++;
  return loadNumbers();
}

/** The longest a page waits for the numbers before it shows without them. */
const WAIT_MS = 1500;

const planSettled = () => plan.state === "ready" || plan.state === "failed";
/** The plan's first load, joined when it's already on its way. */
function planAtHand(): Promise<void> {
  if (plan.state === "idle") void loadPlan();
  if (planSettled()) return Promise.resolve();
  return new Promise((done) => {
    const stop = watch(planSettled, () => { stop(); done(); }, { flush: "sync" });
  });
}

/**
 * Waits for the first answer only, and for the plan, which has what's being tried: a page that loads with them shows
 * what's read from them from the start, not a moment later.
 */
export async function numbersAtHand(): Promise<void> {
  if (numbers.value && planSettled()) return;
  const both = Promise.all([numbers.value ? undefined : loadNumbers(), planAtHand()]);
  await Promise.race([both, new Promise((done) => { setTimeout(done, WAIT_MS); })]);
}

/** Loads the numbers, and Life happens for the days away. */
export function loadBehind(): Promise<void> {
  if (life.state === "idle" || life.state === "failed") void loadLife();
  if (plan.state === "idle") void loadPlan();
  return loadNumbers();
}

/** Whether there's an answer yet: until then the card shows Loading. */
export const behindLoaded = computed(() => numbers.value != null);

/** The plan the aim follows: the first Gym or Hybrid one, as /workouts/muscles does; else any. */
const aimPlan = computed(() => plan.plans.find((item) => ["gym", "hybrid"].includes(kindOfPlan(item))) ?? plan.plans[0] ?? null);

/** The experience the aim is for: the plan's, else Some experience (This week's card, the server). */
export const behindExperience = computed(() => aimPlan.value?.experience ?? null);

/** The weekly aim for that experience. */
export const behindAim = computed(() => volumeAim(behindExperience.value));

/** The muscles grown first: any plan's priorities and Your training's (picked, not yet in a plan, still counts). */
export const growing = computed(() => {
  const values = [...plan.plans.flatMap((item) => item.priorities ?? []), ...training.value.priorities];
  return [...new Set(picksOf(values).flatMap((pick) => musclesOf(pick)))];
});

/** The weeks it's over (your usual's), for "3 so far" before there are enough. */
export const behindCounted = computed(() => {
  const answer = numbers.value;
  return answer ? behindWeeks(answer, awaySpans(life.events, answer.to)) : [];
});

export const behind = computed<Behind | null>(() => {
  const answer = numbers.value;
  if (!answer) return null;
  return behindOf(answer.weeks, behindCounted.value, behindAim.value, growing.value);
});

/** The ids left behind (priorities.muscles), for the rings. */
export const behindMuscles = computed(() => behindIds(behind.value));
