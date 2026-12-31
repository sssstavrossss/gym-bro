// When a plan that isn't saved yet would start, for the server (docs/training.md → The app's rules on the server): the
// days Train would give its workouts if it started today. A connected AI's draft tells them. Facts in and answers out
// are plain JSON.
import { backOn, waitsOn, type LifeEntry } from "../lib/life";
import { startingDays, type NewPlan } from "../lib/planDays";
import { raceDate, raceNote, raceWaits, raceWindows } from "../lib/race";

export interface NewPlanFacts extends NewPlan { today: string; events: readonly LifeEntry[] }

export interface NewPlanStart {
  /** The first day of each workout, in the order they come. One with no day in sight isn't there. */
  firsts: { on: string; workoutId: string }[];
  /** Why they aren't the plan's usual first days, empty when they are. It's always life events or a race. */
  why: string[];
}

/** How far ahead a workout's first day is looked for: past the weeks a race keeps heavy legs away. */
const WEEKS_AHEAD = 6;

export function newPlanStart({ today, events, ...made }: NewPlanFacts): NewPlanStart {
  const daysWith = (known: readonly LifeEntry[]) =>
    startingDays(made, { today, events: known, races: raceWindows(known), plans: [], week: [], done: [], waiting: [] }, made.weekdays.length * WEEKS_AHEAD);
  const firstsOf = (days: ReturnType<typeof daysWith>) =>
    made.workouts.flatMap(({ id }) => days.find((day) => !day.out && day.workout.id === id) ?? [])
      .sort((a, b) => a.position - b.position).map((day) => ({ on: day.date, workoutId: day.workout.id }));
  const days = daysWith(events);
  const firsts = firstsOf(days);
  const moved = firstsOf(daysWith([])).find((usual, at) => usual.on !== firsts[at]?.on || usual.workoutId !== firsts[at].workoutId)?.on;
  if (!moved) return { firsts, why: [] };

  const why: string[] = [];
  const wait = waitsOn(events, moved);
  if (wait) why.push(`Every plan waits ${wait.from > today ? `from ${raceDate(wait.from)} ` : ""}until ${raceDate(backOn(events, moved)!)}.`);
  const windows = raceWindows(events);
  const race = windows.find((item) => raceWaits([item], moved, made.kind));
  if (race) why.push(`It waits around the race on ${raceDate(race.day)}.`);
  const note = raceNote(made.kind, days.slice(0, made.weekdays.length), windows, today);
  if (note) why.push(note);
  return { firsts, why: why.length ? why : ["A race ahead moves some of its first days."] };
}
