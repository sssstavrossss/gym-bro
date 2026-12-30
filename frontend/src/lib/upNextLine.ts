// What Up next says of a plan's next workout, under its name. Train's row, Home's training card and the server's
// answer to a connected AI all ask here, so they can't say different things of the same workout.
import { jointWords, lifeTag } from "./life";
import { emptyScratch, nextLine, placeLine, usualLine, type Plan, type PlanWorkout, type UpNext } from "./plan";
import { racePlace, raceTag } from "./race";
import { isBike, placeLine as weeksPlace, targetLine, targetOf, type RunTarget, type RunWeeks } from "./runWeeks";
import { NUMBERS } from "./trainingNumbers";
import { logsSession, sessionLine, sessionMinutes } from "./workoutLog";

type LoggedPlan = Pick<Plan, "kind" | "log">;

/** Done as one session: just logged, or with no exercises to log in it. */
const asSession = (plan: LoggedPlan, workout: PlanWorkout) => logsSession(plan, { workout }) || emptyScratch(plan.kind, workout);

/** The run a workout done as one session is this week, in a plan with `weeks` of its own (lib/runWeeks.ts `weeksNow`). */
export const runOf = (plan: LoggedPlan, workout: PlanWorkout, weeks: RunWeeks | null): RunTarget | null =>
  asSession(plan, workout) ? targetOf(workout, weeks) : null;

/** "6 exercises · 12 sets · ~40 min · lighter, not 100%", "45 min, was 60 · taper", "10 km · about 65 min at your pace". */
export function upNextLine(plan: LoggedPlan, next: UpNext, weeks: RunWeeks | null): string {
  const { workout } = next;
  // Race day (docs/training.md → Race day): a run the race shapes says how.
  if (next.race?.line) return `${next.race.line}${lifeTag(next)}`;
  const run = runOf(plan, workout, weeks);
  if (run) return `${targetLine(run, workout.name, isBike(workout.name, next.life))}${lifeTag(next)}`;
  if (logsSession(plan, next)) return `${sessionLine(workout)}${lifeTag(next)}`;
  if (emptyScratch(plan.kind, workout)) return usualLine(workout);
  return `${nextLine(next)}${lifeTag(next)}${raceTag(next)}`;
}

/** "Week 2 of 6 · 3 reps in reserve", "Week 3 of 9 · 2nd of 3 · easy on knees", and in race week ", for the race". */
export function upNextPlace(plan: Pick<Plan, "kind" | "blockWeeks" | "weekdays" | "startDate" | "goEasy">, next: UpNext, weeks: RunWeeks | null, today: string): string {
  if (!weeks) return `${placeLine(plan, next, today)}${racePlace(next)}`;
  // On the bike as the plan was fitted, for a joint you go easy on; a life event's bike says so in its own tag.
  const joint = isBike(next.workout.name) && !next.life?.bike ? plan.goEasy.find((item) => NUMBERS.life.bikeFor.includes(item)) : undefined;
  return `${weeksPlace(weeks, targetOf(next.workout, weeks), joint ? jointWords([joint]) : null)}${racePlace(next)}`;
}

/** How long a workout takes: a run's session, a session's usual time, else the estimate. A lighter week's sets are fewer than it was made for, so none. */
export function workoutMinutes(plan: LoggedPlan, workout: PlanWorkout, weeks: RunWeeks | null, lighter: boolean): number | null {
  if (asSession(plan, workout)) return runOf(plan, workout, weeks)?.minutes ?? sessionMinutes(workout);
  return lighter || !workout.exercises.length ? null : workout.minutes;
}

/** The minutes `upNextLine` says, a race's for a run near one. */
export const upNextMinutes = (plan: LoggedPlan, next: UpNext, weeks: RunWeeks | null): number | null =>
  next.race?.minutes?.now ?? workoutMinutes(plan, next.workout, weeks, next.lighter);
