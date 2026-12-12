import { markRaw, reactive } from "vue";
import { ApiError, deletePastPlan, deletePlan, deletePlanLighter, deletePlanReturn, getPastPlans, getPlan, getPlanHistory, postPlanAgain, putPlan, putPlanLighter, putPlanReturn, putPlanWorkout } from "../api";
import type { PastPlan, PlanHistory } from "../lib/planHistory";
import { defaultAnswers, type Plan, type PlanAnswers, type PlanExercise, type PlanGoal, type PlanReturn } from "../lib/plan";
import { trainingFrom } from "../lib/training";
import { deviceTimeZone, profile } from "./profile";

/** The training plan (README → Training plans). Offline, the last copy shows; making or changing one needs a connection. */
export const plan = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  current: null as Plan | null,
  saving: false,
});

/** A new plan's goal and days, picked on Train's Make a plan card. The rest comes from Your training. */
export const planDraft = reactive({ goal: defaultAnswers().goal as PlanGoal, weekdays: defaultAnswers().weekdays });

export const PLAN_OFFLINE = "You're offline. Making or changing a plan needs a connection.";

export async function loadPlan(): Promise<void> {
  if (plan.state === "idle" || plan.state === "failed") plan.state = "loading";
  try {
    const found = await getPlan();
    plan.current = found ? markRaw(found) : null;
    plan.state = "ready";
  } catch {
    if (plan.state !== "ready") plan.state = "failed";
  }
}

/** Makes or remakes the plan. Returns null when saved, else what went wrong. */
export async function savePlan(answers: PlanAnswers, startOver = false): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    plan.current = markRaw(await putPlan(answers, deviceTimeZone(), startOver));
    plan.state = "ready";
    if (startOver) void loadPastPlans();
    // The server keeps the answers as Your training, for the next plan.
    if (profile.saved) profile.saved = { ...profile.saved, training: trainingFrom(answers) };
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/** Saves one workout's exercises as edited by hand. Returns null when saved, else what went wrong. */
export async function savePlanWorkout(id: string, exercises: PlanExercise[], name?: string): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    plan.current = markRaw(await putPlanWorkout(id, exercises, name));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/**
 * Go lighter from `position` (the next workout's), or undo it with null. Returns null when saved, else what went
 * wrong (docs/training.md, Rules → A lighter week early).
 */
export async function setLighter(position: number | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    plan.current = markRaw(await (position === null ? deletePlanLighter() : putPlanLighter(position)));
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
export async function answerReturn(choice: PlanReturn | null): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    plan.current = markRaw(await (choice === null ? deletePlanReturn() : putPlanReturn(choice)));
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
}

/** Ends the plan, after the sheet asked: it moves to Past plans. Returns null when ended, else what went wrong. */
export async function endPlan(): Promise<string | null> {
  try {
    await deletePlan();
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  }
  plan.current = null;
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

/** Use again: the past plan starts again from today, and the plan running now moves to Past plans. */
export async function useAgain(id: string): Promise<string | null> {
  if (plan.saving) return null;
  plan.saving = true;
  try {
    plan.current = markRaw(await postPlanAgain(id));
    plan.state = "ready";
    await loadPastPlans();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : PLAN_OFFLINE;
  } finally {
    plan.saving = false;
  }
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
