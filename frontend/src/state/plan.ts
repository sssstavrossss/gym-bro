import { markRaw, reactive } from "vue";
import { ApiError, type LiftTry, type Plans, deletePastPlan, deletePlan, deletePlanLighter, deletePlanReturn, deleteWeekAgain, deleteWeekChange, getBlockReview, getPastPlans, getPlanHistory, getPlans, postLibraryPlan, postPlanAgain, postPlanUndo, postWeekAgain, postWeekChange, postWeeksKept, putMainPlan, putPlan, putBlockReview, putBlockSwaps, putPlanLighter, putPlanLog, putPlanReturn, putPlanWorkout, putScratchPlan, putWorkoutLoad, type ScratchPlanBody } from "../api";
import type { AnyReview } from "../lib/periodReview";
import type { PastPlan, PlanHistory } from "../lib/planHistory";
import { replaces, type Load, type WeekChange, type WeekChangeBody } from "../lib/sideBySide";
import type { ReviewSwaps, SwapPick } from "../lib/swaps";
import { defaultAnswers, kindOfPlan, sortPlans, withSaved, type Plan, type PlanAnswers, type PlanExercise, type PlanGoal, type PlanReturn } from "../lib/plan";
import { trainingAfter } from "../lib/training";
import type { PlanLog } from "../lib/workoutLog";
import { deviceTimeZone, loadProfile, profile } from "./profile";
import { inTurn } from "./trainingTurns";

/**
 * The training plans (README → Training plans): every active one, one per kind, Gym first. Offline, the last copy
 * shows; making or changing one needs a connection.
 */
export const plan = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  plans: [] as Plan[],
  /** This week's fixes to the plans (lib/sideBySide.ts): moves, swaps, lighter legs and Keep both. */
  week: [] as WeekChange[],
  /** The answers about stuck lifts (docs/training.md → Stuck lifts). */
  tries: [] as LiftTry[],
  saving: false,
  /** The last time the server was asked for them and answered (`plansAsked`): not the copy kept for offline. */
  answered: 0,
});

/** An active plan by its id. */
export function planById(id: string | null | undefined): Plan | null {
  return plan.plans.find((item) => item.id === id) ?? null;
}

/** The active plan a plan workout belongs to. */
export function planOfWorkout(workoutId: string | null | undefined): Plan | null {
  return workoutId ? plan.plans.find((item) => item.workouts.some((each) => each.id === workoutId)) ?? null : null;
}

/** The active plan of a kind (gym, hybrid …). */
export function planOfKind(kind: string): Plan | null {
  return plan.plans.find((item) => kindOfPlan(item) === kind) ?? null;
}

/** A change was saved: a load still on its way may be from before it. */
function changed(): void {
  kept = ++asked;
}

/** Takes the plans as a change left them. It may have ended what's tried for a lift, or brought it back, so that's asked for again. */
export function take(plans: Plan[]): void {
  changed();
  plan.plans = plans;
  plan.state = "ready";
  void loadPlan();
}

/** Puts a plan the server sent back in its place. */
function put(saved: Plan): void {
  take(plan.plans.map((item) => (item.id === saved.id ? markRaw(saved) : item)));
}

// Plans side by side (docs/training.md → Plans side by side): the main plan, a workout's tag, and this week's fixes.

/** The main plan's id: the one marked, else the first (an older server marks none). */
export function mainPlanId(): string | null {
  return plan.plans.find((item) => item.main)?.id ?? plan.plans[0]?.id ?? null;
}

/** Makes a plan the main one. Returns null when saved, else what went wrong. */
export async function setMainPlan(id: string): Promise<string | null> {
  try {
    const saved = await putMainPlan(id);
    take(sortPlans(saved).map((item) => markRaw(item)));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
}

/** A workout's tag next to other plans, by hand; null goes by what it holds. Returns null when saved, else what went wrong. */
export async function setWorkoutLoad(workoutId: string, load: Load | null): Promise<string | null> {
  try {
    put(await putWorkoutLoad(workoutId, load));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
}

/** A fix for this week; the ones it replaces go. Returns the change, or what went wrong as a string. */
export async function addWeekChange(body: WeekChangeBody): Promise<WeekChange | string> {
  try {
    const saved = await postWeekChange(body);
    changed();
    plan.week = [...plan.week.filter((row) => !(row.planId === saved.planId && row.week === saved.week && replaces(saved, row))), saved];
    return saved;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
}

/** Undoes a fix. Returns null when done, else what went wrong. */
export async function undoWeekChange(id: string): Promise<string | null> {
  const was = plan.week;
  plan.week = plan.week.filter((row) => row.id !== id);
  try {
    await deleteWeekChange(id);
    changed();
    plan.week = plan.week.filter((row) => row.id !== id);
    return null;
  } catch (error) {
    plan.week = was;
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
}

/** A new plan's goal and days, picked on Train's Make a plan card. The rest comes from Your training. */
export const planDraft = reactive({ goal: defaultAnswers().goal as PlanGoal, weekdays: defaultAnswers().weekdays });

export const PLAN_OFFLINE = "You're offline. Making or changing a plan needs a connection.";

/** The order the plans were asked for in: a load still on its way when a change lands would bring back the old ones. */
let asked = 0;
let kept = 0;

/** The last time they were asked for: an answer to a later one has what the server has now. */
export const plansAsked = () => asked;

/** Every plan as the server has them now, unless newer ones are here (`order`: when they were asked for). */
export function keepPlans(body: Plans, order = ++asked): void {
  if (order < kept) return;
  kept = order;
  plan.plans = sortPlans(body.plans).map((item) => markRaw(item));
  plan.week = body.week;
  plan.tries = body.tries;
  plan.state = "ready";
}

export async function loadPlan(): Promise<void> {
  if (plan.state === "idle" || plan.state === "failed") plan.state = "loading";
  const order = ++asked;
  try {
    // With plans here, the copy kept for offline could only bring back older ones.
    const body = await getPlans(plan.state !== "ready");
    // An answer landed while this was on its way: which of the two is newer can't be told, so it's asked again.
    if (order < kept && kept === asked) return loadPlan();
    keepPlans(body, order);
    if (kept === order && !body.kept) plan.answered = order;
  } catch {
    if (plan.state !== "ready") plan.state = "failed";
  }
}

/**
 * Makes a new plan (`planId` null), or remakes the plan `planId` (`startOver`: a new one from today in its place).
 * One of its kind it takes over from moves to Past plans. Returns null when saved, else what went wrong.
 */
export async function savePlan(answers: PlanAnswers, planId: string | null, startOver = false): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    await inTurn(async (newest) => {
      const before = plan.plans.length;
      const saved = markRaw(await putPlan(answers, deviceTimeZone(), planId, startOver));
      take(withSaved(plan.plans, saved, startOver ? planId : null));
      // One ended (started over, or taken over from): Past plans has it now.
      if (startOver || plan.plans.length < before + (planId ? 0 : 1)) void loadPastPlans();
      // The server keeps the answers as Your training, for the next plan.
      if (!newest()) void loadProfile();
      else if (profile.saved) profile.saved = { ...profile.saved, training: trainingAfter(answers, profile.saved.training) };
    });
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Makes a Cardio or Mobility plan (`planId` null) or changes that one (docs/training.md → Cardio and Mobility plans).
 * One of its kind it takes over from moves to Past plans. Returns null when saved, else what went wrong.
 */
export async function saveScratchPlan(body: ScratchPlanBody, planId: string | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    const before = plan.plans.length;
    const saved = markRaw(await putScratchPlan(body, deviceTimeZone(), planId));
    take(withSaved(plan.plans, saved));
    if (plan.plans.length < before + (planId ? 0 : 1)) void loadPastPlans();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/** Saves one workout's exercises as edited by hand. Returns null when saved, else what went wrong. */
export async function savePlanWorkout(
  id: string,
  exercises: PlanExercise[],
  name?: string,
  log?: { log: PlanLog; sessionMinutes?: number | null },
): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    put(await putPlanWorkout(id, exercises, name, log));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * What a plan's workouts log unless one logs its own way (docs/training.md → Logging and links). A new version.
 * Returns null when saved, else what went wrong.
 */
export async function setPlanLog(planId: string, log: PlanLog): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    put(await putPlanLog(planId, log));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Go lighter on the plan `planId` from `position` (the next workout's), or undo it with null. Returns null when
 * saved, else what went wrong (docs/training.md, Rules → A lighter week early).
 */
export async function setLighter(planId: string, position: number | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    const saved = await (position === null ? deletePlanLighter(planId) : putPlanLighter(planId, position));
    // A lighter week tried for a lift ends with it, on the server too.
    if (position === null) plan.tries = plan.tries.filter((item) => item.planId !== planId || item.kind !== "lighter");
    put(saved);
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * A written Cardio plan's weeks (docs/training.md → The plan library → Weeks): repeat a week from the next workout,
 * or with null undo it; `keep` is Keep it up after the last week. Returns null when saved, else what went wrong.
 */
export async function repeatWeek(planId: string, week: number | null): Promise<string | null> {
  return weeksCall(() => (week === null ? deleteWeekAgain(planId) : postWeekAgain(planId, week)));
}

export async function keepWeeks(planId: string): Promise<string | null> {
  return weeksCall(() => postWeeksKept(planId));
}

async function weeksCall(call: () => Promise<Plan>): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    put(await call());
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Back after a break (docs/training.md → Long breaks): start the block again or pick up where you left, or with null
 * (Change) ask again. Returns null when saved, else what went wrong.
 */
export async function answerReturn(planId: string, choice: PlanReturn | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    put(await (choice === null ? deletePlanReturn(planId) : putPlanReturn(planId, choice)));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/** Ends a plan, after the sheet asked: it moves to Past plans; the others carry on. Returns null when ended, else what went wrong. */
export async function endPlan(planId: string): Promise<string | null> {
  try {
    await deletePlan(planId);
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
  take(plan.plans.filter((item) => item.id !== planId));
  void loadPastPlans();
  return null;
}

/** Past plans (docs/training.md, Plan history): ended plans, latest first. Offline, the last copy shows. */
export const pastPlans = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  rows: [] as PastPlan[],
});

export async function loadPastPlans(): Promise<void> {
  if (pastPlans.state === "idle" || pastPlans.state === "failed") pastPlans.state = "loading";
  try {
    pastPlans.rows = markRaw(await getPastPlans());
    pastPlans.state = "ready";
  } catch {
    if (pastPlans.state !== "ready") pastPlans.state = "failed";
  }
}

/** A plan's history, or null when it couldn't load. */
export async function loadPlanHistory(id: string): Promise<PlanHistory | null> {
  try {
    return markRaw(await getPlanHistory(id));
  } catch {
    return null;
  }
}

/**
 * Use again: the past plan starts again from today, with its workout `first` (state/sideBySide.ts `againFirst`) or the
 * one it has first, and the plan of its kind running now moves to Past plans.
 */
export async function useAgain(id: string, first: string | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    take(withSaved(plan.plans, markRaw(await postPlanAgain(id, first))));
    await loadPastPlans();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Use this plan (docs/training.md → The plan library): a written plan starts on these days, fitted to Your training,
 * and the plan of its kind running now moves to Past plans. Returns the new plan's id, or what went wrong.
 */
export async function startLibraryPlan(id: string, weekdays: number[]): Promise<{ id: string } | string> {
  if (plan.saving) return PLAN_BUSY;
  plan.saving = true;
  try {
    const before = plan.plans.length;
    const saved = markRaw(await postLibraryPlan(id, weekdays));
    take(withSaved(plan.plans, saved));
    if (plan.plans.length < before + 1) void loadPastPlans();
    return { id: saved.id };
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/** Undo, from Use this plan's toast: the new plan goes, and the one it replaced is back. Returns null, or what went wrong. */
export async function undoLibraryPlan(id: string): Promise<string | null> {
  try {
    await postPlanUndo(id);
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
  await loadPlan();
  void loadPastPlans();
  return null;
}

/** Deletes a past plan and its history; its workouts stay. Returns null when deleted, else what went wrong. */
export async function deletePast(id: string): Promise<string | null> {
  try {
    await deletePastPlan(id);
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
  pastPlans.rows = markRaw(pastPlans.rows.filter((row) => row.id !== id));
  return null;
}

/** A block's review (docs/training.md → Block review), or what went wrong: it needs a connection. */
export async function loadBlockReview(planId: string, block: number): Promise<AnyReview | string> {
  try {
    return markRaw(await getBlockReview(planId, block));
  } catch (error) {
    return error instanceof ApiError ? error.message : REVIEW_OFFLINE;
  }
}

export const REVIEW_OFFLINE = "You're offline. A block's review needs a connection.";

/**
 * Answers a block's accessory swaps for the next block (`swap` empty keeps every exercise; null undoes the answer).
 * The plan changes with it. Returns the swaps as they are now, else what went wrong.
 */
export async function answerSwaps(planId: string, block: number, swap: SwapPick[] | null): Promise<{ swaps: ReviewSwaps | null } | string> {
  if (plan.saving) return PLAN_BUSY;
  plan.saving = true;
  try {
    const saved = await putBlockSwaps(planId, block, swap);
    put(saved.plan);
    return { swaps: saved.swaps };
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

export const PLAN_BUSY = "The plan is still saving. Try again in a moment.";

/**
 * Marks a block's review opened, with How was this block?'s answer when given (null keeps the one there). Up next's
 * line for it goes at once. Returns null when kept, else what went wrong.
 */
export async function markReview(planId: string, block: number, answer: number | null): Promise<string | null> {
  const opened = () => {
    plan.plans = plan.plans.map((item) => (item.id === planId && item.review?.block === block ? markRaw({ ...item, review: null }) : item));
  };
  opened();
  try {
    await putBlockReview(planId, block, answer);
    // Plans that landed meanwhile may still offer it, and so may ones still on their way.
    changed();
    opened();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : REVIEW_OFFLINE;
  }
}
