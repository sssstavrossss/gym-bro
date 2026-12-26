// Editing a plan workout by hand (docs/training.md, phase 5; README → Edit a plan workout). The server checks the
// same limits (Training/PlanEdits.cs) and works out the minutes again; this file keeps the editor in them.
import type { ExerciseItem } from "./exercises";
import type { KeyNumber } from "./numberKeys";
import type { Plan, PlanExercise } from "./plan";
import { clock, restSeconds } from "./workout";

export const MAX_EXERCISES = 15;
export const MAX_NAME = 30;
export const MAX_SETS = 10;
export const MAX_REPS = 50;
export const MIN_SECONDS = 5;
export const MAX_SECONDS = 600;
export const MAX_REST = 600;
/** Holds and rest step by 15 seconds. */
export const TIME_STEP = 15;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How an exercise is prescribed: a rep range for lifts, seconds for holds, neither for cardio and carries. */
export function prescribedBy(measure: ExerciseItem["measure"]): "reps" | "seconds" | "none" {
  return measure === "weight_reps" || measure === "reps" ? "reps" : measure === "time" ? "seconds" : "none";
}

/**
 * An exercise added by hand gets what the generator would give it: sets by experience, the goal's rep range for a
 * compound or isolation move, a hold by experience, and the usual rest (a third less for fitness).
 */
export function defaultPrescription(item: ExerciseItem, plan: Pick<Plan, "goal" | "experience" | "minutes">): PlanExercise {
  const compound = item.mechanic === "compound";
  let sets = compound ? (plan.experience === "experienced" ? 4 : 3) : plan.experience === "new" ? 2 : 3;
  if (plan.minutes <= 20) sets = Math.min(sets, 2);
  let rest = restSeconds(item);
  if (plan.goal === "fitness") rest = Math.round((rest * 2) / 3 / 15) * 15;
  const by = prescribedBy(item.measure);
  if (by === "seconds") {
    const hold = plan.experience === "new" ? 30 : plan.experience === "experienced" ? 60 : 45;
    return { exerciseId: item.id, sets, repMin: null, repMax: null, seconds: hold, restSeconds: 60 };
  }
  if (by === "none") return { exerciseId: item.id, sets: 1, repMin: null, repMax: null, seconds: null, restSeconds: rest };
  const [repMin, repMax] = item.measure === "reps"
    ? compound ? [8, 15] : [10, 20]
    : plan.goal === "strength" ? compound ? [6, 8] : [8, 12]
    : plan.goal === "fitness" ? compound ? [8, 12] : [12, 15]
    : compound ? [6, 10] : [10, 15];
  return { exerciseId: item.id, sets, repMin, repMax, seconds: null, restSeconds: rest };
}

export function stepSets(exercise: PlanExercise, by: number): PlanExercise {
  return { ...exercise, sets: clamp(exercise.sets + by, 1, MAX_SETS) };
}

/** Moves one end of the rep range, pushing the other along so the low end never passes the high end. */
export function stepReps(exercise: PlanExercise, end: "low" | "high", by: number): PlanExercise {
  let low = exercise.repMin ?? 8;
  let high = exercise.repMax ?? 12;
  if (end === "low") {
    low = clamp(low + by, 1, MAX_REPS);
    high = Math.max(high, low);
  } else {
    high = clamp(high + by, 1, MAX_REPS);
    low = Math.min(low, high);
  }
  return { ...exercise, repMin: low, repMax: high };
}

export function stepSeconds(exercise: PlanExercise, by: number): PlanExercise {
  const now = exercise.seconds ?? 30;
  // Off-grid values (a hold of 5 or 50) land on the 15-second grid on the first step.
  const next = by > 0 ? Math.floor(now / TIME_STEP) * TIME_STEP + TIME_STEP : Math.ceil(now / TIME_STEP) * TIME_STEP - TIME_STEP;
  return { ...exercise, seconds: clamp(next, MIN_SECONDS, MAX_SECONDS) };
}

export function stepRest(exercise: PlanExercise, by: number): PlanExercise {
  const now = exercise.restSeconds;
  const next = by > 0 ? Math.floor(now / TIME_STEP) * TIME_STEP + TIME_STEP : Math.ceil(now / TIME_STEP) * TIME_STEP - TIME_STEP;
  return { ...exercise, restSeconds: clamp(next, 0, MAX_REST) };
}

/** One of an exercise's numbers in the editor: its row with − and +, and its place on the number keys. */
export interface PlanNumber extends Omit<KeyNumber, "value" | "ghost"> {
  /** What − and + say to a screen reader. */
  less: string;
  more: string;
  of: (exercise: PlanExercise) => number;
  /** One press of − or +. */
  press: (exercise: PlanExercise, by: 1 | -1) => PlanExercise;
  /** The exercise with this number typed. One end of a rep range pushes the other along, as a press does. */
  typed: (exercise: PlanExercise, value: number) => PlanExercise;
}
const COUNT = { unit: "", step: 1, format: "num", decimals: 0 } as const;
const TIME = { unit: "", step: TIME_STEP, format: "clock", decimals: 0 } as const;
const lowOf = (exercise: PlanExercise) => exercise.repMin ?? 8;
const highOf = (exercise: PlanExercise) => exercise.repMax ?? 12;

const SETS: PlanNumber = {
  key: "sets", name: "Sets", ...COUNT, min: 1, max: MAX_SETS, less: "One set less", more: "One set more",
  of: (exercise) => exercise.sets,
  press: stepSets,
  typed: (exercise, sets) => ({ ...exercise, sets }),
};
const REPS_LOW: PlanNumber = {
  key: "low", name: "Reps", spoken: "Reps, at least", ...COUNT, min: 1, max: MAX_REPS, less: "Fewer reps at least", more: "More reps at least",
  of: lowOf,
  press: (exercise, by) => stepReps(exercise, "low", by),
  typed: (exercise, low) => ({ ...exercise, repMin: low, repMax: Math.max(highOf(exercise), low) }),
};
const REPS_HIGH: PlanNumber = {
  key: "high", name: "to", spoken: "Reps, at most", ...COUNT, min: 1, max: MAX_REPS, less: "Fewer reps at most", more: "More reps at most",
  of: highOf,
  press: (exercise, by) => stepReps(exercise, "high", by),
  typed: (exercise, high) => ({ ...exercise, repMin: Math.min(lowOf(exercise), high), repMax: high }),
};
const HOLD: PlanNumber = {
  key: "hold", name: "Hold", ...TIME, min: MIN_SECONDS, max: MAX_SECONDS, less: "15 seconds less hold", more: "15 seconds more hold",
  of: (exercise) => exercise.seconds ?? 30,
  press: stepSeconds,
  typed: (exercise, seconds) => ({ ...exercise, seconds }),
};
const REST: PlanNumber = {
  key: "rest", name: "Rest", ...TIME, min: 0, max: MAX_REST, less: "15 seconds less rest", more: "15 seconds more rest",
  of: (exercise) => exercise.restSeconds,
  press: stepRest,
  typed: (exercise, restSeconds) => ({ ...exercise, restSeconds }),
};
/** An exercise's numbers in the editor, by how it is prescribed. */
export const PLAN_NUMBERS: Record<ReturnType<typeof prescribedBy>, PlanNumber[]> = {
  reps: [SETS, REPS_LOW, REPS_HIGH, REST],
  seconds: [SETS, HOLD, REST],
  none: [SETS, REST],
};

/** The list with one exercise moved up (-1) or down (+1); the same list at either end. */
export function moved<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** A set's work in seconds, as the server counts it (PlanGenerator.Work): a hold's time, a distance's, or 40. */
export function workSeconds(item: PlanExercise): number {
  if (item.seconds != null) return item.seconds;
  const metres = item.metres;
  if (metres != null) return metres >= 300 ? Math.floor((metres * 3) / 10) : 45 + Math.floor(metres / 2);
  return 40;
}

/**
 * The server's estimate (PlanGenerator.Minutes): the warm-up, then each exercise's sets, rest and changeover; an
 * EMOM or AMRAP block runs for its minutes and a changeover.
 */
export function estimateMinutes(exercises: readonly PlanExercise[], planMinutes: number): number {
  let seconds = planMinutes <= 20 ? 120 : 300;
  for (let index = 0; index < exercises.length; index++) {
    const item = exercises[index];
    if ((item.format === "emom" || item.format === "amrap") && item.minutes != null) {
      seconds += item.minutes * 60 + 60;
      while (exercises[index + 1]?.superset) index++;
      continue;
    }
    seconds += item.sets * (workSeconds(item) + item.restSeconds) + 60;
  }
  return Math.max(5, Math.round(seconds / 300) * 5);
}

/** "Rest 2:00", or "No rest". */
export function restLine(seconds: number): string {
  return seconds ? `Rest ${clock(seconds)}` : "No rest";
}

/** Same exercises, order and numbers as when the editor opened. */
export function sameExercises(a: readonly PlanExercise[], b: readonly PlanExercise[]): boolean {
  return a.length === b.length && a.every((item, index) => {
    const other = b[index];
    return item.exerciseId === other.exerciseId && item.sets === other.sets && item.repMin === other.repMin
      && item.repMax === other.repMax && item.seconds === other.seconds && item.restSeconds === other.restSeconds
      && (item.metres ?? null) === (other.metres ?? null) && !!item.superset === !!other.superset
      && (item.format ?? null) === (other.format ?? null) && (item.minutes ?? null) === (other.minutes ?? null);
  });
}

/**
 * The list with one exercise moved. Inside a circuit only the order changes: the circuit's join and clock stay
 * where they were. Moved past a circuit's edge, the exercise goes on its own, handing a circuit's clock on, and
 * the one it passed leaves the circuit it was joined to.
 */
export function movedExercise(exercises: readonly PlanExercise[], index: number, by: -1 | 1): PlanExercise[] {
  const to = index + by;
  if (index < 0 || index >= exercises.length || to < 0 || to >= exercises.length) return [...exercises];
  const lower = Math.max(index, to);
  if (exercises[lower].superset) {
    // The same circuit: the lower of the two is joined to the upper.
    const next = moved(exercises, index, by);
    for (const at of [index, to]) {
      next[at] = { ...next[at], superset: exercises[at].superset, format: exercises[at].format, minutes: exercises[at].minutes };
    }
    return next;
  }
  const gone = exercises[index];
  const handed = exercises.map((item, at) =>
    at === index + 1 && gone.format && item.superset ? { ...item, superset: false, format: gone.format, minutes: gone.minutes } : item);
  const next = moved(handed, index, by);
  const handedOn = !!gone.format && !!exercises[index + 1]?.superset;
  next[to] = { ...next[to], superset: false, format: handedOn ? null : gone.format, minutes: handedOn ? null : gone.minutes };
  next[index] = { ...next[index], superset: false };
  return tidyCircuits(next);
}

/** The list without one exercise; a circuit's first exercise hands its clock to the next one in the circuit. */
export function removed(exercises: readonly PlanExercise[], index: number): PlanExercise[] {
  const gone = exercises[index];
  const next = exercises.map((item, at) =>
    at === index + 1 && gone?.format && !gone.superset && item.superset ? { ...item, superset: false, format: gone.format, minutes: gone.minutes } : item);
  return tidyCircuits(next.filter((_, at) => at !== index));
}

/**
 * A plan circuit kept whole after an exercise is removed or moved: the first exercise starts a run, and the clock
 * stays on a run's first exercise (a removed or moved head hands it to the one now leading).
 */
export function tidyCircuits(exercises: readonly PlanExercise[]): PlanExercise[] {
  const next = exercises.map((item, index) => (index === 0 && item.superset ? { ...item, superset: false } : { ...item }));
  for (let index = 0; index < next.length; index++) {
    if (next[index].superset && next[index].format) {
      // A clock inside a run moves to the run's head, unless the head has one.
      let head = index;
      while (head > 0 && next[head].superset) head--;
      if (!next[head].format) next[head] = { ...next[head], format: next[index].format, minutes: next[index].minutes };
      next[index] = { ...next[index], format: null, minutes: null };
    }
  }
  return next;
}
