// Training on Home's week strip and calendar: the history, workouts waiting to send and the plan's coming days, as
// lib/trainingDays.ts reads them. Reactive: call it inside a computed and it follows the stores.
import { skipDay } from "../lib/life";
import { doneThisWeek, projectDays } from "../lib/plan";
import { trainingByDay, type ComingWorkout, type DayWorkout } from "../lib/trainingDays";
import { life, loadLife } from "./life";
import { loadPlan, plan } from "./plan";
import { planNext, weekOf } from "./sideBySide";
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
  const waiting = workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []));
  const owners: Record<string, string> = {};
  const kinds: Record<string, string> = {};
  const coming: ComingWorkout[] = [];
  // Every plan's coming days (docs/training.md → Several plans), each done today by its own workouts only.
  for (const current of plan.plans) {
    for (const item of current.workouts) owners[item.id] = current.id;
    Object.assign(kinds, current.kinds);
    const next = planNext(current, waiting, today);
    if (!next) continue;
    const mine = (id: string | null | undefined) => id != null && owners[id] === current.id;
    const doneToday = workoutHistory.rows.some((row) => row.date === today && mine(row.planWorkoutId))
      || workout.pending.some((draft) => draft.date === today && mine(draft.plan?.workoutId));
    // Life happens (docs/training.md → Life events): days the plans wait, and a busy week's fewer days, are left out.
    const ids = new Set(current.workouts.map((item) => item.id));
    const weekDone = doneThisWeek(ids, [
      ...workoutHistory.rows,
      ...workout.pending.flatMap((draft) => (draft.plan ? [{ date: draft.date, planWorkoutId: draft.plan.workoutId }] : [])),
    ], today);
    // This week's fixes (docs/training.md → Plans side by side) move and swap its days.
    const days = projectDays(current, next, today, doneToday, current.weekdays.length * WEEKS_AHEAD, skipDay(life.events, current.id, today, weekDone), weekOf(current.id, today));
    coming.push(...days.map((day) => ({ ...day, planId: current.id })));
  }
  coming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return trainingByDay(workoutHistory.rows, workout.pending, coming, kinds, owners);
}
