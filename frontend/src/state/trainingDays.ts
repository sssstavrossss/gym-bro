// Training on Home's week strip and calendar: the history, workouts waiting to send and the plan's coming days, as
// lib/trainingDays.ts reads them. Reactive: call it inside a computed and it follows the stores.
import { trainingByDay, type ComingWorkout, type DayWorkout } from "../lib/trainingDays";
import { ownIds } from "../lib/turns";
import { life, loadLife } from "./life";
import { loadPlan, plan } from "./plan";
import { comingDays } from "./sideBySide";
import { loadHistory, workout, workoutHistory } from "./workout";

/** Loads the plan and the workout history if nothing has yet (Home's training card and Train load the same). */
export function loadTrainingDays(): void {
  if (plan.state === "idle" || plan.state === "failed") void loadPlan();
  if (life.state === "idle" || life.state === "failed") void loadLife();
  if (workoutHistory.state === "idle" || workoutHistory.state === "failed") void loadHistory();
}

/** About a year of the plan's coming days, so a week paged ahead still shows its workouts. */
const WEEKS_AHEAD = 53;

export function trainingDays(today: string): Record<string, DayWorkout[]> {
  const owners: Record<string, string> = {};
  const kinds: Record<string, string> = {};
  const coming: ComingWorkout[] = [];
  // Every plan's coming days (docs/training.md → Several plans), each done today by its own workouts only.
  for (const current of plan.plans) {
    for (const id of ownIds(current)) owners[id] = current.id;
    Object.assign(kinds, current.kinds);
    coming.push(...comingDays(current, today, current.weekdays.length * WEEKS_AHEAD).map((day) => ({ ...day, planId: current.id })));
  }
  coming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return trainingByDay(workoutHistory.rows, workout.pending.map((draft) => ({ ...draft, tried: workout.tries[draft.id] })), coming, kinds, owners);
}
