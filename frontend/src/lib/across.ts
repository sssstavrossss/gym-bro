// Sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans; README → Plans side
// by side): the server's `across` on a plan that gives way, applied to its next workout and worded for the plan's
// page, its workouts, the workout editor and Up next. Nothing is stored: the server works it out each time the plans
// load, so ending the other plan, or making this one main, brings the sets back.
import { estimateMinutes } from "./planEdit";
import { weekSets, type PlanExercise, type PlanWorkout, type UpNext } from "./plan";
import { listed, muscleName } from "./priorities";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

/** Why a muscle is still over the top after its plan gave way (server `AcrossReasons`). */
export type AcrossReason = "priority" | "keep" | "first" | "stations" | "helps" | "others";

/** A muscle that was over the top of its aim with the other plans, in sets a week. */
export interface AcrossMuscle {
  muscle: string;
  /** In this plan before giving way, after it, and in the plans it's counted with. */
  before: number;
  here: number;
  there: number;
  /** Why it's still over; absent or null when it isn't. */
  reason?: AcrossReason | string | null;
  /** The exercises the reason is about (first lifts, where it only helps, a priority's). */
  ids?: string[] | null;
}

/** Sets an exercise gives up each time its workout comes round (all of them when it's left out), and for which muscle. */
export interface AcrossOff {
  workout: string;
  exerciseId: string;
  sets: number;
  muscle: string;
}

/** A plan's sets counted across plans: the plans it's counted with (the main one first), the aim, and what it gives up. */
export interface PlanAcross {
  with: string[];
  aim: { low: number; high: number };
  muscles: AcrossMuscle[];
  off: AcrossOff[];
}

/** What a plan's next workout gives up while other plans run (`acrossNext`). */
export interface NextAcross {
  /** Sets fewer than the plan has, left-out exercises' included. */
  sets: number;
  /** The exercises left out. */
  dropped: string[];
  /** The plans it gives way to, as a phrase: "Hyrox", "Hyrox and Running". */
  with: string;
}

/** The legs, where a Hyrox plan's stations land. */
const LEGS = new Set(["quads", "hamstrings", "glutes", "calves"]);

const UPTO1 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

/** Sets off each exercise of one workout, by exercise id. */
export function offsOf(across: PlanAcross | null | undefined, workoutId: string): Map<string, number> {
  const offs = new Map<string, number>();
  for (const item of across?.off ?? []) if (item.workout === workoutId) offs.set(item.exerciseId, (offs.get(item.exerciseId) ?? 0) + item.sets);
  return offs;
}

/** Sets a workout gives up each time it comes round. */
export function setsOffIn(across: PlanAcross | null | undefined, workoutId: string): number {
  return [...offsOf(across, workoutId).values()].reduce((sum, sets) => sum + sets, 0);
}

/** Sets a week a plan gives up: each workout's, times how often it comes round (four days of four workouts is once). */
export function setsOffAWeek(across: PlanAcross | null | undefined, plan: { weekdays: readonly number[]; workouts: readonly PlanWorkout[] }): number {
  if (!across?.off.length || !plan.workouts.length) return 0;
  const sets = across.off.reduce((sum, item) => sum + item.sets, 0);
  return Math.round((sets * plan.weekdays.length) / plan.workouts.length);
}

/**
 * A workout's exercises with their sets off: fewer sets (`setsOf` the ones to start from), and the left-out ones gone,
 * a superset's next exercise starting it when its first is left out.
 */
function trim(
  exercises: readonly PlanExercise[],
  offs: ReadonlyMap<string, number>,
  setsOf: (item: PlanExercise) => number,
): { exercises: PlanExercise[]; sets: number; dropped: string[] } {
  const kept: PlanExercise[] = [];
  const dropped: string[] = [];
  let sets = 0;
  let lostHead = false;
  for (const item of exercises) {
    const cut = offs.get(item.exerciseId) ?? 0;
    if (cut && item.sets - cut <= 0) {
      sets += item.sets;
      dropped.push(item.exerciseId);
      lostHead = !item.superset || lostHead;
      continue;
    }
    const joined = item.superset && lostHead ? { ...item, superset: false } : item;
    lostHead = false;
    sets += cut;
    kept.push(cut ? { ...joined, sets: Math.max(1, setsOf(item) - cut), grow: 0 } : joined);
  }
  return { exercises: kept, sets, dropped };
}

/**
 * The plan's next workout as it runs beside the other plans: each exercise its sets off, the week's sets made plain
 * (the block's steps added), and one with none left out, its time worked out again. A lighter week gives nothing up:
 * it's already half. Unchanged, the same object comes back.
 */
export function acrossNext<T extends UpNext>(
  next: T | null,
  across: PlanAcross | null | undefined,
  planMinutes: number,
  withName: string,
  numbers: TrainingNumbers = NUMBERS,
): T | null {
  if (!next || !across || next.lighter) return next;
  const offs = offsOf(across, next.workout.id);
  if (!offs.size) return next;
  const steps = next.stepWeeks ?? [];
  const { exercises, sets, dropped } = trim(next.workout.exercises, offs, (item) => weekSets(item, false, next.week, steps, numbers));
  if (!sets || !exercises.length) return next;
  return {
    ...next,
    workout: { ...next.workout, exercises, minutes: estimateMinutes(exercises, planMinutes) },
    across: { sets, dropped, with: withName },
  };
}

/** A plan's workout as it runs beside the other plans, for its page: fewer sets, the left-out exercises gone. */
export function acrossWorkout(workout: PlanWorkout, across: PlanAcross | null | undefined, planMinutes: number): PlanWorkout {
  const offs = offsOf(across, workout.id);
  if (!offs.size) return workout;
  const { exercises, sets } = trim(workout.exercises, offs, (item) => item.sets);
  return sets && exercises.length ? { ...workout, exercises, minutes: estimateMinutes(exercises, planMinutes) } : workout;
}

/** Up next's line: "4 sets fewer with Hyrox". */
export function fewerLine(next: Pick<UpNext, "across">): string {
  const across = next.across;
  return across?.sets ? `${across.sets} ${across.sets === 1 ? "set" : "sets"} fewer with ${across.with}` : "";
}

/** One muscle on the plan's page: its sets a week with the others, what came off for it, and why it's still over. */
export interface AcrossRow {
  muscle: string;
  label: string;
  /** The total, rounded as the rule reads it. */
  total: number;
  here: string;
  there: string;
  /** Still over the top of the aim. */
  still: boolean;
  /** "Leg Extension 3 → 0 · Split Squat 3 → 2". */
  changes: string;
  stillLine: string;
  sideLine: string;
}

/** Names the rows and lines need. */
export interface AcrossNames {
  /** This plan's. */
  plan: string;
  /** The plans it's counted with, as one phrase ("Hyrox", "Hyrox and Running"). */
  others: string;
  /** The main plan is a Hybrid one (Hyrox): its stations count, mostly on the legs. */
  stationsMain: boolean;
}

/** The plan's page panel: each muscle that was over the top with the other plans, the most first. */
export function acrossRows(
  across: PlanAcross,
  workouts: readonly PlanWorkout[],
  names: AcrossNames,
  exerciseName: (id: string) => string,
  numbers: TrainingNumbers = NUMBERS,
): AcrossRow[] {
  const keep = numbers.priorities.keepSets;
  const given = across.off.length > 0;
  // An exercise given up in two workouts says which.
  const twice = new Set(across.off.map((item) => item.exerciseId).filter((id, index, all) => all.indexOf(id) !== index));
  return across.muscles.map((item) => {
    const changes = across.off.filter((off) => off.muscle === item.muscle).flatMap((off) => {
      const workout = workouts.find((source) => source.id === off.workout);
      const sets = workout?.exercises.find((exercise) => exercise.exerciseId === off.exerciseId)?.sets;
      if (!workout || sets == null) return [];
      return [`${exerciseName(off.exerciseId)}${twice.has(off.exerciseId) ? ` (${workout.name})` : ""} ${sets} → ${Math.max(0, sets - off.sets)}`];
    });
    const total = Math.round(item.here + item.there);
    const still = total > across.aim.high;
    const ids = (item.ids ?? []).map(exerciseName);
    return {
      muscle: item.muscle,
      label: muscleName(item.muscle),
      total,
      here: UPTO1.format(item.here),
      there: UPTO1.format(item.there),
      still,
      changes: changes.join(" · "),
      stillLine: still && given ? stillLine(item, names, ids, keep) : "",
      sideLine: !changes.length && !still ? "Down with the changes above: they help it too." : "",
    };
  });
}

/** Why a muscle is still over, by what's left of it. */
function stillLine(item: AcrossMuscle, names: AcrossNames, ids: string[], keep: number): string {
  switch (item.reason) {
    case "priority":
      return ids.length ? `Still over: the rest is ${listed(ids.slice(0, 3))}, a priority's exercises, which keep their sets.` : `A priority in ${names.plan}, so it keeps its sets.`;
    case "keep":
      return `Still over: ${Math.round(item.here) <= keep ? `this plan keeps ${keep}` : `a set less would take this plan under ${keep}`}, the least a plan keeps for a muscle.${names.stationsMain && LEGS.has(item.muscle) ? ` The stations in ${names.others} count, so legs get a lot.` : ""}`;
    case "first":
      return ids.length ? `Still over: the rest is ${listed(ids)}, ${ids.length > 1 ? "each its workout's" : "its workout's"} first lift, which keeps its sets.` : "Still over: the rest is first lifts, which keep their sets.";
    case "helps":
      return `Still over: the rest is half sets where it only helps${ids.length ? `, in ${listed(ids.slice(0, 3))}` : ""}.`;
    case "stations":
      return `Still over: the rest is ${ids.length ? `${listed(ids.slice(0, 3))}, ` : ""}stations and circuits, which keep their sets.`;
    case "others":
      return `Still over: the rest is ${ids.length ? `${listed(ids.slice(0, 3))}, which` : "what"} other muscles need to keep ${keep} a week.`;
    default:
      return "";
  }
}

/** The panel's last line: who gives way, how, and what brings the sets back. */
export function acrossFoot(across: PlanAcross, names: AcrossNames & { main: string }, hybrid: boolean, numbers: TrainingNumbers = NUMBERS): string {
  const keep = numbers.priorities.keepSets;
  if (!across.off.length) {
    const why = hybrid ? `stations are the race, each workout's first lift keeps its sets` : "each workout's first lift keeps its sets";
    return `${names.main} is your main plan, so ${names.plan} gives way, but nothing in it can: ${why}, and it keeps at least ${keep} for each muscle. Making ${names.plan} main lets ${names.main} give sets up instead.`;
  }
  if (hybrid) {
    return `${names.main} is your main plan, so ${names.plan} gives the sets up from its strength work, never a station or a workout's first lift. Making ${names.plan} main lets ${names.main} give way instead.`;
  }
  return `${names.main} is your main plan, so ${names.plan} gives the sets up, accessories first, never a workout's first lift. Ending ${names.main}, or making this plan main, brings them back.`;
}

/** A workout's line on its plan's page: "With Hyrox: Leg Extension left out · Split Squat 2 sets". */
export function giveLine(workout: PlanWorkout, across: PlanAcross | null | undefined, others: string, exerciseName: (id: string) => string): string {
  const offs = offsOf(across, workout.id);
  if (!offs.size) return "";
  const out: string[] = [];
  const fewer: string[] = [];
  for (const item of workout.exercises) {
    const cut = offs.get(item.exerciseId) ?? 0;
    if (!cut) continue;
    if (cut >= item.sets) out.push(exerciseName(item.exerciseId));
    else fewer.push(`${exerciseName(item.exerciseId)} ${item.sets - cut} ${item.sets - cut === 1 ? "set" : "sets"}`);
  }
  const parts = [out.length ? `${listed(out)} left out` : "", ...fewer].filter(Boolean);
  return parts.length ? `With ${others}: ${parts.join(" · ")}` : "";
}

/**
 * The main plan's line about a plan giving way to it: "Upper / Lower gives up 21 sets a week" over "So quads and
 * hamstrings aren't counted twice.", or, when it gave nothing, "Sets a week with Hyrox" over "Quads go over 14: see why."
 */
export function mainLine(
  across: PlanAcross,
  giver: { name: string; weekdays: readonly number[]; workouts: readonly PlanWorkout[] },
): { title: string; sub: string } | null {
  if (!across.muscles.length) return null;
  const sets = setsOffAWeek(across, giver);
  if (sets > 0) {
    const cut = new Set(across.off.map((item) => item.muscle));
    const muscles = across.muscles.filter((item) => cut.has(item.muscle)).map((item) => muscleName(item.muscle).toLowerCase());
    return { title: `${giver.name} gives up ${sets} ${sets === 1 ? "set" : "sets"} a week`, sub: `So ${listed(muscles)} ${muscles.length === 1 ? "isn't" : "aren't"} counted twice.` };
  }
  const labels = across.muscles.map((item) => muscleName(item.muscle));
  return { title: `Sets a week with ${giver.name}`, sub: `${listed(labels)} ${labels.length === 1 ? "goes" : "go"} over ${across.aim.high}: see why.` };
}

/** The workout editor's note: "4 sets fewer while Hyrox runs", and why, saying what's set here stays. */
export function editorNote(across: PlanAcross | null | undefined, workoutId: string, names: Pick<AcrossNames, "others" | "stationsMain"> & { main: string }): { title: string; sub: string } | null {
  const sets = setsOffIn(across, workoutId);
  if (!sets || !across) return null;
  const legs = names.stationsMain && across.off.some((item) => item.workout === workoutId && LEGS.has(item.muscle));
  return {
    title: `${sets} ${sets === 1 ? "set" : "sets"} fewer while ${names.others} runs`,
    sub: `${names.main} is your main plan, and ${legs ? "its stations work the same legs" : "it works the same muscles"}. What you set here stays, and comes back when ${names.others} ends.`,
  };
}

/** Under an exercise in the editor: "Left out while Hyrox runs", "2 sets while Hyrox runs", or nothing. */
export function exerciseAcrossLine(sets: number, off: number, others: string): string {
  if (!off) return "";
  const left = sets - off;
  return left <= 0 ? `Left out while ${others} runs` : `${left} ${left === 1 ? "set" : "sets"} while ${others} runs`;
}
