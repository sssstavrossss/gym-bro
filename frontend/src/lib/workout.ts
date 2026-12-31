// A workout being logged, as pure data and rules (docs/training.md, phase 2). The state module keeps it
// on the phone while it runs; the API stores it whole when it finishes (README → Workouts).
import { addDays, dayMonth, parse } from "./dates";
import { cardioSet, distanceText, paceUnit } from "./cardio";
import type { ExerciseItem, ExerciseMeasure } from "./exercises";
import type { PlanTarget } from "./plan";
import { DROP_SETS, dropKg, dropPlace, lastDrop, roundKg, setWorth } from "./dropSets";
import { setsLabel } from "./format";
import { perSet } from "./progression";
import { remade } from "./setIdentity";

/** What a suggestion puts in a working set's hints: a weight, and reps or seconds set by set (lib/progression.ts). */
export interface SetSuggestion {
  kg?: number;
  reps?: number[];
  seconds?: number[];
}
import { fromBlockBody, stopped, toBlockBody, type TimedBlockBody, type TimedState } from "./timed";
import type { RepeatExercise } from "./train";
import type { PlanPlace } from "./turns";

export type SetType = "warmup" | "working" | "drop";
export type SetField = "kg" | "reps" | "rir" | "seconds" | "metres";

export interface WorkoutSetValues {
  kg: number | null;
  reps: number | null;
  rir: number | null;
  seconds: number | null;
  metres: number | null;
}

export interface DraftSet extends WorkoutSetValues {
  type: SetType;
  /** ISO time it was ticked off, or null while it isn't. */
  doneAt: string | null;
}

export interface DraftExercise {
  /** Stable within the workout, so the same exercise can appear twice. */
  key: string;
  exerciseId: string;
  sets: DraftSet[];
  /** From a plan workout: the range, reps in reserve and rest to aim for. */
  target?: PlanTarget | null;
  /** Done together with the exercise before it (a superset, or a circuit of three or more): rest comes after each round. */
  superset?: boolean;
  /** On the first exercise of a run done on the clock: its format, clock and score (lib/timed.ts). */
  timed?: TimedState | null;
  /** From a plan with a warm-up or cool-down: which one it's in. The plan's own exercises have none. */
  part?: WorkoutPart | null;
  /** The rest after its sets, in seconds, set on the number keys in this workout. Wins over the plan's and ours. */
  rest?: number | null;
}

export type WorkoutPart = "warmup" | "cooldown";

export interface DraftWorkout {
  /** The app's own id, sent with PUT /api/workouts/{id}. */
  id: string;
  date: string;
  /** Null for a workout logged afterwards without times. */
  startedAt: string | null;
  endedAt: string | null;
  name: string | null;
  exercises: DraftExercise[];
  /** When the rest timer runs out (ISO), and how long it was set for, in seconds. */
  restEndsAt: string | null;
  restFor: number;
  /** When that rest started. Missing in a draft kept from before it was: `restFor` before its end. */
  restStartedAt?: string | null;
  /** The plan workout it's done from, and its place in the sequence. Missing for a free workout. */
  plan?: PlanPlace | null;
  /** Saved as skipped. Adding sets to it and saving makes it done. */
  skipped?: boolean;
  /** The start (or end) was set by hand on the time card, so the first exercise added doesn't move it to now. */
  timesSet?: boolean;
  /** Saved with no sets: its kind (a just-the-session plan workout), which the server can't take from exercises. */
  kind?: string | null;
  /** A note, and how it felt (1 easy, 5 steady, 10 hard), from Workout done or Log it. */
  notes?: string | null;
  effort?: number | null;
  /** For a workout done outside every plan: how it was counted (lib/workoutLog.ts), and for which plan. */
  planLink?: "instead" | "extra" | "none" | null;
  linkPlanId?: string | null;
  /** Paused since (ISO): the clock and a running rest hold, and nothing is ticked off until it's resumed. */
  pausedAt?: string | null;
  /** The pauses before, in seconds: left out of the clock. Kept on this device only (the saved length counts them). */
  pausedSeconds?: number;
  /** Of one waiting to send: the account has it as it was before this change. Kept on this device only. */
  onAccount?: boolean;
  /** Of one opened from the account, which keeps no targets: the exercises that were lighter, null when it doesn't know. */
  lighter?: string[] | null;
}

/** A set as the API sends it back (`GET /api/workouts/previous`). */
export interface SavedSet extends WorkoutSetValues {
  exerciseId: string;
  block: number;
  type: SetType;
  calories: number | null;
  doneAt: string | null;
}

export interface WorkoutRequestBody {
  date: string;
  timeZone: string;
  /** Left to the server, which takes it from the exercises (cardio, hybrid, strength), except with no sets. */
  kind: string | null;
  name: string | null;
  status: "done" | "skipped";
  startedAt: string | null;
  endedAt: string | null;
  planWorkoutId: string | null;
  sequencePosition: number | null;
  planTurnId: string | null;
  /** The exercises it was made lighter for, so a try's start weight waits. Null leaves what the account has. */
  lighter: string[] | null;
  notes: string | null;
  effort: number | null;
  planLink: "instead" | "extra" | "none" | null;
  planId: string | null;
  sets: (WorkoutSetValues & { exerciseId: string; block: number; type: SetType; calories: null; doneAt: string | null })[];
  blocks: TimedBlockBody[];
}

/** The fields a set records for each measure, in the order they are typed. */
export function measureFields(measure: ExerciseMeasure): SetField[] {
  switch (measure) {
    case "weight_reps": return ["kg", "reps", "rir"];
    case "reps": return ["reps", "rir"];
    case "time": return ["seconds"];
    case "distance_time": return ["metres", "seconds"];
    case "weight_distance": return ["kg", "metres"];
  }
}

export const FIELD_LABELS: Record<SetField, string> = { kg: "kg", reps: "Reps", rir: "RIR", seconds: "Time", metres: "m" };

export function emptySet(type: SetType = "working"): DraftSet {
  return { type, kg: null, reps: null, rir: null, seconds: null, metres: null, doneAt: null };
}

/**
 * Grey hints for a set that hasn't been typed in: this workout's set before it when that one is done,
 * else the same set last time, else last time's final set, with the suggested weight, reps or seconds on working sets.
 * Ticking a set takes its hints as values.
 */
export function setHints(
  exercise: DraftExercise,
  index: number,
  lastTime: readonly SavedSet[],
  suggestion?: SetSuggestion | null,
): WorkoutSetValues {
  const drop = dropPlace(exercise.sets, index);
  if (drop) return dropHints(exercise, index, drop, lastTime, suggestion);
  // The set before it, past any drop sets (lighter on purpose); a warm-up done before it doesn't set a working set's weight.
  const type = exercise.sets[index]?.type;
  let at = index - 1;
  while (at > 0 && exercise.sets[at].type === "drop") at--;
  const before = exercise.sets[at];
  const fromBefore = !!before?.doneAt && (before.type !== "warmup" || type === "warmup");
  // Last time's set in the same place: a working set its working set (drop sets don't shift them), a warm-up as before.
  const lastWorking = lastTime.filter((set) => set.type === "working");
  const source: WorkoutSetValues | undefined = fromBefore
    ? before
    : type === "working"
      ? lastWorking[exercise.sets.slice(0, index).filter((set) => set.type === "working").length] ?? lastWorking[lastWorking.length - 1] ?? lastTime[lastTime.length - 1]
      : lastTime.filter((set) => set.type !== "warmup")[index - warmupsBefore(exercise, index)] ?? lastTime[lastTime.length - 1];
  // A working set not following one done today takes the suggested weight, and the reps or seconds to aim for.
  const suggested = !fromBefore && suggestion && exercise.sets[index]?.type === "working" ? suggestion : null;
  const workingIndex = exercise.sets.slice(0, index).filter((set) => set.type === "working").length;
  // A plan's target sets this week's reps in reserve, a hold's time until there is a last time, a set number of reps
  // (20 wall balls) the same way, and the distance to cover.
  const fixed = exercise.target?.repMin != null && exercise.target.repMin === exercise.target.repMax ? exercise.target.repMin : null;
  return {
    kg: suggested?.kg ?? source?.kg ?? null,
    reps: perSet(suggested?.reps, workingIndex) ?? source?.reps ?? fixed,
    rir: exercise.target?.circuit ? null : exercise.target?.rir ?? source?.rir ?? null,
    seconds: perSet(suggested?.seconds, workingIndex) ?? source?.seconds ?? exercise.target?.seconds ?? null,
    metres: exercise.target?.metres ?? source?.metres ?? null,
  };
}

/** The number a set shows: its own, else its hint. A done set has only what it was logged with. */
export function shownNumber(set: DraftSet, hints: WorkoutSetValues, field: SetField): number | null {
  return set[field] ?? (set.doneAt ? null : hints[field]);
}

/**
 * A drop set's hints (lib/dropSets.ts): last time's drop in the same place (the k-th after the same working set), its
 * weight the same share of today's working set as it was of last time's, and its reps; with none, about 80% of the set
 * above with the same reps, and no weight where that one was logged without. Taken to failure: RIR 0.
 */
function dropHints(
  exercise: DraftExercise,
  index: number,
  place: { parent: number; working: number; k: number },
  lastTime: readonly SavedSet[],
  suggestion?: SetSuggestion | null,
): WorkoutSetValues {
  const valueOf = (at: number): WorkoutSetValues => {
    const hints = setHints(exercise, at, lastTime, suggestion);
    const shown = (field: SetField) => shownNumber(exercise.sets[at], hints, field);
    return { kg: shown("kg"), reps: shown("reps"), rir: shown("rir"), seconds: shown("seconds"), metres: shown("metres") };
  };
  const above = valueOf(index - 1);
  const last = lastDrop(lastTime, place);
  const parentKg = place.k === 1 ? above.kg : valueOf(place.parent).kg;
  // Logged without a weight, the set it drops from has no share to take (#532).
  const bare = parentKg == null && !!exercise.sets[place.parent].doneAt;
  const kg = last?.drop.kg != null && !bare
    ? last.parent.kg && parentKg != null ? roundKg((last.drop.kg / last.parent.kg) * parentKg) : last.drop.kg
    : dropKg(above.kg);
  return {
    kg,
    reps: last?.drop.reps ?? above.reps,
    rir: exercise.target?.circuit ? null : DROP_SETS.rir,
    seconds: last?.drop.seconds ?? above.seconds,
    metres: last?.drop.metres ?? above.metres,
  };
}

function warmupsBefore(exercise: DraftExercise, index: number): number {
  return exercise.sets.slice(0, index).filter((set) => set.type === "warmup").length;
}

/** Ticks a set off: empty fields take their hints. Ticking again undoes it and keeps what was typed. */
export function toggleSet(set: DraftSet, hints: WorkoutSetValues, fields: readonly SetField[], now: Date): DraftSet {
  if (set.doneAt) return { ...set, doneAt: null };
  const filled = { ...set, doneAt: now.toISOString() };
  for (const field of fields) if (filled[field] == null) filled[field] = hints[field];
  return filled;
}

/** A set that counts toward totals: ticked off, not a warm-up. Same rule as the API. */
export function setCounts(set: DraftSet): boolean {
  return set.doneAt != null && set.type !== "warmup";
}

/**
 * What the sets that count come to (a drop set half, lib/dropSets.ts `setWorth`), how many are ticked off and planned
 * (warm-ups left out, each set one), kg × reps, and the distance covered (metres of sets with no weight: a run, not a
 * sled push).
 */
export function workoutTotals(workout: DraftWorkout): { sets: number; ticked: number; plannedSets: number; volumeKg: number; metres: number } {
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  const counted = sets.filter(setCounts);
  return {
    sets: counted.reduce((sum, set) => sum + setWorth(set.type), 0),
    ticked: counted.length,
    plannedSets: sets.filter((set) => set.type !== "warmup").length,
    volumeKg: Math.round(counted.reduce((sum, set) => sum + (set.kg ?? 0) * (set.reps ?? 0), 0) * 100) / 100,
    metres: Math.round(counted.reduce((sum, set) => sum + (set.kg == null ? set.metres ?? 0 : 0), 0) * 10) / 10,
  };
}

/** Sets not ticked off, which Finish leaves out. */
export function undoneSets(workout: DraftWorkout): number {
  return workout.exercises.reduce((count, exercise) => count + exercise.sets.filter((set) => !set.doneAt).length, 0);
}

/**
 * Rest after a set, in seconds, by group (docs/training.md research notes; the plan's rests use the same table,
 * backend `PlanGenerator.Rest`): heavy barbell compounds, other compounds, isolation, core, and after a warm-up.
 * One table, so the lengths can change without the rule.
 */
export const REST = { heavy: 180, compound: 150, isolation: 105, core: 90, warmup: 15 } as const;

/** The group's rest: none after cardio, stretches and timed holds; core first, then barbell compounds, compounds, isolation. */
export function restSeconds(item: Pick<ExerciseItem, "category" | "mechanic" | "measure" | "primaryMuscles" | "equipment">): number {
  if (item.category === "cardio" || item.category === "stretching" || item.measure === "time" || item.measure === "distance_time") return 0;
  if (item.primaryMuscles.includes("abdominals")) return REST.core;
  if (item.mechanic === "compound") return item.equipment === "barbell" ? REST.heavy : REST.compound;
  return REST.isolation;
}

/** Seconds left on the rest timer, never below 0, or null when none is running. */
export function restLeft(workout: Pick<DraftWorkout, "restEndsAt">, now: number): number | null {
  if (!workout.restEndsAt) return null;
  return Math.max(0, Math.ceil((Date.parse(workout.restEndsAt) - now) / 1000));
}

/** "1:05", "12:40", "1:02:03". */
export function clock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function number(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * One set in words, for "last time" and the done summary: "80 × 8", "12 reps", "1:30", "40 kg · 20 m", and with the
 * exercise's id a cardio set gets its pace, "5 km · 25:00 · 5:00 /km" (lib/cardio.ts).
 */
export function formatSet(set: WorkoutSetValues, measure: ExerciseMeasure, exerciseId?: string): string {
  switch (measure) {
    case "weight_reps":
      if (set.kg == null) return set.reps == null ? "—" : `${set.reps} reps`;
      return `${number(set.kg)} × ${set.reps ?? "—"}`;
    case "reps":
      return set.reps == null ? "—" : `${set.reps} reps`;
    case "time":
      return set.seconds == null ? "—" : clock(set.seconds);
    case "distance_time":
      return cardioSet(set, exerciseId ? paceUnit(exerciseId) : null);
    case "weight_distance":
      return [set.kg != null ? `${number(set.kg)} kg` : null, set.metres != null ? `${number(set.metres)} m` : null].filter(Boolean).join(" · ") || "—";
  }
}

/** A field's value as the cell shows it. Time shows as m:ss. */
export function fieldText(field: SetField, value: number | null): string {
  if (value == null) return "";
  return field === "seconds" ? clock(value) : number(value);
}

function linkOf(workout: DraftWorkout): WorkoutRequestBody["planLink"] {
  const link = workout.planLink ?? null;
  if (link === "instead") return workout.plan ? link : null;
  if (link === "extra") return !workout.plan && workout.linkPlanId ? link : null;
  return link === "none" && !workout.plan ? link : null;
}

/** The whole workout as `PUT /api/workouts/{id}` takes it. Each exercise is its own block, except that a superset shares one. */
export function toRequest(workout: DraftWorkout, timeZone: string): WorkoutRequestBody {
  let block = -1;
  const exercises = apart(workout.exercises);
  const blocks = exerciseGroups(exercises).flatMap((run, index) => (run[0].timed ? [toBlockBody(run[0].timed, run, index)] : []));
  return {
    date: workout.date,
    timeZone,
    kind: workout.kind && !workout.exercises.some((exercise) => exercise.sets.length) ? workout.kind : null,
    name: workout.name,
    status: workout.skipped && !workout.exercises.some((exercise) => exercise.sets.length) ? "skipped" : "done",
    startedAt: workout.startedAt,
    endedAt: workout.endedAt,
    planWorkoutId: workout.plan?.workoutId ?? null,
    sequencePosition: workout.plan?.position ?? null,
    planTurnId: workout.plan?.turnId ?? null,
    lighter: workout.lighter === undefined ? exercises.filter((exercise) => exercise.target?.lighter).map((exercise) => exercise.exerciseId) : workout.lighter,
    notes: workout.notes?.trim() || null,
    effort: workout.effort ?? null,
    // "instead" only on a plan workout; "extra" with its plan; "none" with nothing (the server checks the same).
    planLink: linkOf(workout),
    planId: linkOf(workout) === "extra" ? workout.linkPlanId ?? null : null,
    sets: exercises.flatMap((exercise, at) => {
      if (at === 0 || !exercise.superset) block++;
      return exercise.sets.map((set) => ({
      exerciseId: exercise.exerciseId,
      block,
      type: set.type,
      kg: set.kg,
      reps: set.reps,
      rir: set.rir,
      seconds: set.seconds,
      metres: set.metres,
      calories: null,
      doneAt: set.doneAt,
    }));
    }),
    blocks,
  };
}

/**
 * Drops sets that weren't ticked off, then exercises left with none. What a save keeps. A drop set left with only a
 * warm-up, or nothing, before it is kept as a working set (#454). A superset stays one: when its first exercise goes,
 * the next one left leads it and keeps its clock.
 */
export function dropUndone(workout: DraftWorkout): DraftWorkout {
  return {
    ...workout,
    restEndsAt: null,
    exercises: exerciseGroups(workout.exercises).flatMap((run) => {
      const kept = run
        .map((exercise) => ({ ...exercise, sets: loneDropsWorking(exercise.sets.filter((set) => set.doneAt)) }))
        .filter((exercise) => exercise.sets.length);
      return kept.map((exercise, index) => {
        const { superset: _joined, timed: _timed, ...rest } = exercise;
        if (index > 0) return { ...rest, superset: true };
        return run[0].timed ? { ...rest, timed: run[0].timed } : rest;
      });
    }),
  };
}

/** What Finish saves: the ticked sets, ending now, with any clock still running stopped. */
export function finished(workout: DraftWorkout, now: Date): DraftWorkout {
  const exercises = workout.exercises.map((exercise) => (exercise.timed ? { ...exercise, timed: stopped(exercise.timed, now) } : exercise));
  return { ...dropUndone({ ...workout, exercises }), endedAt: now.toISOString() };
}

/** The exercise to show open: the first with a set not done, else the last one. */
export function currentExercise(workout: DraftWorkout): string | null {
  const open = workout.exercises.find((exercise) => exercise.sets.some((set) => !set.doneAt));
  return (open ?? workout.exercises[workout.exercises.length - 1])?.key ?? null;
}

/**
 * An exercise's done sets in one line, for its folded row and the summary: "80 kg × 10, 10, 9" when the
 * weight held, else each set ("80 × 10, 82.5 × 8"). Warm-ups are left out. Empty when nothing is done.
 */
export function exerciseSummary(sets: readonly DraftSet[], measure: ExerciseMeasure, exerciseId?: string): string {
  const done = sets.filter(setCounts);
  if (!done.length) return "";
  const kg = done[0].kg;
  if (measure === "weight_reps" && kg != null && done.every((set) => set.kg === kg && set.reps != null)) {
    return `${number(kg)} kg × ${done.map((set) => set.reps).join(", ")}`;
  }
  return done.map((set) => formatSet(set, measure, exerciseId)).join(", ");
}


/** A live workout's clock waits for its first set ticked off (README, *Logging a workout*). */
export const NOT_STARTED = "Starts with your first set";

/** A workout logged afterwards (Log a workout, Edit workout): what it is, and what Save keeps (README, *Logging a workout*). */
export interface PastLines {
  /** Under its name: "Done before · 2 of 3 sets ticked". */
  status: string;
  /** Over Save, always there: what's left out, or what to do. */
  foot: string;
  /** "Save 2 sets to History". */
  save: string;
}
export function pastLines(draft: Pick<DraftWorkout, "exercises">): PastLines {
  const sets = draft.exercises.flatMap((exercise) => exercise.sets);
  const ticked = sets.filter((set) => set.doneAt).length;
  const left = sets.length - ticked;
  const word = (n: number) => (n === 1 ? "set" : "sets");
  return {
    status: sets.length ? `Done before · ${ticked} of ${sets.length} ${word(sets.length)} ticked` : "Done before · tick the sets you did",
    foot: !sets.length ? "Add what you did, or copy a day"
      : !ticked ? "Tick each set you did. Only ticked sets are saved."
      : !left ? "Every set is ticked"
      : `${left} not ticked ${left === 1 ? "is" : "are"} left out`,
    save: ticked ? `Save ${ticked} ${word(ticked)} to History` : "Save to History",
  };
}

/** How long a past workout took, from its times: "65 min", or "" with none. */
export function pastMinutes(startedAt: string | null, endedAt: string | null): string {
  if (!startedAt || !endedAt) return "";
  return `${Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000))} min`;
}

/**
 * "12:40 · 4 of 16 sets": how long it has run and the sets ticked off, for the sheet and the Train card. With an
 * end set on the time card, the time stops there. Not started yet: "Starts with your first set · 16 sets".
 */
export function workoutStatus(workout: DraftWorkout, now: number): string {
  const totals = workoutTotals(workout);
  if (!workout.startedAt) return totals.plannedSets ? `${NOT_STARTED} · ${totals.plannedSets} ${totals.plannedSets === 1 ? "set" : "sets"}` : NOT_STARTED;
  const until = workout.endedAt ? Math.min(now, Date.parse(workout.endedAt)) : now;
  const took = Math.max(0, (until - Date.parse(workout.startedAt)) / 1000 - pausedFor(workout, until));
  return `${clock(took)} · ${totals.ticked} of ${totals.plannedSets} ${totals.plannedSets === 1 ? "set" : "sets"}`;
}

/** Seconds the workout has been paused up to `now`, the pause still on (if any) included. */
export function pausedFor(workout: Pick<DraftWorkout, "pausedAt" | "pausedSeconds">, now: number): number {
  const on = workout.pausedAt ? Math.max(0, (now - Date.parse(workout.pausedAt)) / 1000) : 0;
  return (workout.pausedSeconds ?? 0) + on;
}

/**
 * Resumed at `now`: what changes so the pause is as if it never ran. A rest that was running ends that much later,
 * and a block's clock that was running starts that much later; the pause's length is kept to leave out of the clock.
 */
export function resumeAt(workout: DraftWorkout, now: number): Pick<DraftWorkout, "restEndsAt" | "restStartedAt" | "exercises"> & { took: number; pausedSeconds: number } {
  const since = workout.pausedAt ? Date.parse(workout.pausedAt) : now;
  const took = Math.max(0, now - since);
  const later = (stamp: string) => new Date(Date.parse(stamp) + took).toISOString();
  const resting = !!workout.restEndsAt && Date.parse(workout.restEndsAt) > since;
  const restEndsAt = resting ? later(workout.restEndsAt!) : workout.restEndsAt;
  const restStartedAt = resting && workout.restStartedAt ? later(workout.restStartedAt) : workout.restStartedAt;
  const exercises = workout.exercises.map((exercise) => (exercise.timed?.startedAt && !exercise.timed.endedAt
    ? { ...exercise, timed: { ...exercise.timed, startedAt: later(exercise.timed.startedAt) } }
    : exercise));
  return { took: took / 1000, restEndsAt, restStartedAt, exercises, pausedSeconds: (workout.pausedSeconds ?? 0) + took / 1000 };
}

/** "18:05" on the device's clock. */
export function clockTime(stamp: string | number): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(stamp));
}

/** "2026-11-27" on the device's calendar, for a date field. */
export function localDay(stamp: string | number): string {
  const d = new Date(stamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A day and a time typed on the device ("2026-11-27", "18:05") as an ISO instant; null when either isn't one. */
export function atLocal(day: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const at = new Date(`${day}T${time}:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The live workout's time chip: "18:05 – now", or "18:05 – 19:10" once an end is set. */
export function timesLabel(workout: Pick<DraftWorkout, "startedAt" | "endedAt">): string {
  if (!workout.startedAt) return "Now";
  return `${clockTime(workout.startedAt)} – ${workout.endedAt ? clockTime(workout.endedAt) : "now"}`;
}

/** Longest a workout may run, as the server allows. */
export const MAX_WORKOUT_HOURS = 24;

/**
 * Why a start and end typed on the time card can't be kept, or null when they can: neither in the future, the
 * end after the start, and no longer than a day.
 */
export function timesProblem(startedAt: string, endedAt: string | null, now: number): string | null {
  const start = Date.parse(startedAt);
  if (start > now + 60_000) return "The start can't be later than now.";
  if (!endedAt) return now - start > MAX_WORKOUT_HOURS * 3_600_000 ? "A workout can last a day at most. Set when it ended." : null;
  const end = Date.parse(endedAt);
  if (end > now + 60_000) return "The end can't be later than now.";
  if (end <= start) return "The end has to come after the start.";
  if (end - start > MAX_WORKOUT_HOURS * 3_600_000) return "A workout can last a day at most.";
  return null;
}

/** A saved workout's place in its plan, as the server sends it. */
export interface SavedPlace { planWorkoutId?: string | null; sequencePosition?: number | null; planTurnId?: string | null }

export const savedPlace = (saved: SavedPlace): PlanPlace | null => (saved.planWorkoutId != null && saved.sequencePosition != null
  ? { workoutId: saved.planWorkoutId, position: saved.sequencePosition, ...(saved.planTurnId ? { turnId: saved.planTurnId } : {}) }
  : null);

/** A saved workout back as a draft to edit: each run of one exercise's sets is an exercise; a block that holds more than one exercise is a superset. */
export function fromSaved(saved: {
  id: string; date: string; name: string | null; startedAt: string | null; endedAt: string | null; sets: readonly SavedSet[];
  status?: string; blocks?: readonly TimedBlockBody[];
  kind?: string; notes?: string | null; effort?: number | null; planLink?: string | null; plan?: { id: string } | null; lighter?: string[] | null;
} & SavedPlace): DraftWorkout {
  const exercises: DraftExercise[] = [];
  let last: { block: number; exerciseId: string } | null = null;
  for (const set of saved.sets) {
    if (!last || last.block !== set.block || last.exerciseId !== set.exerciseId) {
      const joined = last?.block === set.block;
      const timed = joined ? undefined : saved.blocks?.find((block) => block.block === set.block);
      exercises.push({
        key: `e${exercises.length + 1}`, exerciseId: set.exerciseId, sets: [],
        ...(joined ? { superset: true } : {}), ...(timed ? { timed: fromBlockBody(timed) } : {}),
      });
      last = { block: set.block, exerciseId: set.exerciseId };
    }
    exercises[exercises.length - 1].sets.push({
      type: set.type, kg: set.kg, reps: set.reps, rir: set.rir, seconds: set.seconds, metres: set.metres, doneAt: set.doneAt,
    });
  }
  return {
    id: saved.id, date: saved.date, startedAt: saved.startedAt, endedAt: saved.endedAt, name: saved.name, exercises, restEndsAt: null, restFor: 0,
    plan: savedPlace(saved), skipped: saved.status === "skipped",
    kind: saved.kind ?? null, notes: saved.notes ?? null, effort: saved.effort ?? null,
    planLink: saved.planLink === "instead" || saved.planLink === "extra" || saved.planLink === "none" ? saved.planLink : null,
    linkPlanId: saved.planLink === "extra" || saved.planLink === "instead" ? saved.plan?.id ?? null : null,
    lighter: saved.lighter ?? null,
  };
}

/** The time strip's day chip: "Today", "Yesterday", or "26 Nov". */
export function startDayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  return day === addDays(today, -1) ? "Yesterday" : dayMonth(day);
}

/** "Mon 23 Nov". */
export function shortDay(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(parse(date));
}

/** A history row's second line: "Bench Press, Squat +2 · 12 sets · 4,560 kg", and a run's "Run · 1 set · 5 km". */
export function historyLine(row: { exercises: readonly string[]; sets: number; volumeKg: number; metres?: number; status?: string }, nameOf: (id: string) => string): string {
  if (row.status === "skipped" && !row.sets) return "Skipped";
  const names = row.exercises.slice(0, 2).map(nameOf).join(", ");
  const more = row.exercises.length > 2 ? ` +${row.exercises.length - 2}` : "";
  const parts = [`${names}${more}` || "No exercises", setsLabel(row.sets)];
  if (row.volumeKg > 0) parts.push(`${Math.round(row.volumeKg).toLocaleString("en-GB")} kg`);
  if (row.metres) parts.push(distanceText(row.metres));
  return parts.join(" · ");
}

/**
 * Swapping an exercise for another in a workout (docs/training.md, phase 5). Sets not ticked off yet move to the new
 * exercise, empty, with their types; ticked ones stay with the old exercise, which keeps its place. A drop set the
 * split leaves with nothing to drop from, on either, is a working set (#452). With nothing ticked the old one goes.
 * With everything ticked the new one gets as many sets again. The plan target carries over.
 */
export function swapExercise(exercise: DraftExercise, exerciseId: string, newKey: string): { keep: DraftExercise | null; next: DraftExercise } {
  const ticked = exercise.sets.filter((set) => set.doneAt);
  const left = exercise.sets.filter((set) => !set.doneAt);
  const types = (left.length ? left : exercise.sets).map((set) => set.type);
  const next: DraftExercise = {
    key: ticked.length ? newKey : exercise.key, exerciseId, sets: loneDropsWorking(types.map((type) => emptySet(type))), target: exercise.target ?? null,
    ...(exercise.part ? { part: exercise.part } : {}),
  };
  return { keep: ticked.length ? { ...exercise, sets: loneDropsWorking(ticked) } : null, next: exercise.superset ? { ...next, superset: true } : next };
}

/**
 * The exercises in runs done together (docs/training.md, phase 6): a run starts at each exercise that isn't joined to
 * the one before it. Straight sets are a run of one.
 */
export function exerciseGroups<T extends Pick<DraftExercise, "superset">>(exercises: readonly T[]): T[][] {
  const runs: T[][] = [];
  exercises.forEach((exercise, at) => {
    if (at > 0 && exercise.superset) runs[runs.length - 1].push(exercise);
    else runs.push([exercise]);
  });
  return runs;
}

/** The run an exercise is in: itself alone, or its whole superset. */
export function groupOf(exercises: readonly DraftExercise[], key: string): DraftExercise[] {
  return exerciseGroups(exercises).find((run) => run.some((exercise) => exercise.key === key)) ?? [];
}

/** Whether an exercise is on a clock: only the first exercise of a block carries it (#414). */
export function onClock(exercises: readonly DraftExercise[], key: string): boolean {
  return !!groupOf(exercises, key)[0]?.timed;
}

/** "Superset" for two, "Circuit" for three or more. */
export function groupName(size: number): string {
  return size > 2 ? "Circuit" : "Superset";
}

/** A set in a run: which exercise, and where in its sets. */
export interface RunSet<T extends Pick<DraftExercise, "sets"> = DraftExercise> {
  exercise: T;
  index: number;
}

/** What is done before a rest: a set of each exercise in the run (with its drop sets), or each one's warm-up. */
export interface Round<T extends Pick<DraftExercise, "sets"> = DraftExercise> {
  /** Warm-ups only: the short rest after it. */
  warmup: boolean;
  sets: RunSet<T>[];
}

/**
 * A run's sets as rounds, in the order they are done (README, *Supersets and circuits*). The warm-ups an exercise
 * starts with come first, a round of them at a time (A's first, B's first, then A's second); then a round of each
 * exercise's next set (A1, B1, then A2, B2), each drop set right after the set it drops from, in the same round, so
 * no rest comes between them. An exercise with more sets than the others does its last ones alone. Warm-ups after
 * working sets stay where they are, in warm-up rounds of their own after the working round they follow, taking turns
 * with the others' there the same way, so they never count as working rounds (#439). Straight sets (a run of one)
 * keep their own order: a round is a set and its drop sets, or a warm-up.
 */
export function setRounds<T extends Pick<DraftExercise, "sets">>(run: readonly T[]): Round<T>[] {
  const parts = run.map((exercise) => {
    // `work`: each working set with its drop sets. `warm[k]`: the warm-ups after k of them.
    const work: number[][] = [];
    const warm: number[][] = [[]];
    exercise.sets.forEach((set, at) => {
      if (set.type === "warmup") warm[work.length].push(at);
      else if (dropsFrom(exercise.sets, at)) work[work.length - 1].push(at);
      else {
        work.push([at]);
        warm.push([]);
      }
    });
    return { exercise, work, warm };
  });
  const rounds: Round<T>[] = [];
  const workRounds = Math.max(0, ...parts.map((part) => part.work.length));
  for (let k = 0; k <= workRounds; k++) {
    const warmRounds = Math.max(0, ...parts.map((part) => part.warm[k]?.length ?? 0));
    for (let n = 0; n < warmRounds; n++) {
      rounds.push({ warmup: true, sets: parts.flatMap(({ exercise, warm }) => (n < (warm[k]?.length ?? 0) ? [{ exercise, index: warm[k][n] }] : [])) });
    }
    if (k < workRounds) rounds.push({ warmup: false, sets: parts.flatMap(({ exercise, work }) => (work[k] ?? []).map((index) => ({ exercise, index }))) });
  }
  return rounds;
}

/**
 * Whether set `index` is a drop set of the set before it, and goes with it: a drop set right after a working set or
 * another drop set. One straight after a warm-up, or first, has nothing to drop from: it opens a round of its own, as a
 * working set would, and a copy of it is a working set (#443).
 */
export function dropsFrom(sets: readonly Pick<DraftSet, "type">[], index: number): boolean {
  return sets[index]?.type === "drop" && canDropFrom(sets, index);
}

/** Whether a drop set at `index` would have a set to drop from: one right before it that isn't a warm-up (#448). */
export function canDropFrom(sets: readonly Pick<DraftSet, "type">[], index: number): boolean {
  return index > 0 && sets[index - 1].type !== "warmup";
}

/** The sets with each drop set that has nothing to drop from made a working set, as a copy of one is (#443, #452). */
export function loneDropsWorking(sets: readonly DraftSet[]): DraftSet[] {
  return sets.map((set, index) => (set.type === "drop" && !canDropFrom(sets, index) ? remade(set, { type: "working" }) : set));
}

/**
 * What one more round adds a set to: every exercise of the run, or when their sets are uneven only the ones the first
 * working round missing a set lacks. A set goes on the end of its exercise, which is that round for each of them, so it
 * finishes that round (`finish`, counted in working rounds) and starts no other (#419).
 */
export function roundToAdd<T extends Pick<DraftExercise, "sets">>(run: readonly T[]): { exercises: T[]; finish: number | null } {
  const lacking = (round: Round<T>) => run.filter((exercise) => !round.sets.some((set) => set.exercise === exercise));
  const work = setRounds(run).filter((round) => !round.warmup);
  const at = work.findIndex((round) => lacking(round).length);
  return at < 0 ? { exercises: [...run], finish: null } : { exercises: lacking(work[at]), finish: at + 1 };
}

/** The round set `index` of `key` is in, within its run. */
export function roundOf(exercises: readonly DraftExercise[], key: string, index: number): Round | null {
  return setRounds(groupOf(exercises, key)).find((round) => round.sets.some((set) => set.exercise.key === key && set.index === index)) ?? null;
}

/**
 * The exercises a round has a set of, when it hasn't one of every exercise in its run (warm-ups only some have, or
 * rounds the others haven't reached); null when it has. A copy of it gives a set to those only (#438).
 */
export function roundPart<T extends Pick<DraftExercise, "sets">>(round: Round<T>, run: readonly T[]): T[] | null {
  const own = run.filter((exercise) => round.sets.some((set) => set.exercise === exercise));
  return own.length < run.length ? own : null;
}

/** A set a copy made: its exercise, and where in that exercise's sets it went. */
export interface SetCopy {
  key: string;
  at: number;
}

/**
 * Copy on a set (its Copy, the Set tool's ghosts): the same numbers again, not ticked off. A drop set of the set before
 * it gets another drop set right after it. Any other set goes again after its round: straight sets, after its own drop
 * sets (they stay with the set they drop from); in a superset or circuit the whole round goes again, a copy of each
 * exercise's set in it after that exercise's sets of the round, so the rounds stay paired (`setRounds`). A drop set
 * with nothing to drop from opens its round, so its copy is a working set (#443). Returns the exercises and the copies,
 * one an exercise; null when there's no such set.
 */
export function copySet(exercises: readonly DraftExercise[], key: string, index: number): { exercises: DraftExercise[]; copies: SetCopy[] } | null {
  const held = exercises.find((exercise) => exercise.key === key);
  const set = held?.sets[index];
  if (!held || !set) return null;
  const fresh = (one: DraftSet): DraftSet => ({ ...one, doneAt: null });
  const put = (sets: readonly DraftSet[], at: number, one: DraftSet) => [...sets.slice(0, at), fresh(one), ...sets.slice(at)];
  if (dropsFrom(held.sets, index)) {
    return { exercises: exercises.map((each) => (each === held ? { ...each, sets: put(each.sets, index + 1, set) } : each)), copies: [{ key, at: index + 1 }] };
  }
  // Each exercise in the round: the set it copies (its first in the round) and the last it has there.
  const span = new Map<string, { first: number; last: number }>();
  for (const { exercise, index: at } of roundOf(exercises, key, index)?.sets ?? [{ exercise: held, index }]) {
    const seen = span.get(exercise.key);
    span.set(exercise.key, seen ? { first: seen.first, last: Math.max(seen.last, at) } : { first: at, last: at });
  }
  return {
    exercises: exercises.map((each) => {
      const own = span.get(each.key);
      if (!own) return each;
      const first = each.sets[own.first];
      return { ...each, sets: put(each.sets, own.last + 1, first.type === "drop" ? { ...first, type: "working" } : first) };
    }),
    copies: [...span].map(([each, own]) => ({ key: each, at: own.last + 1 })),
  };
}

/**
 * Whether set `index` ends a round: every set in its round is ticked off (see `setRounds`). Rest starts then, not
 * between the exercises of a superset, nor between a set and its drop set.
 */
export function roundDone(exercises: readonly DraftExercise[], key: string, index: number): boolean {
  const round = roundOf(exercises, key, index);
  return !round || round.sets.every(({ exercise, index: at }) => exercise.sets[at].doneAt != null);
}

/** Joins an exercise to the run before it, or splits it off again. The first exercise has nothing to join. */
export function toggleSuperset(exercises: readonly DraftExercise[], key: string): DraftExercise[] {
  const at = exercises.findIndex((exercise) => exercise.key === key);
  // Never across the warm-up, the workout and the cool-down, and never with itself (see `apart`).
  if (at < 1 || !samePart(exercises[at - 1], exercises[at])) return [...exercises];
  if (!exercises[at].superset && !canJoin(exercises[at - 1], exercises[at])) return [...exercises];
  // Joined, it follows its new run's clock; a clock it led goes.
  return exercises.map((exercise, index) => (index === at ? { ...exercise, superset: !exercise.superset, timed: null } : exercise));
}

/** Whether `next` can be joined to `before` in a superset: not the same exercise, which saved would come back as one. */
export function canJoin(before: Pick<DraftExercise, "exerciseId"> | undefined, next: Pick<DraftExercise, "exerciseId">): boolean {
  return !!before && before.exerciseId !== next.exerciseId;
}

/**
 * Splits an exercise off a superset where it follows itself (a swap, or one taken out from between them, can leave it
 * so). A superset is saved as one block of sets, and a block reads back as one exercise for each change of exercise,
 * so the two would come back merged into one.
 */
export function apart(exercises: readonly DraftExercise[]): DraftExercise[] {
  return exercises.map((exercise, at) => (exercise.superset && at > 0 && !canJoin(exercises[at - 1], exercise) ? { ...exercise, superset: false } : exercise));
}

/**
 * Takes an exercise out. When it started a superset, the one after it starts the run instead (with its clock), so
 * the rest stay together and don't join the run before. `led` says so, for Undo.
 */
export function withoutExercise(exercises: readonly DraftExercise[], at: number): { exercises: DraftExercise[]; led: boolean } {
  const rest = exercises.filter((_, index) => index !== at);
  const led = !exercises[at]?.superset && !!exercises[at + 1]?.superset;
  if (led) rest[at] = { ...rest[at], superset: false, timed: exercises[at].timed ?? null };
  return { exercises: rest, led };
}

/** Whether two exercises are in the same part: both warm-up, both the workout itself, or both cool-down. */
export function samePart(a: Pick<DraftExercise, "part"> | undefined, b: Pick<DraftExercise, "part"> | undefined): boolean {
  return (a?.part ?? null) === (b?.part ?? null);
}

const PART_TITLES: Record<WorkoutPart | "main", string> = { warmup: "Warm-up", main: "Workout", cooldown: "Cool-down" };

/**
 * The heading over a run of exercises: "Warm-up", "Workout" or "Cool-down" where the part changes, else null.
 * A workout with no warm-up or cool-down has no headings at all.
 */
export function partHeading(runs: readonly (readonly Pick<DraftExercise, "part">[])[], index: number): string | null {
  if (!runs.some((run) => run[0]?.part)) return null;
  const part = runs[index]?.[0]?.part ?? "main";
  const before = index > 0 ? (runs[index - 1][0]?.part ?? "main") : null;
  return part === before ? null : PART_TITLES[part];
}

/** Where an added exercise goes: before the cool-down, so it's part of the workout itself. */
export function addIndex(exercises: readonly Pick<DraftExercise, "part">[]): number {
  const at = exercises.findIndex((exercise) => exercise.part === "cooldown");
  return at < 0 ? exercises.length : at;
}

/**
 * A workout's exercises copied to start again (Repeat): the same order, sets of the same kinds (warm-up, working,
 * drop; a drop set with nothing to drop from as a working set, #452), supersets still joined and blocks still on the
 * clock, not started and with no score. Nothing typed or ticked is copied, so each set's hints and the load suggestion
 * come from the exercise's latest time, not the copied workout's. An exercise `known` turns down is left out, and the
 * next one joined to it starts the run in its place. One with no sets given (only its id is known) gets `setsFor` sets.
 * Plan targets, parts and rests aren't copied.
 */
export function repeatExercises(
  source: readonly RepeatExercise[],
  key: () => string,
  setsFor: (exerciseId: string) => number,
  known: (exerciseId: string) => boolean = () => true,
): DraftExercise[] {
  const out: DraftExercise[] = [];
  let runTimed: RepeatExercise["timed"] = null;
  let runOpen = false;
  for (const item of source) {
    if (!item.superset) {
      runTimed = item.timed ?? null;
      runOpen = false;
    }
    if (!known(item.exerciseId)) continue;
    const sets = item.sets?.length
      ? loneDropsWorking(item.sets.map((set) => emptySet(set.type === "warmup" || set.type === "drop" ? set.type : "working")))
      : Array.from({ length: setsFor(item.exerciseId) }, () => emptySet());
    const exercise: DraftExercise = { key: key(), exerciseId: item.exerciseId, sets };
    if (runOpen) exercise.superset = true;
    else if (runTimed) exercise.timed = { format: runTimed.format, minutes: runTimed.minutes, every: runTimed.every, startedAt: null, endedAt: null, reps: null, seconds: null };
    out.push(exercise);
    runOpen = true;
  }
  return out;
}

/** A new exercise's sets: as many as last time's working sets (1–10), else 3, or 1 for cardio (one run). */
export function startingSets(last: { sets: readonly { type: string }[] } | null | undefined, cardio: boolean): number {
  if (last) return Math.min(Math.max(last.sets.filter((set) => set.type !== "warmup").length, 1), 10);
  return cardio ? 1 : 3;
}
