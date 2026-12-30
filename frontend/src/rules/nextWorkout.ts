// What to train next, for the server (docs/training.md → The app's rules on the server): the workouts Train's Up next shows, worked out
// by the same rules from the account's facts. The server runs this file (`npm run rules` bundles it), so a connected AI
// and the app can't give two answers. Facts in and answers out are plain JSON.
import type { PreviousSets } from "../api";
import { fewerLine } from "../lib/across";
import { weekdayShort } from "../lib/dates";
import type { ExerciseItem } from "../lib/exercises";
import { asShown } from "../lib/growth";
import { backOn, busyDays, jointWords, kitWords, lifeToday, liveOf } from "../lib/life";
import { loadNext, moreNext } from "../lib/nextTime";
import { dayExercises, emptyScratch, finisherOf, hasBlocks, kindOfPlan, planName, planWeek, returnLine, upNext, weekSets, type DayExercise, type Plan, type PlanExercise, type PlanWorkout, type UpNext } from "../lib/plan";
import { planDays, type PastWorkout, type PlanDay, type PlanFacts } from "../lib/planDays";
import { awayText, loadTargetOf, perSet } from "../lib/progression";
import { comingWeek, ownTaper, raceDate, raceNote, raceWindows } from "../lib/race";
import { isBike, targetLine, targetOf, weeksNow, type RunWeeks } from "../lib/runWeeks";
import { weekShape } from "../lib/sideBySide";
import { logsSession, sessionMinutes } from "../lib/workoutLog";

export interface NextWorkoutFacts {
  today: string;
  /** Every running plan, as `GET /api/plan` gives them. */
  plans: readonly Plan[];
  week: PlanFacts["week"];
  events: PlanFacts["events"];
  /** The workouts done or skipped, the last year's. */
  done: readonly PastWorkout[];
  /** Your rest for an exercise, which goes before the plan's. */
  rests?: Readonly<Record<string, number>> | null;
  /**
   * The last time each exercise was done and what it is, by its id. Which exercises come up is this file's answer, so
   * the server asks once without them, and again with them for the weights and reps to try.
   */
  previous?: Readonly<Record<string, PreviousSets>> | null;
  items?: Readonly<Record<string, Pick<ExerciseItem, "measure" | "mechanic" | "equipment" | "category">>> | null;
}

/** Why it differs from the plan. `life`: it says something about a life event, which the person can keep from an AI. */
export interface Why { text: string; life: boolean }

export interface NextExercise {
  id: string;
  sets: number;
  /** The plan's sets this week, when today's aren't the same. */
  plannedSets: number | null;
  /** "6–10", or one number. */
  reps: string | null;
  seconds: number | null;
  metres: number | null;
  minutes: number | null;
  inReserve: number | null;
  restSeconds: number | null;
  format: string | null;
  joined: boolean;
  /** Lighter than the rest of the workout. */
  lighter: boolean;
  tryKg: number | null;
  /** Set by set. */
  tryReps: number[] | null;
  trySeconds: number[] | null;
  tryWhy: string | null;
}

export interface NextWorkout {
  plan: string;
  kind: string;
  main: boolean;
  workout: string;
  /** The day it comes on; null when the plan has none ahead. */
  on: string | null;
  doneToday: boolean;
  /** Null for a plan without blocks. */
  block: number | null;
  week: number;
  weeks: number | null;
  lighterWeek: boolean;
  /** A run's session this week, in words. */
  session: string | null;
  /** Null in a lighter week, whose sets are fewer than the estimate was made for. */
  minutes: number | null;
  plannedMinutes: number | null;
  sets: number | null;
  plannedSets: number | null;
  why: Why[];
  exercises: NextExercise[];
  /** The plan has these in this workout; today doesn't. */
  notToday: string[];
  comingDays: { on: string; workout: string }[];
}

type Facts = PlanFacts & Pick<NextWorkoutFacts, "rests" | "previous" | "items">;

const range = (min: number | null, max: number | null) => (min != null && max != null && min !== max ? `${min}–${max}` : min ?? max)?.toString() ?? null;

/** The planned number, unless it's today's too. */
const unless = (planned: number | null, today: number | null) => (planned === today ? null : planned);

/**
 * A workout's sets, counted as its line in Train does (lib/plan.ts `workoutLine`): a finisher on the clock is its
 * minutes, and a workout that's all one circuit goes by rounds, so it has none.
 */
function totalSets(exercises: readonly PlanExercise[], sets: readonly number[]): number | null {
  if (!exercises.length || (exercises[0].format && exercises.slice(1).every((item) => item.superset))) return null;
  return sets.slice(0, finisherOf({ exercises: [...exercises] })?.at).reduce((sum, count) => sum + count, 0);
}

/** What to try on an exercise, as its set table suggests it in the live workout. */
function toTry({ exercise, sets, target }: DayExercise, facts: Facts): Pick<NextExercise, "tryKg" | "tryReps" | "trySeconds" | "tryWhy"> {
  const none = { tryKg: null, tryReps: null, trySeconds: null, tryWhy: null };
  const last = facts.previous?.[exercise.exerciseId];
  const item = facts.items?.[exercise.exerciseId];
  if (!last || !item) return none;
  const eachSet = (values: readonly number[] | undefined) => (values?.length ? Array.from({ length: sets }, (_, index) => perSet(values, index)!) : null);
  const load = loadTargetOf(target, item.measure, item.mechanic, last.sets);
  const weight = load && loadNext(last, item, load);
  if (weight) {
    return {
      ...none, tryKg: weight.kg, tryReps: eachSet(weight.reps),
      tryWhy: weight.back ? `Easing back in after ${awayText(weight.back.days)} without it; the usual weight is ${weight.back.usualKg} kg`
        : weight.start ? "The first weight of something being tried because this lift was stuck" : null,
    };
  }
  const more = moreNext(last.sets, item, target);
  return more ? { ...none, tryReps: eachSet(more.reps), trySeconds: eachSet(more.seconds) } : none;
}

/** How long a workout takes: a run's session, a logged session's usual time, else the estimate. */
function minutesOf(plan: Plan, workout: PlanWorkout, weeks: RunWeeks | null): number {
  const run = targetOf(workout, weeks);
  if (run) return run.minutes;
  return logsSession(plan, { workout }) || emptyScratch(plan.kind, workout) ? sessionMinutes(workout) : workout.minutes;
}

/** What made today's workout differ from the plan, in the order the day was shaped. Hints: what happened, never by how much. */
function whyOf({ plan, next, days }: PlanDay, own: UpNext, facts: Facts): Why[] {
  const { today, events } = facts;
  const { life, race } = next;
  const why: Why[] = [];
  const say = (text: string | false | null | undefined, aboutLife = false) => { if (text) why.push({ text, life: aboutLife }); };

  const back = backOn(events, today);
  say(back && `Every plan waits until ${raceDate(back)}`, true);
  const asks = plan.back && plan.back.choice == null && !plan.back.told;
  say(asks && `${returnLine(plan.back!, next, plan.blockWeeks)}. Train asks first whether to start the block again, pick up there, make a new plan or end it`);

  const from = days.find((day) => !day.out)?.from;
  say(from && `Moved from ${weekdayShort(from)}, just this week`);
  say(weekShape(facts.week, plan.id, today).swaps[next.position] != null && `In ${own.workout.name}'s place, just this week`);
  say(own.early && "A lighter week taken early, as asked");
  say(fewerLine(next));

  if (life?.lighter === "sick") {
    const until = liveOf(events, today, "sick", "lighter")?.to;
    say(`Not 100%${until ? ` until ${raceDate(until)}` : ""}: a lighter workout with the same weights`, true);
  }
  say(life?.lighter === "rested" && "First workout back after resting: lighter, with the same weights", true);
  say(!!life?.eased?.length && "Back in after being sore or hurt: some exercises are lighter for now", true);
  const span = plan.life?.find((item) => item.from <= today && today <= item.to);
  say(life?.kit && `Away: made for ${kitWords(span?.equipment ?? []) || "the kit there"}`, true);
  say(!!life?.joints?.length && `Sore or hurt: easy on the ${jointWords(life.joints)}`, true);
  say(life?.bike && "On the bike instead of a run", true);
  const busyMinutes = lifeToday(events, today, null).busyMinutes;
  say(life?.busy && `Busy: fitted to ${busyMinutes} minutes`, true);
  const keeps = busyDays(events, plan.id, today);
  say(keeps != null && `A busy week: ${keeps} ${keeps === 1 ? "day" : "days"} of this plan`, true);
  say(!!life?.legs?.length && "Lighter legs, so it doesn't clash with another plan");

  if (race?.role === "week") say(`Race week (${race.title}): a lighter week`, true);
  else if (race?.role === "back") say(`First legs workout back after a race (${race.title}): lighter`, true);
  else if (race) say(`${race.title}: ${race.line}`, true);
  const coming = days.filter((day) => !day.out);
  const weeks = weeksNow(plan, facts.waiting);
  say(raceNote(kindOfPlan(plan), days, facts.races, today, (day) => ownTaper(plan.workouts, comingWeek(weeks, coming.indexOf(day)), true)), true);
  return why;
}

function nextOf(day: PlanDay, facts: Facts): NextWorkout {
  const { plan, next, days, doneToday } = day;
  // The same place in the plan with nothing taken off for the day. A swap keeps the week and has the other workout.
  const own = upNext(plan, [], next.position)!;
  const made = plan.workouts.find((item) => item.id === next.workout.id) ?? own.workout;
  const weeks = weeksNow(plan, facts.waiting);
  const blocks = hasBlocks(plan);
  const madeSets = made.exercises.map((item) => weekSets(item, own.lighter, own.week, own.stepWeeks ?? []));
  const main = dayExercises(next).filter((item) => !item.part);
  const alone = new Set([...(next.life?.eased ?? []), ...(next.life?.legs ?? [])]);
  const sets = totalSets(next.workout.exercises, main.map((item) => item.sets));
  const minutes = next.lighter ? null : minutesOf(plan, next.workout, weeks);
  const run = targetOf(next.workout, weeks);
  const [first, ...later] = days.filter((item) => !item.out);

  return {
    plan: planName(plan), kind: kindOfPlan(plan), main: !!plan.main, workout: next.workout.name, on: first?.date ?? null, doneToday,
    block: blocks ? next.block : null, week: weeks?.week ?? (blocks ? next.week : planWeek(plan.startDate, facts.today)), weeks: weeks?.of ?? (blocks ? plan.blockWeeks : null),
    lighterWeek: next.lighter,
    session: run && targetLine(run, next.workout.name, isBike(next.workout.name, next.life)),
    minutes, plannedMinutes: next.lighter && own.lighter ? null : unless(minutesOf(plan, made, weeks), minutes),
    sets, plannedSets: unless(totalSets(made.exercises, madeSets), sets),
    why: whyOf(day, own, facts),
    exercises: main.map((item): NextExercise => {
      const { exercise, target } = item;
      const at = made.exercises.findIndex((one) => one.exerciseId === exercise.exerciseId);
      return {
        id: exercise.exerciseId, sets: item.sets, plannedSets: unless(madeSets[at] ?? null, item.sets),
        reps: range(target.repMin, target.repMax), seconds: target.seconds, metres: target.metres ?? null, minutes: exercise.minutes ?? null,
        inReserve: target.repMin != null && !target.circuit ? target.rir : null,
        restSeconds: (facts.rests?.[exercise.exerciseId] ?? exercise.restSeconds) || null,
        format: exercise.format ?? null, joined: item.joined, lighter: alone.has(exercise.exerciseId), ...toTry(item, facts),
      };
    }),
    notToday: made.exercises.map((item) => item.exerciseId).filter((id) => !main.some((item) => item.exercise.exerciseId === id)),
    comingDays: later.map((item) => ({ on: item.date, workout: item.workout.name })),
  };
}

/** Every running plan's next workout, the soonest first, as Train has them. */
export function nextWorkouts({ rests, previous, items, ...given }: NextWorkoutFacts): NextWorkout[] {
  const facts: Facts = { ...given, plans: given.plans.map(asShown), races: raceWindows(given.events), waiting: [], rests, previous, items };
  const soonest = (workout: NextWorkout) => workout.on ?? "9999";
  return planDays(facts).map((day) => nextOf(day, facts)).sort((a, b) => (soonest(a) < soonest(b) ? -1 : soonest(a) > soonest(b) ? 1 : 0));
}
