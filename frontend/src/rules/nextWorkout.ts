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
import { dayExercises, emptyScratch, finisherOf, hasBlocks, kindOfPlan, oneCircuit, planName, planWeek, returnLine, upNext, workoutSets, type DayExercise, type Plan, type PlanExercise, type PlanWorkout } from "../lib/plan";
import { planDays, planRows, type PastWorkout, type PlanDay, type PlanFacts } from "../lib/planDays";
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
  /** One of the plan's workouts was done or skipped today, so this is the one after it. */
  already: "done" | "skipped" | null;
  /** Null for a plan without blocks. */
  block: number | null;
  week: number;
  weeks: number | null;
  lighterWeek: boolean;
  /** A run's session this week, in words. */
  session: string | null;
  /** Null in a lighter week, whose sets are fewer than the estimate was made for, and with nothing to estimate from. */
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
  if (!exercises.length || oneCircuit({ exercises: [...exercises] })) return null;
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

/** Done as one session: just logged, or with no exercises to log in it. */
const asSession = (plan: Plan, workout: PlanWorkout) => logsSession(plan, { workout }) || emptyScratch(plan.kind, workout);

/** The run a session is this week, in a plan with weeks of its own. */
const runOf = (plan: Plan, workout: PlanWorkout, weeks: RunWeeks | null) => (asSession(plan, workout) ? targetOf(workout, weeks) : null);

/** How long a workout takes, where its line in Train says so: a run's session, a session's usual time, else the estimate. */
function minutesOf(plan: Plan, workout: PlanWorkout, weeks: RunWeeks | null, lighter: boolean): number | null {
  if (asSession(plan, workout)) return runOf(plan, workout, weeks)?.minutes ?? sessionMinutes(workout);
  return lighter || !workout.exercises.length ? null : workout.minutes;
}

/** What made today's workout differ from the plan, in the order the day was shaped. Hints: what happened, never by how much. */
function whyOf({ plan, next, days }: PlanDay, facts: Facts): Why[] {
  const { today, events } = facts;
  const { life, race } = next;
  const why: Why[] = [];
  const say = (text: string | false | null | undefined, aboutLife = false) => { if (text) why.push({ text, life: aboutLife }); };

  const back = backOn(events, today);
  say(back && `Every plan waits until ${raceDate(back)}`, true);
  const asks = plan.back && plan.back.choice == null && !plan.back.told;
  say(asks && `${returnLine(plan.back!, next, plan.blockWeeks)}. Train asks first whether to start the block again, pick up there, make a new plan or end it`);

  const from = days.find((day) => !day.out)?.from;
  say(!back && from && `Moved from ${weekdayShort(from)}, just this week`);
  // A swap's second half can come up in its own turn, with nothing to say.
  const swapped = weekShape(facts.week, plan.id, today).swaps[next.position] != null && next.turnId !== next.workout.id;
  say(swapped && `In ${plan.workouts.find((item) => item.id === next.turnId)?.name ?? "another workout"}'s place, just this week`);
  // Asked for, or begun by a race week.
  say(next.early && "A lighter week taken early");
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
  else if (race?.role === "back") say(`First legs workout back after a race (${race.title}): lighter, with the same weights`, true);
  else if (race) say(`${race.title}: ${race.line}`, true);
  if (back) return why;
  const coming = days.filter((day) => !day.out);
  const weeks = weeksNow(plan, facts.waiting);
  say(raceNote(kindOfPlan(plan), days, facts.races, today, (day) => ownTaper(plan.workouts, comingWeek(weeks, coming.indexOf(day)), true)), true);
  return why;
}

function nextOf(day: PlanDay, facts: Facts): NextWorkout {
  const { plan, next, days } = day;
  // The same place in the plan with nothing taken off for the day. A swap keeps the week and has the other workout.
  const own = upNext(plan, [], next.position)!;
  const made = plan.workouts.find((item) => item.id === next.workout.id) ?? own.workout;
  const weeks = weeksNow(plan, facts.waiting);
  const blocks = hasBlocks(plan);
  const madeSets = workoutSets(made.exercises, own);
  const main = dayExercises(next).filter((item) => !item.part);
  const alone = new Set([...(next.life?.eased ?? []), ...(next.life?.legs ?? [])]);
  const sets = totalSets(next.workout.exercises, main.map((item) => item.sets));
  // A run near a race has the race's minutes, as its line does.
  const race = next.race?.minutes;
  const minutes = race?.now ?? minutesOf(plan, next.workout, weeks, next.lighter);
  const run = runOf(plan, next.workout, weeks);
  const today = planRows(plan, facts).filter((row) => row.date === facts.today);
  const [first, ...later] = days.filter((item) => !item.out);

  return {
    plan: planName(plan), kind: kindOfPlan(plan), main: !!plan.main, workout: next.workout.name, on: first?.date ?? null,
    already: today.some((row) => row.done) ? "done" : today.length ? "skipped" : null,
    block: blocks ? next.block : null, week: weeks?.week ?? (blocks ? next.week : planWeek(plan.startDate, facts.today)), weeks: weeks?.of ?? (blocks ? plan.blockWeeks : null),
    lighterWeek: next.lighter,
    session: run && targetLine(run, next.workout.name, isBike(next.workout.name, next.life)),
    minutes, plannedMinutes: unless(race?.was ?? minutesOf(plan, made, weeks, own.lighter), minutes),
    sets, plannedSets: unless(totalSets(made.exercises, madeSets), sets),
    why: whyOf(day, facts),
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
