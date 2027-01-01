import { computed, ref, shallowRef } from "vue";
import { ApiError, putSettings, ServerUnreachable } from "../api";
import { changed, easyOn, trainingFrom, trainingOf, type TrainingSettings } from "../lib/training";
import { loadPlan, plan } from "./plan";
import { loadProfile, profile } from "./profile";
import { inTurn } from "./trainingTurns";

/** Changes the server hasn't taken yet. They show over the account's, which a profile loaded or a plan saved meanwhile can change. */
const unsaved = shallowRef<Partial<TrainingSettings> | null>(null);

const account = () => trainingOf(profile.saved?.training, plan.plans[0] ?? null);

/** Your training (README → Your training): the account's, else the plan's, else the defaults. */
export const training = computed<TrainingSettings>(() => ({ ...account(), ...unsaved.value }));

/** Counts Your training's saves, for what's fitted to it on the server (the plan library) to fetch again. */
export const trainingSaves = ref(0);

let timer: number | undefined;
let waiting: ((error: string) => void)[] = [];

/**
 * Saves Your training on the account. The sheet shows the change at once; it is sent a moment after the last
 * tap, so quick taps send once, and goes back if the save fails. Resolves with an error, or "".
 */
export function saveTraining(next: TrainingSettings): Promise<string> {
  if (!profile.saved) return Promise.resolve("Set up your profile first.");
  unsaved.value = { ...unsaved.value, ...changed(trainingFrom(next), training.value) };
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void inTurn(send), 400);
  return new Promise((resolve) => waiting.push(resolve));
}

/** Go easy for good: the server has put these joints in Your training. */
export function easedForGood(joints: readonly string[]): void {
  if (profile.saved) profile.saved = { ...profile.saved, training: easyOn(account(), joints) };
}

async function send(newest: () => boolean): Promise<void> {
  const change = unsaved.value;
  // The save before this one took it along.
  if (!change) return;
  const was = profile.saved?.training;
  const done = waiting;
  waiting = [];
  let error = "";
  try {
    const saved = await putSettings({ training: training.value });
    if (!newest()) void loadProfile();
    else if (profile.saved && saved.training) profile.saved = { ...profile.saved, training: saved.training };
    trainingSaves.value++;
    // Every plan takes the warm-up and cool-down switches on the server: fetch them again to show them.
    // Growth follows your diet changes each plan's steps (docs/training.md → Life events): fetch them again too.
    const switched = saved.training;
    const dieted = (was?.followDiet ?? true) !== (switched?.followDiet ?? true);
    if (switched && (dieted || plan.plans.some((each) => each.warmUp !== switched.warmUp || each.coolDown !== switched.coolDown))) void loadPlan();
  } catch (failure) {
    error = failure instanceof ServerUnreachable ? "You're offline, so Your training wasn't changed."
      : failure instanceof ApiError ? failure.message : "Couldn't save Your training.";
  }
  // One made while this was on its way goes next, and stays on screen until then.
  if (unsaved.value === change) unsaved.value = null;
  for (const resolve of done) resolve(error);
}
