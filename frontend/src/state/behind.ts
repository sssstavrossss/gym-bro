import { computed, shallowRef } from "vue";
import { getTrainingNumbers, type TrainingNumbersResponse } from "../api";
import { behindIds, behindOf, behindWeeks, type Behind } from "../lib/behind";
import { awaySpans } from "../lib/life";
import { kindOfPlan } from "../lib/plan";
import { musclesOf, picksOf, volumeAim } from "../lib/priorities";
import { life, loadLife } from "./life";
import { loadPlan, plan } from "./plan";
import { training } from "./training";

/**
 * Muscles left behind (docs/training.md → Muscles left behind): worked out on the phone from the training numbers
 * Home's card loads, over the same weeks as your usual. Progress's Last 8 weeks card, Priorities and Home's grid all
 * read this one copy, so they always agree.
 */
const numbers = shallowRef<TrainingNumbersResponse | null>(null);
let loading: Promise<void> | null = null;

/** Home's card hands over what it loaded, so the rings need no load of their own. */
export function keepNumbers(answer: TrainingNumbersResponse): void {
  numbers.value = answer;
}

/** Loads the numbers (and Life happens, for the days away) when nothing has yet. Kept offline, like Home's card. */
export function loadBehind(): Promise<void> {
  if (life.state === "idle" || life.state === "failed") void loadLife();
  if (plan.state === "idle") void loadPlan();
  loading ??= getTrainingNumbers("all")
    .then((answer) => { numbers.value = answer; })
    .catch(() => undefined)
    .finally(() => { loading = null; });
  return loading;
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
