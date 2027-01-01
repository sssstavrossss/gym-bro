import { computed, ref, shallowRef } from "vue";
import { ApiError, putSettings, ServerUnreachable } from "../api";
import { changed, sameTraining, trainingFrom, type TrainingSettings } from "../lib/training";
import { loadPlan, plan } from "./plan";
import { profile } from "./profile";
import { accountTraining, inTurn, shownTraining } from "./trainingTurns";

/** What's being changed: it's sent a moment after the last tap. */
const unsaved = shallowRef<Partial<TrainingSettings>>({});

/** Your training (README → Your training), with the changes that aren't saved yet. A profile loaded again with the same is no change. */
export const training = computed<TrainingSettings>((was) => {
  const now = { ...shownTraining(), ...unsaved.value };
  return was && sameTraining(now, was) ? was : now;
});

/** Counts Your training's saves, for what's fitted to it on the server (the plan library) to fetch again. */
export const trainingSaves = ref(0);

let timer: number | undefined;
let waiting: ((error: string) => void)[] = [];

/**
 * Saves Your training on the account. The sheet shows the change at once; it is sent a moment after the last
 * tap, and goes back when it couldn't be saved. Returns "" once saved, or what went wrong.
 */
export function saveTraining(next: TrainingSettings): Promise<string> {
  if (!profile.saved) return Promise.resolve("Set up your profile first.");
  unsaved.value = { ...unsaved.value, ...changed(trainingFrom(next), training.value) };
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    const done = waiting;
    waiting = [];
    void send(unsaved.value).then((error) => { for (const resolve of done) resolve(error); });
    unsaved.value = {};
  }, 400);
  return new Promise((resolve) => waiting.push(resolve));
}

async function send(change: Partial<TrainingSettings>): Promise<string> {
  try {
    await inTurn({ change: (training) => ({ ...training, ...change }), shown: true }, async (training) => {
      const was = profile.saved?.training;
      const { training: switched } = await putSettings({ training });
      // Every plan takes the warm-up and cool-down switches on the server: fetch them again to show them.
      // Growth follows your diet changes each plan's steps (docs/training.md → Life events): fetch them again too.
      const dieted = (was?.followDiet ?? true) !== (switched?.followDiet ?? true);
      if (switched && (dieted || plan.plans.some((each) => each.warmUp !== switched.warmUp || each.coolDown !== switched.coolDown))) void loadPlan();
    });
    trainingSaves.value++;
    return "";
  } catch (failure) {
    // The save after it took it along.
    if (sameTraining({ ...accountTraining(), ...change }, accountTraining())) return "";
    return failure instanceof ServerUnreachable ? "You're offline, so Your training wasn't changed."
      : failure instanceof ApiError ? failure.message : "Couldn't save Your training.";
  }
}
