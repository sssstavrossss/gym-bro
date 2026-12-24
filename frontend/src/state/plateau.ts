import { computed, watch } from "vue";
import { ApiError, deleteLiftTry, putLiftTry, type LiftReading, type LiftTry, type LiftTryAnswer } from "../api";
import { readAll } from "../lib/plateau";
import { NUMBERS } from "../lib/trainingNumbers";
import { toast, toastError } from "../ui";
import { loadNumbers, numbersStale, trainingNumbers } from "./behind";
import { keepPlans, loadPlan, plan, PLAN_OFFLINE } from "./plan";
import { rereadPrevious, workoutHistory } from "./workout";

/** What's been answered about each lift (docs/training.md → Stuck lifts), from the plan's own load. */
export const liftAnswers = computed((): Record<string, LiftTry | undefined> => Object.fromEntries(plan.tries.map((item) => [item.exerciseId, item])));

/** The try a lift has running or waiting for Keep it or Go back, if any. */
export const tryOf = (id: string): LiftTry | null => {
  const answer = liftAnswers.value[id];
  return answer && answer.state !== "quiet" ? answer : null;
};

/**
 * Stuck lifts: read once from each answer of the training numbers, for every place that says so. Null until there's an
 * answer, so offline with none kept there's simply no flag, and until the plan, which has what was answered, is here.
 */
export const plateau = computed(() => {
  if (!trainingNumbers.value || plan.state !== "ready") return null;
  const quiet = new Set(plan.tries.filter((item) => item.state === "quiet").map((item) => item.exerciseId));
  return readAll(trainingNumbers.value, NUMBERS, quiet);
});

/** For a component that says so: loads the numbers when there are none, and again after a workout changes. */
export function usePlateau(): void {
  if (plan.state === "idle" || plan.state === "failed") void loadPlan();
  watch(() => workoutHistory.changes, () => { if (numbersStale()) void loadNumbers(); }, { immediate: true });
}

/** Sends one change to a lift's answer and takes the plan it comes back with. "" while another is still going. */
async function send(id: string, call: () => ReturnType<typeof putLiftTry>): Promise<string | null> {
  if (plan.saving) return "";
  plan.saving = true;
  const swapped = liftAnswers.value[id]?.swapTo;
  try {
    keepPlans(await call());
    // The weight a lift starts at, and for a swap which lift it is, may have changed.
    void rereadPrevious([id, swapped, liftAnswers.value[id]?.swapTo].filter((item): item is string => !!item));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Answers about a lift, and on success a toast saying `done`, with Undo. Returns null when saved, else what went wrong.
 */
export async function answerLift(
  id: string,
  body: { answer: LiftTryAnswer; reading?: LiftReading; from?: string },
  done: string,
): Promise<string | null> {
  const error = await send(id, () => putLiftTry(id, body));
  const offerUndo = () => toast(done, { label: "Undo", run: () => void undo() });
  async function undo() {
    const failed = await send(id, () => deleteLiftTry(id, body.answer));
    if (failed) toastError(failed);
    // Something else was still saving: it can be tapped again.
    else if (failed === "") offerUndo();
  }
  if (error === null) offerUndo();
  return error;
}
