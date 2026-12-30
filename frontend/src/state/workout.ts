import { computed, markRaw, reactive, toRaw, watch } from "vue";
import { ApiError, deleteWorkout, getExerciseNumbers, getPreviousSets, getWorkout, listWorkouts, putSettings, putWorkout, refused, ServerUnreachable, type DescribedWorkoutExercise, type PreviousSets, type WorkoutSummary } from "../api";
import { describedExercises } from "../lib/describeWorkout";
import { recentExercises } from "../lib/exercises";
import { addDays, todayInZone } from "../lib/dates";
import {
  addIndex,
  dropUndone,
  emptySet,
  swapExercise as swapSets,
  finished,
  fromSaved,
  groupOf,
  measureFields,
  repeatExercises,
  REST,
  restSeconds,
  resumeAt,
  roundDone,
  roundOf,
  savedPlace,
  copySet,
  toggleSuperset as joinNext,
  atLocal,
  withoutExercise,
  setHints,
  startingSets,
  toggleSet,
  toRequest,
  type DraftExercise,
  type DraftSet,
  type DraftWorkout,
  type Round,
  type SetCopy,
  type SetField,
  type SetType,
  type WorkoutPart,
} from "../lib/workout";
import { placeOf, targetOf, weekSets, type PlanExercise, type UpNext } from "../lib/plan";
import { sessionTimes, type PlanLink } from "../lib/workoutLog";
import type { RepeatSource } from "../lib/train";
import { loadStep, loadTargetOf, suggestLoad, suggestMore, type EaseFrom, type LoadSuggestion, type LoadTarget, type MoreSuggestion } from "../lib/progression";
import { newBests, type NewBest } from "../lib/records";
import { beforeFromDays, nextLine, type Before } from "../lib/workoutDone";
import { warmupRamp, workingKg } from "../lib/warmup";
import { carryOn, nextSet } from "../lib/timeline";
import { setUnit, workingAt } from "../lib/timelineMove";
import type { PendingDone } from "../lib/runWeeks";
import { NUMBERS } from "../lib/trainingNumbers";
import { failedTry, isDue, type SendTry } from "../lib/waitingWorkouts";
import { undoKeeping, type EditedSet } from "../lib/undoKeeping";
import type { ToastAction } from "../lib/toastQueue";
import type { PlanPlace } from "../lib/turns";
import { fitSets, MAX_EVERY, MAX_EXTRA_REPS, MAX_MINUTES, MIN_MINUTES, newTimed, nextRoundSet, plannedRounds, stopped, type BlockFormat, type TimedState } from "../lib/timed";
import { connection } from "./connection";
import { exercises } from "./exercises";
import { rememberedRest, rememberRest } from "./exerciseRests";
import { flushDock } from "./setDock";
import { loadPlan, plan, plansAsked } from "./plan";
import { toastError } from "../ui";
import { deviceTimeZone } from "./profile";

/**
 * The workout being logged, kept in localStorage per account so it survives closing the app, and
 * finished workouts the server hasn't taken yet. A finished workout is sent whole under its own id,
 * so sending it again after a lost answer can't save it twice.
 */
export const workout = reactive({
  active: null as DraftWorkout | null,
  /** Finished, waiting to send. */
  pending: [] as DraftWorkout[],
  /** How each waiting one's last try went, by id. Not kept: the next start tries them all once. */
  tries: {} as Record<string, SendTry | undefined>,
  /** "Last time" per exercise id, for the set table. Missing until loaded, or never done. */
  previous: {} as Record<string, PreviousSets | null>,
  /** The workout just finished, for the summary. */
  summary: null as DraftWorkout | null,
  /** Last time per exercise of the workout just finished, kept at the finish for Workout done (lib/workoutDone.ts). Not in it: not known. */
  before: {} as Record<string, PreviousSets | null>,
  saving: false,
  /** A past workout open to edit, or a new one being logged afterwards. The sheet edits it instead of the live one. */
  past: null as null | {
    draft: DraftWorkout;
    isNew: boolean;
    /** Opened on its summary (Workout done), from the history; Edit goes on to edit it. */
    review?: boolean;
    /** For the summary: last time per exercise, from its numbers. Not in it: not known. */
    before?: Record<string, Before | undefined>;
  },
});

/** Train's history: the last year of workouts, newest first. */
export const workoutHistory = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  rows: [] as WorkoutSummary[],
  /** Counts the workouts saved, edited, deleted or imported, for what's read from them elsewhere. */
  changes: 0,
});

let account = "";
let keySeq = 0;

const activeKey = () => `gymbro-workout:${account}`;
const pendingKey = () => `gymbro-workouts-pending:${account}`;

function readJson<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (!account) return;
  try {
    if (value == null || (Array.isArray(value) && !value.length)) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the workout still lives until the app closes.
  }
}

/** Loads this account's workout in progress and its unsent workouts. */
export function useWorkoutAccount(id: string): void {
  account = id;
  workout.active = readJson<DraftWorkout | null>(activeKey(), null);
  workout.tries = {};
  setPending(readJson<DraftWorkout[]>(pendingKey(), []));
  sendAhead.clear();
  seeKeys(workout.active);
  if (workout.active) for (const exercise of workout.active.exercises) void loadPrevious(exercise.exerciseId);
}

/**
 * Writes the live workout, after every edit. So one rule on its rest holds for all of them: with no set left to do
 * there is nothing to rest for, and a rest still running ends (README *Logging a workout*, the rest).
 */
function save(): void {
  const active = workout.active;
  if (active?.restEndsAt && !nextSet(active.exercises)) active.restEndsAt = null;
  writeJson(activeKey(), active);
}

function newId(): string {
  return crypto.randomUUID();
}

/**
 * The times set on Add exercise before a workout exists: only when Describe a workout opens with nothing started (README,
 * *Logging a workout*). They wait here, and the first exercise starts the workout with them. Closing the sheet forgets them.
 */
export const quickTimes = reactive<{ startedAt: string | null; endedAt: string | null; timesSet: boolean }>({ startedAt: null, endedAt: null, timesSet: false });

export function forgetQuickTimes(): void {
  Object.assign(quickTimes, { startedAt: null, endedAt: null, timesSet: false });
}

/**
 * Describe a workout from Train opens with nothing started: the exercises it finds start the workout (`addDescribed`).
 * Clears the last workout's summary so the sheet opens on Describe.
 */
export function readyQuickAdd(): void {
  if (workout.active) return;
  workout.summary = null;
  workout.before = {};
  forgetQuickTimes();
}

/**
 * Quick start: the workout opens empty on its timeline, where + Exercise (or Copy a day) adds the first one (README,
 * *Logging a workout*). Its clock starts with the first set ticked off (`startClockOnFirstSet`). The one going, if
 * there is one, is left as it is.
 */
export function quickStart(now = new Date()): DraftWorkout {
  if (workout.active) return workout.active;
  readyQuickAdd();
  return startWorkout(now);
}

/**
 * Opens a new workout, not started: its clock starts with the first set ticked off, so a workout can be put together
 * ahead and done later. Times set on Add exercise before it began start it with them. Returns the one going if there is one.
 */
export function startWorkout(now = new Date()): DraftWorkout {
  if (workout.active) return workout.active;
  workout.summary = null;
  workout.before = {};
  const startedAt = quickTimes.timesSet && quickTimes.startedAt ? quickTimes.startedAt : null;
  workout.active = {
    id: newId(),
    date: todayInZone(deviceTimeZone(), startedAt ? new Date(startedAt) : now),
    startedAt,
    endedAt: quickTimes.timesSet ? quickTimes.endedAt : null,
    name: null,
    exercises: [],
    restEndsAt: null,
    restFor: 0,
    ...(quickTimes.timesSet ? { timesSet: true } : {}),
  };
  forgetQuickTimes();
  save();
  return workout.active;
}

/**
 * Starts the plan's next workout: its exercises in order, each with this week's sets (half in a lighter
 * week) and its target. Saved with the plan workout and its place, which moves the plan on.
 */
export function startPlanWorkout(next: UpNext, now = new Date()): DraftWorkout {
  if (workout.active) return workout.active;
  const active = startWorkout(now);
  active.name = next.workout.name;
  active.plan = placeOf(next);
  active.exercises = planExercises(next);
  // An EMOM gets a set each round, whatever the plan's (or the lighter week's) count.
  for (const exercise of [...active.exercises]) if (exercise.timed) fitEmom(active, exercise.key);
  save();
  for (const exercise of active.exercises) void loadPrevious(exercise.exerciseId);
  return active;
}

/** A plan day's exercises as the workout starts them: this week's sets (half in a lighter week), targets, circuits joined. */
function planExercises(next: UpNext): DraftExercise[] {
  // A plan circuit starts joined, and on the clock when it's done for time, as an EMOM or as an AMRAP (with its minutes).
  const main: DraftExercise[] = next.workout.exercises.map((exercise, index) => ({
    key: newKey(),
    exerciseId: exercise.exerciseId,
    sets: Array.from({ length: weekSets(exercise, next.lighter, next.week, next.stepWeeks ?? []) }, () => emptySet()),
    target: targetOf(exercise, next),
    superset: index > 0 && !!exercise.superset,
    timed: exercise.format && !exercise.superset
      ? { ...newTimed(exercise.format), ...(exercise.format !== "for_time" && exercise.minutes ? { minutes: exercise.minutes } : {}) }
      : null,
  }));
  // The warm-up's moves and the cool-down's stretches are one set each, whatever the week.
  const mobility = (list: PlanExercise[] | null | undefined, part: WorkoutPart): DraftExercise[] => (list ?? []).map((exercise) => ({
    key: newKey(), exerciseId: exercise.exerciseId, sets: Array.from({ length: exercise.sets }, () => emptySet()), target: targetOf(exercise, next), part,
  }));
  return [...mobility(next.workout.warmUp, "warmup"), ...main, ...mobility(next.workout.coolDown, "cooldown")];
}

export const SKIP_OFFLINE = "You're offline. Skipping a workout needs a connection.";

/** Skips the plan's next workout: saved as skipped today, so the one after is next. Returns its id, or what went wrong. */
export async function skipPlanWorkout(next: UpNext): Promise<{ id: string } | { error: string }> {
  const skipped: DraftWorkout = {
    id: newId(), date: today(), startedAt: null, endedAt: null, name: next.workout.name, exercises: [], restEndsAt: null, restFor: 0,
    plan: placeOf(next), skipped: true,
  };
  try {
    await putWorkout(skipped.id, toRequest(skipped, deviceTimeZone()));
  } catch (error) {
    return { error: error instanceof ApiError ? error.message : SKIP_OFFLINE };
  }
  refresh();
  return { id: skipped.id };
}

export const LOG_OFFLINE_NOTE = "Saved on this phone. It goes to your account when you're back online.";

/**
 * Log it (docs/training.md, Logging and links): a just-the-session plan workout, saved with no sets: its day, its
 * length, how it felt and a note. Offline it waits on the phone like a finished workout, and the plan moves on.
 */
export async function logSession(
  next: UpNext,
  kind: string,
  input: { date: string; minutes: number; effort: number | null; notes: string; distance?: { exerciseId: string; km: number } | null },
  now = new Date(),
): Promise<{ id: string; waiting: boolean } | { error: string }> {
  const times = sessionTimes(input.date, today(), input.minutes, now);
  // An optional distance (a run's or a ride's) is one set of it, the whole time and the km, so the six-week review
  // can compare pace (docs/training.md → The plan library → Weeks).
  const distance: DraftExercise[] = input.distance
    ? [{
      key: newKey(), exerciseId: input.distance.exerciseId,
      sets: [{ type: "working", kg: null, reps: null, rir: null, seconds: input.minutes * 60, metres: Math.round(input.distance.km * 1000), doneAt: times.endedAt }],
    }]
    : [];
  const logged: DraftWorkout = {
    id: newId(), date: input.date, ...times, name: next.workout.name, exercises: distance,
    restEndsAt: null, restFor: 0, plan: placeOf(next), kind, effort: input.effort, notes: input.notes.trim() || null,
  };
  try {
    await putWorkout(logged.id, toRequest(logged, deviceTimeZone()));
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    keepWaiting(logged);
    return { id: logged.id, waiting: true };
  }
  refresh();
  return { id: logged.id, waiting: false };
}

/**
 * A race, logged (docs/training.md → Race day): a Cardio session saved with the race's own id, as long as its time
 * (with none given, `usual`, a middling one for the type) and, for a race with a distance, one set of it (with the time,
 * if given), so pace and This week count it.
 * `link`: the Cardio plan's run it takes the place of on its day ("keep": as saved before). Needs a connection: the race's answer goes with it
 * (state/life.ts `raceResult`). Returns null when saved, else what went wrong.
 */
export async function logRace(
  race: { id: string; day: string; title: string; km: number | null },
  seconds: number | null,
  usual: number,
  link: PlanPlace | null | "keep",
  now = new Date(),
): Promise<string | null> {
  // A new time for a race logged already keeps the run it took the place of.
  let plan = link === "keep" ? null : link;
  if (link === "keep") {
    try {
      const was = await getWorkout(race.id);
      plan = savedPlace(was);
    } catch {
      plan = null;
    }
  }
  const minutes = Math.max(1, Math.round((seconds ?? usual) / 60));
  const times = sessionTimes(race.day, today(), minutes, now);
  const run = race.km != null ? NUMBERS.life.runs[0] : null;
  const logged: DraftWorkout = {
    id: race.id, date: race.day, ...times, name: race.title,
    exercises: run
      ? [{ key: newKey(), exerciseId: run, sets: [{ type: "working", kg: null, reps: null, rir: null, seconds, metres: Math.round(race.km! * 1000), doneAt: times.endedAt }] }]
      : [],
    restEndsAt: null, restFor: 0, plan, kind: "cardio", effort: null, notes: null,
  };
  try {
    await putWorkout(logged.id, toRequest(logged, deviceTimeZone()));
  } catch (error) {
    return error instanceof ApiError ? error.message : "You're offline. Logging a race needs a connection.";
  }
  refresh();
  return null;
}

/** After a race's answer changes (Undo, Didn't race): the history and the plans, without its session. */
export const raceChanged = refresh;

/** Undo for Log it: gone from the phone if it was waiting there, else from the account. */
export async function unlogSession(id: string): Promise<boolean> {
  const waiting = waitingWorkout(id);
  if (!waiting) return unskipPlanWorkout(id);
  return dropWaiting(waiting).then(() => true, () => false);
}

/**
 * Workout done's own changes, saved as they're made: how it felt, the note, and how a free workout counts for a
 * plan. The workout is sent whole again (its id keeps it one); one waiting on the phone is changed there and tried now.
 * Returns null when saved (or waiting), else what the server said.
 */
export async function changeDone(draft: DraftWorkout, change: Partial<Pick<DraftWorkout, "effort" | "notes" | "planLink" | "linkPlanId" | "plan" | "name">>): Promise<string | null> {
  const onAccount = asSaved(draft);
  Object.assign(draft, change);
  if (workout.summary?.id === draft.id) save();
  const waiting = waitingWorkout(draft.id);
  if (waiting) {
    keepWaiting({ ...waiting, ...change });
    void sendWaitingNow(draft.id);
    return null;
  }
  try {
    await putWorkout(draft.id, toRequest(dropUndone(draft), deviceTimeZone()));
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    keepWaiting({ ...dropUndone(draft), onAccount });
    return null;
  }
  refresh();
  return null;
}

/**
 * Count it for a plan: as the plan's next workout (`next`), as an extra for `planId`, or for none; null takes the
 * answer back (as if never asked). Returns the change to undo it with, and what went wrong if anything.
 */
export async function linkDone(
  draft: DraftWorkout,
  link: PlanLink | null,
  planId: string | null,
  next: UpNext | null,
): Promise<{ undo: Parameters<typeof changeDone>[1]; error: string | null }> {
  const undo = { planLink: draft.planLink ?? null, linkPlanId: draft.linkPlanId ?? null, plan: draft.plan ?? null, name: draft.name };
  // Counted as the plan's workout, it takes its place in the sequence, and its name when it has none of its own.
  const counted = draft.planLink === "instead" ? draft.plan : null;
  const change: Parameters<typeof changeDone>[1] =
    link === "instead" && next
      ? { planLink: "instead", linkPlanId: planId, plan: counted ?? placeOf(next), name: draft.name ?? next.workout.name }
      : { planLink: link === "instead" ? null : link, linkPlanId: link === "extra" ? planId : null, plan: null };
  return { undo, error: await changeDone(draft, change) };
}

/** Undo for Skip. */
export async function unskipPlanWorkout(id: string): Promise<boolean> {
  try {
    await deleteSaved(id);
  } catch {
    return false;
  }
  refresh();
  return true;
}

/**
 * "Last time" read again for these, where it's held: an answer about a stuck lift changes the weight a lift starts at.
 * One in the workout going on is read at once; offline, what's held stays.
 */
export async function rereadPrevious(exerciseIds: readonly string[]): Promise<void> {
  const held = exerciseIds.filter((id) => id in workout.previous);
  const going = held.filter((id) => workout.active?.exercises.some((each) => each.exerciseId === id));
  for (const id of held) if (!going.includes(id)) delete workout.previous[id];
  if (!going.length) return;
  try {
    const found = await getPreviousSets(going, workout.active?.id);
    for (const id of going) workout.previous[id] = found[id] ? markRaw(found[id]) : null;
  } catch {
    // Offline: the next workout reads it.
  }
}

async function loadPrevious(exerciseId: string): Promise<void> {
  if (exerciseId in workout.previous) return;
  try {
    const found = await getPreviousSets([exerciseId], workout.active?.id);
    workout.previous[exerciseId] = found[exerciseId] ? markRaw(found[exerciseId]) : null;
  } catch {
    // Offline with nothing kept: the set table shows no "last time".
  }
}

/** Adds an exercise with as many sets as last time (3 when it is new, 1 for cardio: one run), and loads its "last time". */
export async function addExercise(exerciseId: string, now = new Date()): Promise<string> {
  const active = editing() ?? startWorkout(now);
  await loadPrevious(exerciseId);
  const last = workout.previous[exerciseId];
  const sets = Array.from({ length: startingSets(last, exerciseItem(exerciseId)?.category === "cardio") }, () => emptySet());
  const key = newKey();
  active.exercises.splice(addIndex(active.exercises), 0, { key, exerciseId, sets });
  save();
  return key;
}

/**
 * Starts a workout again (Train's Repeat, and Repeat on a past workout): its name and exercises in order, their sets
 * of the same kinds, empty, supersets and blocks kept (lib/workout.ts `repeatExercises`), so the set table's "last
 * time" and the load suggestions guide it; warm-ups are the ramp up to today's weight. A history row gives only ids, so the saved workout is read for the rest
 * (kept for offline); unread, each exercise gets as many sets as last time. Not tied to a plan. With a workout
 * already going, that one is returned and nothing starts.
 */
export async function repeatWorkout(source: RepeatSource, now = new Date()): Promise<DraftWorkout> {
  if (workout.active) return workout.active;
  const from = await readRepeat(source);
  if (workout.active) return workout.active;
  const active = startWorkout(now);
  active.name = from.name;
  active.exercises = repeated(from.exercises);
  save();
  return active;
}

/** A workout to copy, whole: the saved one read when only its ids are known, and each exercise's last time loaded. */
async function readRepeat(source: RepeatSource): Promise<RepeatSource> {
  let from = source;
  if (from.workoutId && from.exercises.every((exercise) => !exercise.sets)) {
    try {
      const saved = fromSaved(await getWorkout(from.workoutId));
      if (saved.exercises.length) from = { name: saved.name, exercises: saved.exercises, workoutId: saved.id };
    } catch {
      // Offline with nothing kept: the ids will do.
    }
  }
  const ids = [...new Set(from.exercises.map((exercise) => exercise.exerciseId))].filter((id) => !(id in workout.previous));
  if (ids.length) {
    try {
      const found = await getPreviousSets(ids);
      for (const id of ids) workout.previous[id] = found[id] ? markRaw(found[id]) : null;
    } catch {
      // Offline with nothing kept: each exercise starts with the usual sets.
    }
  }
  return from;
}

/** Exercises copied as Repeat copies them (`repeatExercises`), warm-ups ramped to today's weight; `leave` left out. */
function repeated(source: RepeatSource["exercises"], leave: ReadonlySet<string> = new Set()): DraftExercise[] {
  const out = repeatExercises(
    source,
    newKey,
    (id) => startingSets(workout.previous[id], exerciseItem(id)?.category === "cardio"),
    (id) => !leave.has(id) && (exercises.state !== "ready" || !!exerciseItem(id)),
  );
  for (const exercise of out) rampWarmups(exercise);
  return out;
}

/** What a copy changed, to put back with Undo. */
export interface Copied {
  added: number;
  skipped: number;
  undo: () => void;
}

/**
 * Copy a day (README, *Logging a workout*): a workout done before, copied into the live workout as Repeat copies it
 * (the sets empty, so the hints and load suggestions come from each exercise's latest time; warm-ups ramped). It goes
 * in after what's there, an exercise already in the workout left out; an unnamed workout takes the day's name. Null
 * when there's no live workout (or another started while the day was read).
 */
export async function copyDay(source: RepeatSource): Promise<Copied | null> {
  const active = editing();
  if (!active) return null;
  const from = await readRepeat(source);
  if (editing() !== active) return null;
  const have = new Set(active.exercises.map((exercise) => exercise.exerciseId));
  const added = repeated(from.exercises, have);
  const skipped = new Set(from.exercises.map((exercise) => exercise.exerciseId).filter((id) => have.has(id))).size;
  return putIn(active, added, skipped, from.name, null);
}

/**
 * A plan day copied in: its exercises as the plan starts them, this week's sets and targets (`next`: Up next with the
 * day picked). Into an empty workout off the plan it becomes that plan workout, so the plan moves on when it's saved;
 * into one with exercises the main ones go in after them, any already there left out.
 */
export function copyPlanDay(next: UpNext): Copied | null {
  const active = editing();
  if (!active) return null;
  const have = new Set(active.exercises.map((exercise) => exercise.exerciseId));
  // Into exercises already there, the day's own warm-up moves and stretches stay out: they'd land mid-workout.
  const all = planExercises(next).filter((exercise) => !active.exercises.length || !exercise.part);
  const added = all.filter((exercise) => !have.has(exercise.exerciseId));
  if (added[0]?.superset) added[0] = { ...added[0], superset: false };
  const skipped = new Set(all.filter((exercise) => have.has(exercise.exerciseId)).map((exercise) => exercise.exerciseId)).size;
  // Only a live workout becomes the plan's: a past one is saved as it is, off the plan.
  const plan = active === workout.active && !active.exercises.length && !active.plan ? placeOf(next) : null;
  const copied = putIn(active, added, skipped, next.workout.name, plan);
  for (const exercise of added) {
    if (exercise.timed) fitEmom(active, exercise.key);
    void loadPrevious(exercise.exerciseId);
  }
  if (added.length) save();
  return copied;
}

function putIn(active: DraftWorkout, added: DraftExercise[], skipped: number, name: string | null, plan: DraftWorkout["plan"] | null): Copied {
  const before = { exercises: [...active.exercises], name: active.name, plan: active.plan };
  if (added.length) {
    active.exercises.splice(addIndex(active.exercises), 0, ...added);
    if (!active.name && name) active.name = name;
    if (plan) active.plan = plan;
    save();
  }
  return {
    added: added.length,
    skipped,
    undo: () => {
      if (editing() !== active) return;
      active.exercises = before.exercises;
      active.name = before.name;
      active.plan = before.plan;
      save();
    },
  };
}

/**
 * A repeated lift's warm-ups: the ramp up to today's working weight (typed, suggested or last time's), as "+ Warm-up"
 * fills in, so they follow the new weight rather than the copied workout's. Kept empty when there's no ramp.
 */
function rampWarmups(exercise: DraftExercise): void {
  if (!exercise.sets.some((set) => set.type === "warmup")) return;
  const item = exerciseItem(exercise.exerciseId);
  if ((item?.measure ?? "weight_reps") !== "weight_reps") return;
  const workKg = workingKg(exercise.sets, exerciseSuggestion(exercise)?.kg, workout.previous[exercise.exerciseId]?.sets ?? []);
  const ramp = workKg == null ? [] : warmupRamp(workKg, item?.equipment, item?.mechanic);
  if (!ramp.length) return;
  exercise.sets = [...ramp.map((step) => ({ ...emptySet("warmup"), kg: step.kg, reps: step.reps })), ...exercise.sets.filter((set) => set.type !== "warmup")];
}

/**
 * Adds the exercises "Describe a workout" found, their sets ticked off (lib/describeWorkout.ts), and loads each
 * one's "last time". Starts a workout when none is running. Returns what was added.
 */
export async function addDescribed(found: DescribedWorkoutExercise[], now = new Date()): Promise<DraftExercise[]> {
  const active = editing() ?? startWorkout(now);
  const added = describedExercises(found, newKey, now.toISOString());
  active.exercises.push(...added);
  // They come ticked off, so the live workout's clock starts with them.
  if (active === workout.active && added.some((exercise) => exercise.sets.some((set) => set.doneAt))) startClockOnFirstSet(active, now);
  save();
  await Promise.all(added.map((exercise) => loadPrevious(exercise.exerciseId)));
  return added;
}

/**
 * Swaps an exercise for another: sets not ticked off move to the new one, ticked ones stay (lib/workout.ts
 * `swapExercise`). Returns the new exercise's key, or null when it isn't there.
 */
export async function swapExercise(key: string, exerciseId: string): Promise<string | null> {
  const active = editing();
  const at = active?.exercises.findIndex((exercise) => exercise.key === key) ?? -1;
  if (!active || at < 0) return null;
  const { keep, next } = swapSets(active.exercises[at], exerciseId, newKey());
  active.exercises.splice(at, 1, ...(keep ? [keep, next] : [next]));
  save();
  await loadPrevious(exerciseId);
  return next.key;
}

/** A key no exercise in any workout here has had: the count is past every key a workout came in with (`seeKeys`). */
function newKey(): string {
  return `e${++keySeq}`;
}

/**
 * Moves the count past the keys of a workout coming in (the live one from the phone, a past one, keyed e1, e2, … by
 * `fromSaved`), so a key made later matches none of them, not even one taken out and waiting on Undo.
 */
function seeKeys(draft: DraftWorkout | null): void {
  keySeq = Math.max(keySeq, ...(draft?.exercises ?? []).map((exercise) => Number(exercise.key.slice(1)) || 0));
}

/** The workout the sheet is editing: a past one when open, else the live one. */
function editing(): DraftWorkout | null {
  return workout.past?.draft ?? workout.active;
}

/** A set's grey numbers: last time's, and in a live workout today's suggestion. What a tick takes, and what the dock shows. */
export function hintsFor(exercise: DraftExercise, index: number): ReturnType<typeof setHints> {
  const live = !workout.past && editing() === workout.active;
  return setHints(exercise, index, workout.previous[exercise.exerciseId]?.sets ?? [], live ? exerciseHint(exercise) : null);
}

function find(key: string): DraftExercise | undefined {
  return editing()?.exercises.find((exercise) => exercise.key === key);
}

export function addSet(key: string, type: SetType = "working"): void {
  flushDock();
  const exercise = find(key);
  if (!exercise) return;
  if (type === "warmup") {
    const at = exercise.sets.findIndex((set) => set.type !== "warmup");
    exercise.sets.splice(at < 0 ? exercise.sets.length : at, 0, emptySet("warmup"));
  } else {
    exercise.sets.push(emptySet(type));
  }
  save();
}

/**
 * "+ Warm-up": with no warm-ups yet and a weight to work up to (typed, suggested or last time's), fills in the
 * ramp before the first working set (lib/warmup.ts) and returns it; otherwise adds one empty warm-up and returns null.
 */
export function addWarmups(key: string): { count: number; workKg: number } | null {
  flushDock();
  const exercise = find(key);
  if (!exercise) return null;
  const item = exerciseItem(exercise.exerciseId);
  const hasWarmup = exercise.sets.some((set) => set.type === "warmup");
  const workKg = hasWarmup || (item?.measure ?? "weight_reps") !== "weight_reps"
    ? null
    : workingKg(exercise.sets, exerciseSuggestion(exercise)?.kg, workout.previous[exercise.exerciseId]?.sets ?? []);
  const ramp = workKg == null ? [] : warmupRamp(workKg, item?.equipment, item?.mechanic);
  if (!ramp.length) {
    addSet(key, "warmup");
    return null;
  }
  const at = exercise.sets.findIndex((set) => set.type !== "warmup");
  exercise.sets.splice(at < 0 ? exercise.sets.length : at, 0, ...ramp.map((step) => ({ ...emptySet("warmup"), kg: step.kg, reps: step.reps })));
  save();
  return { count: ramp.length, workKg: workKg! };
}

/**
 * Deletes set `index`, a working set with its drop sets (`setUnit`): a drop set is never left with nothing to drop
 * from (#413). Returns how many went.
 */
export function removeSet(key: string, index: number): number {
  flushDock();
  const exercise = find(key);
  if (!exercise?.sets[index]) return 0;
  const { start, end } = setUnit(exercise.sets, index);
  exercise.sets.splice(start, end - start);
  save();
  return end - start;
}
/**
 * From a set's menu on the timeline: make it a warm-up, a drop set or a working set again (after the warm-ups,
 * `workingAt`). Returns where the set is after it.
 */
export function setSetType(key: string, index: number, type: SetType): number {
  flushDock();
  const exercise = find(key);
  const set = exercise?.sets[index];
  if (!exercise || !set || set.type === type) return index;
  const at = type === "working" ? workingAt(exercise.sets, index) : index;
  set.type = type;
  // Numbers a set not done yet carried from a working set don't fit a drop set: without them it shows the drop's hints.
  if (type === "drop" && !set.doneAt) {
    set.kg = null;
    set.reps = null;
  }
  if (at !== index) exercise.sets.splice(at, 0, ...exercise.sets.splice(index, 1));
  save();
  return at;
}
/** A set dragged in from the tools (lib/workoutTools.ts): `set` goes in at `index`, not ticked off. Returns where it went. */
export function insertSet(key: string, index: number, set: DraftSet): number | null {
  flushDock();
  const exercise = find(key);
  if (!exercise) return null;
  const at = Math.max(0, Math.min(index, exercise.sets.length));
  exercise.sets.splice(at, 0, { ...set, doneAt: null });
  save();
  return at;
}
/**
 * Copy on a set: the same numbers again, not ticked off, after its round; in a superset the whole round goes again
 * (lib/workout.ts `copySet`). Returns where each copy is, none when there's no such set.
 */
export function duplicateSet(key: string, index: number): SetCopy[] {
  flushDock();
  const active = editing();
  const copied = active ? copySet(active.exercises, key, index) : null;
  if (!active || !copied) return [];
  active.exercises = copied.exercises;
  save();
  return copied.copies;
}

/** Takes an exercise out. False when it isn't there. */
export function removeExercise(key: string): boolean {
  const active = editing();
  const at = active?.exercises.findIndex((exercise) => exercise.key === key) ?? -1;
  if (!active || at < 0) return false;
  active.exercises = withoutExercise(active.exercises, at).exercises;
  save();
  return true;
}

/** The run that `key` leads, with its index in the workout; null when it doesn't lead one. */
function runAt(active: DraftWorkout, key: string): { at: number; run: DraftExercise[] } | null {
  const at = active.exercises.findIndex((exercise) => exercise.key === key);
  if (at < 0 || active.exercises[at].superset) return null;
  return { at, run: groupOf(active.exercises, key) };
}

function changeTimed(key: string, change: (timed: TimedState) => TimedState | null): void {
  const active = editing();
  const found = active ? runAt(active, key) : null;
  const timed = found?.run[0].timed;
  if (!active || !found || !timed) return;
  active.exercises[found.at] = { ...found.run[0], timed: change(timed) };
  fitEmom(active, key);
  save();
}

/** An EMOM has one round each interval, so each exercise in it gets that many working sets. */
function fitEmom(active: DraftWorkout, key: string): void {
  const run = groupOf(active.exercises, key);
  const timed = run[0]?.timed;
  if (timed?.format !== "emom") return;
  const rounds = plannedRounds(timed, run) ?? 1;
  for (const exercise of run) {
    const at = active.exercises.indexOf(exercise);
    active.exercises[at] = fitSets(exercise, rounds);
  }
}

/** Does the run `key` leads on the clock in `format`, or as plain rounds (null). */
export function setBlockFormat(key: string, format: BlockFormat | null): void {
  const active = editing();
  const found = active ? runAt(active, key) : null;
  if (!active || !found) return;
  const head = found.run[0];
  if ((head.timed?.format ?? null) === format) return;
  active.exercises[found.at] = { ...head, timed: format ? newTimed(format, head.timed) : null };
  fitEmom(active, key);
  save();
}

export function stepBlockMinutes(key: string, delta: number): void {
  changeTimed(key, (timed) => ({ ...timed, minutes: Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, timed.minutes + delta)) }));
}

export function stepBlockEvery(key: string, delta: number): void {
  changeTimed(key, (timed) => {
    const every = Math.min(MAX_EVERY, Math.max(1, timed.every + delta));
    return { ...timed, every, minutes: Math.max(every, timed.minutes) };
  });
}

export function stepExtraReps(key: string, delta: number): void {
  changeTimed(key, (timed) => {
    const reps = Math.min(MAX_EXTRA_REPS, Math.max(0, (timed.reps ?? 0) + delta));
    return { ...timed, reps: reps || null };
  });
}

/** Starts the run's clock. A rest still running ends: the clock is the rest now. */
export function startClock(key: string, now = new Date()): void {
  const active = workout.active;
  if (!active || active.pausedAt) return;
  active.restEndsAt = null;
  const found = runAt(active, key);
  const timed = found?.run[0].timed;
  if (!found || !timed || timed.startedAt) return;
  active.exercises[found.at] = { ...found.run[0], timed: { ...timed, startedAt: now.toISOString(), endedAt: null, seconds: null } };
  startClockOnFirstSet(active, now);
  save();
}

/** Start on the sheet: the live workout's clock starts now, before a set is ticked off (warm-ups to add, say). */
export function startNow(now = new Date()): void {
  const active = workout.active;
  if (!active || active.startedAt) return;
  startClockOnFirstSet(active, now);
  save();
}

/**
 * The live workout's clock starts with Start, or its first set ticked off (or a block's clock started), unless a start was set
 * by hand: until then it says "Not started", so it can be put together ahead and done later. Its day is the day it starts.
 */
function startClockOnFirstSet(active: DraftWorkout, now: Date): void {
  if (active.startedAt) return;
  active.startedAt = now.toISOString();
  active.date = todayInZone(deviceTimeZone(), now);
}

export function stopClock(key: string, now = new Date()): void {
  const active = workout.active;
  const found = active ? runAt(active, key) : null;
  const timed = found?.run[0].timed;
  if (!active || !found || !timed) return;
  active.exercises[found.at] = { ...found.run[0], timed: stopped(timed, now) };
  save();
}

/**
 * Pause (README *Logging a workout* → *Pause*): the live workout's clock and a running rest hold, and nothing can be
 * ticked off; everything can still be changed. Resumed, the rest goes on from where it was and the pause is left out
 * of the clock. Only on a workout that has started.
 */
export function pauseWorkout(now = new Date()): void {
  const active = workout.active;
  if (!active?.startedAt || active.endedAt || active.pausedAt) return;
  active.pausedAt = now.toISOString();
  save();
}

/** Resumes a paused workout. Returns how long the pause was, in seconds (0 when it wasn't paused). */
export function resumeWorkout(now = new Date()): number {
  const active = workout.active;
  if (!active?.pausedAt) return 0;
  const next = resumeAt(active, now.getTime());
  active.restEndsAt = next.restEndsAt;
  active.exercises = next.exercises;
  active.pausedSeconds = next.pausedSeconds;
  active.pausedAt = null;
  save();
  return next.took;
}

/** Round done: ticks the next set of each exercise in the run. An AMRAP adds a set like the last when it runs out. */
export function tickRound(key: string, now = new Date()): void {
  const active = workout.active;
  const found = active ? runAt(active, key) : null;
  const format = found?.run[0].timed?.format;
  if (!active || !found || !format || active.pausedAt) return;
  for (const exercise of found.run) {
    const next = nextRoundSet(exercise, format);
    if (!next) continue;
    if (next.exercise !== exercise) active.exercises[active.exercises.indexOf(exercise)] = next.exercise;
    toggleDone(next.exercise.key, next.index, now);
  }
}

/**
 * The exercises before a change: a copy of them, and in the same order the sets themselves. Putting it back changes
 * those sets, not copies, so the dock still knows what it picked on each (`PickLog`, #531).
 */
export interface BeforeChange {
  exercises: DraftExercise[];
  sets: DraftSet[][];
}

/** The exercises as they are, for the Undo of a change about to be made. A number still on the dock is saved first, as it isn't part of the change. */
export function beforeChange(): BeforeChange {
  flushDock();
  const exercises = editing()?.exercises ?? [];
  return { exercises: JSON.parse(JSON.stringify(exercises)) as DraftExercise[], sets: exercises.map((each) => [...each.sets]) };
}

/** The exercises as a move on the timeline leaves them (lib/timelineMove.ts). Returns what they were. */
export function setExercises(exercises: DraftExercise[]): BeforeChange {
  const before = beforeChange();
  const active = editing();
  if (!active) return before;
  active.exercises = exercises;
  save();
  return before;
}

/** Back to `before` a change, for "Put it back" and Undo, which gives the numbers in `exercises` where some were changed since. */
export function putBack(before: BeforeChange, exercises: readonly DraftExercise[] = before.exercises): void {
  setExercises(exercises.map((each, n) => ({ ...each, sets: each.sets.map((set, at) => Object.assign(before.sets[n][at], set)) })));
}

/**
 * How many Undos `undoTo` has made. Only the newest can run: an older one can't tell where a newer change put its sets.
 * Its toast loses the button when the newer one's comes (`onlyNewest`, lib/toastQueue.ts).
 */
let undosMade = 0;

/**
 * Undo for a change just made to the exercises (a ghost, a tool's drop, a move): back to `before`, keeping what was
 * done between the change and the Undo, a tick or a number picked (lib/undoKeeping.ts). When that isn't safe, or a
 * newer change has its own Undo, it says so and changes nothing. Made right after the change, which it keeps a copy of.
 */
export function undoTo(before: BeforeChange, edited: readonly EditedSet[] = []): ToastAction {
  const made = editing();
  const mine = ++undosMade;
  const after = JSON.parse(JSON.stringify(made?.exercises ?? [])) as DraftExercise[];
  const kept = (made?.exercises ?? []).map((each) => {
    const were = before.sets[before.exercises.findIndex((was) => was.key === each.key)] ?? [];
    return each.sets.map((set) => were.indexOf(set));
  });
  return {
    label: "Undo",
    onlyNewest: true,
    run: () => {
      flushDock();
      const active = editing();
      const back = mine === undosMade && active && active.id === made?.id ? undoKeeping(before.exercises, after, active.exercises, edited, kept) : null;
      if (back) putBack(before, back);
      else toastError("Not undone: the workout has changed since.");
    },
  };
}

/**
 * An exercise just added, put where the Exercise tool was dropped: before `before` (at the end when null), in `part`,
 * on its own.
 */
export function placeExercise(key: string, before: string | null, part: WorkoutPart | null): void {
  const active = editing();
  const exercise = active?.exercises.find((each) => each.key === key);
  if (!active || !exercise) return;
  const rest = active.exercises.filter((each) => each !== exercise);
  const at = before ? rest.findIndex((each) => each.key === before) : -1;
  exercise.part = part ?? null;
  exercise.superset = false;
  rest.splice(at < 0 ? rest.length : at, 0, exercise);
  active.exercises = rest;
  save();
}

/** Joins an exercise to the one before it as a superset, or splits it off. */
export function toggleSuperset(key: string): void {
  const active = editing();
  if (!active) return;
  active.exercises = joinNext(active.exercises, key);
  save();
}

export function setValue(key: string, index: number, field: SetField, value: number | null): void {
  const set = find(key)?.sets[index];
  if (!set) return;
  set[field] = value;
  save();
}

/** What picks changed, set by set and field by field: the number it `had` before them, and the one they `put`. */
export type PickLog = Map<DraftSet, Partial<Record<SetField, { had: number | null; put: number }>>>;

/**
 * A number picked on the timeline: the set takes it, and so do the later sets of its kind not done yet that still show
 * the number it had (lib/timeline `carryOn`). `shown` is what the set showed: its own number, else its hint.
 */
export function pickValue(key: string, index: number, field: SetField, value: number, shown: number | null, log?: PickLog): void {
  const exercise = find(key);
  const set = exercise?.sets[index];
  if (!exercise || !set) return;
  const onward = set.doneAt ? [] : carryOn(exercise.sets, index, field, set[field] ?? shown);
  for (const at of [index, ...onward]) {
    const each = exercise.sets[at];
    if (log) {
      const earlier = log.get(toRaw(each));
      const last = earlier?.[field];
      const had = last && last.put === each[field] ? last.had : each[field];
      log.set(toRaw(each), { ...earlier, [field]: { had, put: value } });
    }
    each[field] = value;
  }
  save();
}

/**
 * Takes the picks in `log` back: the field goes back to what it was, here and on the later sets they were carried on to.
 * One of those that is done by now, or was changed since, keeps its number. One nobody had picked is a hint again, or none.
 */
export function unpickValue(key: string, index: number, field: SetField, log: PickLog): void {
  const sets = find(key)?.sets;
  const set = sets?.[index];
  if (!sets || !set) return;
  for (const each of sets) {
    const picks = log.get(toRaw(each));
    const pick = picks?.[field];
    if (!picks || !pick || (each !== set && (each.doneAt || each[field] !== pick.put))) continue;
    each[field] = pick.had;
    delete picks[field];
  }
  save();
}

export function exerciseItem(exerciseId: string) {
  return exercises.items.find((item) => item.id === exerciseId) ?? null;
}

/** The plan's range for an exercise, for a free workout that has it (lib/progression.ts `loadTargetOf`). */
function plannedRange(exerciseId: string): PlanExercise | null {
  for (const each of plan.plans.flatMap((item) => item.workouts)) {
    const found = each.exercises.find((exercise) => exercise.exerciseId === exerciseId && exercise.repMin != null);
    if (found) return found;
  }
  return null;
}

/** What an exercise in the live workout progresses against; null for one it doesn't apply to. */
export function exerciseLoadTarget(exercise: DraftExercise): LoadTarget | null {
  const item = exerciseItem(exercise.exerciseId);
  if (!item) return null;
  return loadTargetOf(exercise.target, item.measure, item.mechanic, workout.previous[exercise.exerciseId]?.sets, exercise.target ? null : plannedRange(exercise.exerciseId));
}

/**
 * What a lift eases back in from after a break (docs/training.md → Long breaks), or null. Off after "Use my usual
 * weights", unless `evenOff`. The first session back is one with no session of the lift since the break.
 */
function easeFrom(last: PreviousSets | null | undefined, evenOff = false): EaseFrom | null {
  const back = last?.back;
  if (!last || !back || (back.off && !evenOff)) return null;
  return { usual: back.sets, share: back.share, days: back.days, first: last.date < back.back };
}

/**
 * The suggested weight for an exercise in the live workout, from its last two times (lib/progression.ts), eased after
 * a break. `evenOff` asks what it would be eased to after "Use my usual weights".
 */
export function exerciseSuggestion(exercise: DraftExercise, evenOff = false): LoadSuggestion | null {
  const last = workout.previous[exercise.exerciseId];
  const target = exerciseLoadTarget(exercise);
  if (!last || !target) return null;
  return suggestLoad(last.sets, last.earlier?.sets ?? null, target, exerciseItem(exercise.exerciseId)?.equipment, easeFrom(last, evenOff), NUMBERS, last.start);
}

/**
 * "Use my usual weights" (true) after a break, or "Ease in again" (false): every lift eased by the break at once, as
 * the reason is usually training that wasn't logged. Saved on the account in the background; offline, it holds here
 * until the lifts' "last time" is read again.
 */
export function setEaseOff(off: boolean): void {
  for (const [id, last] of Object.entries(workout.previous)) {
    if (last?.back && last.back.off !== off) workout.previous[id] = markRaw({ ...last, back: { ...last.back, off } });
  }
  void putSettings({ easeOff: off }).catch(() => undefined);
}

/**
 * Next time's reps or seconds for a body-weight move or a strength hold (a plank) in the live workout, from last time
 * (lib/progression.ts `suggestMore`). Not for kit with a load to step, warm-up and cool-down moves, or cardio.
 */
export function exerciseMore(exercise: DraftExercise): MoreSuggestion | null {
  const last = workout.previous[exercise.exerciseId];
  const item = exerciseItem(exercise.exerciseId);
  if (!last || !item || item.category !== "strength" || exercise.part) return null;
  if (item.measure === "weight_reps" && loadStep(item.equipment) != null) return null;
  return suggestMore(last.sets, exercise.target, item.measure, item.mechanic, exercise.target ? null : plannedRange(exercise.exerciseId));
}

/** What a set's hints take from the suggestion: the load one, else the body-weight or hold one. */
export function exerciseHint(exercise: DraftExercise): LoadSuggestion | MoreSuggestion | null {
  return exerciseSuggestion(exercise) ?? exerciseMore(exercise);
}

/** A new personal record set in the live workout so far on this exercise (every card of it), or null. */
export function exerciseNewBest(exercise: DraftExercise): NewBest | null {
  const same = workout.active?.exercises.filter((item) => item.exerciseId === exercise.exerciseId) ?? [exercise];
  return newBests(same, (id) => workout.previous[id]?.best)[0] ?? null;
}

/** Ticks a set off (or back on). In the live workout a ticked working set starts the rest timer. */
export function toggleDone(key: string, index: number, now = new Date()): void {
  // A number still settling on the set dock goes to its set first, so the tick takes it.
  flushDock();
  const active = editing();
  const exercise = find(key);
  const set = exercise?.sets[index];
  const item = exercise ? exerciseItem(exercise.exerciseId) : null;
  if (!active || !exercise || !set) return;
  const fields = measureFields(item?.measure ?? "weight_reps");
  const live = active === workout.active;
  // Paused, nothing is ticked off (taking one back is still an edit).
  if (live && active.pausedAt && !set.doneAt) return;
  const hints = hintsFor(exercise, index);
  const next = toggleSet(set, hints, fields, now);
  Object.assign(set, next);
  if (!live) return;
  if (next.doneAt) startClockOnFirstSet(active, now);
  // In a superset the rest comes after the round, the longest any of its exercises asks for; between them there is none.
  // A block on the clock has no rest timer: the clock is the rest. For time stops once every round is ticked.
  const group = groupOf(active.exercises, key);
  const timed = group[0]?.timed;
  if (timed?.format === "for_time" && timed.startedAt && !timed.endedAt && group.every((each) => each.sets.every((one) => one.doneAt))) {
    active.exercises[active.exercises.indexOf(group[0])] = { ...group[0], timed: stopped(timed, now) };
  }
  const endsRound = roundDone(active.exercises, key, index);
  // After the last set to do there is nothing to rest for, so no rest starts (and save() ends one still running).
  const left = !!nextSet(active.exercises);
  const rest = next.doneAt && endsRound && !timed && left ? roundRest(group, roundOf(active.exercises, key, index)) : 0;
  if (rest) {
    active.restFor = rest;
    active.restEndsAt = new Date(now.getTime() + rest * 1000).toISOString();
  } else if (!next.doneAt || !endsRound || group.length > 1 || timed || restOver(active, now)) {
    // Unticked, mid-round (a superset's, or a set before its drop set) or on the clock: no rest. One that
    // already ran out is done with once the next set is.
    active.restEndsAt = null;
  }
  save();
}

/**
 * The rest after a round (one set, or a set of each exercise in a superset): the longest any of them asks for, or
 * `REST.warmup` when every set in it is a warm-up. Never after cardio, stretches or holds, warm-up or not.
 */
export function roundRest(group: readonly DraftExercise[], round: Round | null): number {
  const longest = Math.max(0, ...group.map(exerciseRest));
  return longest > 0 && round?.warmup ? REST.warmup : longest;
}

/** The rest after a warm-up set on its own: the short one (see `roundRest`). */
export function afterWarmup(exercise: DraftExercise, index: number): boolean {
  return exercise.sets[index]?.type === "warmup" && exerciseRest(exercise) > 0;
}

/** The rest an exercise goes back to without one of the person's own: the plan's, else the group's (lib/workout `restSeconds`). */
export function usualRest(exercise: DraftExercise): number {
  const item = exerciseItem(exercise.exerciseId);
  return exercise.target?.restSeconds ?? (item ? restSeconds(item) : 0);
}

/**
 * The rest after an exercise's working sets: the one set for it in this workout, else the one the person set for
 * the exercise (state/exerciseRests), else the plan's, else ours.
 */
export function exerciseRest(exercise: DraftExercise): number {
  return exercise.rest ?? rememberedRest(exercise.exerciseId) ?? usualRest(exercise);
}

/** The rest after each of an exercise's sets, or after each round of the superset it's in: one number for the run. */
export function runRest(exercises: readonly DraftExercise[], exercise: DraftExercise): number {
  const run = groupOf(exercises, exercise.key);
  return run.length ? roundRest(run, null) : exerciseRest(exercise);
}

/** The usual rest of the run `key` is in (`usualRest`, the longest in a superset), and its exercise that sets it. */
export function runUsual(exercises: readonly DraftExercise[], key: string): { rest: number; exercise: DraftExercise } | null {
  const run = groupOf(exercises, key);
  if (!run.length) return null;
  const exercise = run.reduce((best, each) => (usualRest(each) > usualRest(best) ? each : best));
  return { rest: usualRest(exercise), exercise };
}

/**
 * Sets the rest after an exercise's sets, or after each round of its superset (`runRest`), for the rest of this
 * workout and from now on. In a superset only as much changes as it takes: the exercise with the longest rest takes
 * the new one and any longer than it come down to it, so the others keep their own for when they're done alone. Set
 * back to the usual one (`runUsual`), every exercise in the run forgets the person's own. A rest already running
 * keeps its length.
 */
export function setExerciseRest(key: string, seconds: number): void {
  const active = editing();
  const run = active ? groupOf(active.exercises, key) : [];
  if (!run.length) return;
  const rest = Math.max(0, Math.round(seconds));
  const usual = Math.max(...run.map(usualRest));
  const longest = run.reduce((best, each) => (exerciseRest(each) > exerciseRest(best) ? each : best));
  for (const exercise of run) {
    if (rest === usual) exercise.rest = usualRest(exercise);
    else if (exercise === longest || exerciseRest(exercise) > rest) exercise.rest = rest;
    else continue;
    rememberRest(exercise.exerciseId, exercise.rest === usualRest(exercise) ? null : exercise.rest);
  }
  save();
}

/** The rest running set to another length on the number keys: it ends that long after it started. */
export function setRunningRest(seconds: number, now = new Date()): void {
  const active = workout.active;
  if (!active?.restEndsAt) return;
  const at = restClock(active, now);
  const length = Math.max(0, Math.round(seconds));
  const ends = Date.parse(active.restEndsAt) + (length - active.restFor) * 1000;
  active.restFor = length;
  // Shorter than it's run already: it's over now, in place (README *Logging a workout*). Longer: it runs again.
  active.restEndsAt = new Date(Math.max(ends, Math.min(at.getTime(), Date.parse(active.restEndsAt)))).toISOString();
  save();
}

/** The rest ran out (or was ended): it stays on the rail, done, until the next set is ticked off. */
function restOver(active: DraftWorkout, now: Date): boolean {
  return !!active.restEndsAt && Date.parse(active.restEndsAt) <= now.getTime();
}

/** Where the rest is measured from: now, or while paused the moment it paused, where the rest holds. */
function restClock(active: DraftWorkout, now: Date): Date {
  return active.pausedAt ? new Date(active.pausedAt) : now;
}

/**
 * −15, +15 or Skip on the rest timer. Skip ends it now, in place: the row stays where it was, done, as if it had run
 * out (and quietly: no sound for a rest ended by hand).
 */
export function shiftRest(seconds: number | null, now = new Date()): void {
  const active = workout.active;
  if (!active?.restEndsAt) return;
  const at = restClock(active, now);
  if (seconds == null) {
    if (!restOver(active, at)) active.restEndsAt = at.toISOString();
  } else {
    const ends = Math.max(at.getTime(), Date.parse(active.restEndsAt) + seconds * 1000);
    active.restEndsAt = new Date(ends).toISOString();
    active.restFor = Math.max(1, active.restFor + seconds);
  }
  save();
}

/** Drops the workout in progress and hands it back, so Undo can bring it back whole. */
export function discardWorkout(): DraftWorkout | null {
  const dropped = workout.active;
  workout.active = null;
  save();
  return dropped;
}

/** Undo for Discard: the workout comes back as it was, unless another has started since. */
export function restoreWorkout(dropped: DraftWorkout): boolean {
  if (workout.active) return false;
  workout.active = dropped;
  save();
  return true;
}

/**
 * The time card: when the workout started, and when it ended (null: still going). The day follows the start.
 * Checked with `timesProblem` first.
 */
export function setWorkoutTimes(startedAt: string, endedAt: string | null): void {
  const active = workout.active;
  if (!active) {
    // Nothing has started yet: the first exercise starts it with these.
    Object.assign(quickTimes, { startedAt, endedAt, timesSet: true });
    return;
  }
  active.startedAt = startedAt;
  active.endedAt = endedAt;
  active.date = todayInZone(deviceTimeZone(), new Date(startedAt));
  active.timesSet = true;
  save();
}

/** After Settings → Reset data: the workout in progress and the unsent ones go too. */
export function forgetWorkouts(): void {
  workout.active = null;
  setPending([]);
  workout.tries = {};
  workout.summary = null;
  workout.past = null;
  save();
}

/**
 * Finishes the workout: sets not ticked off are left out, and it is sent. Offline it waits on the
 * phone and goes when the server answers. A refusal ("failed") keeps the workout open.
 */
export async function finishWorkout(now = new Date()): Promise<"saved" | "waiting" | "failed"> {
  const active = workout.active;
  if (!active) return "failed";
  // An end set on the time card is when it ended; otherwise it ends now.
  const done = finished(active, active.endedAt ? new Date(active.endedAt) : now);
  let outcome: "saved" | "waiting" | "failed";
  workout.saving = true;
  try {
    await putWorkout(done.id, toRequest(done, deviceTimeZone()));
    outcome = "saved";
  } catch (error) {
    if (error instanceof ApiError) {
      outcome = "failed";
    } else {
      keepWaiting(done);
      outcome = "waiting";
    }
  } finally {
    workout.saving = false;
  }
  // A refused workout stays open, so nothing typed is lost.
  if (outcome !== "failed") {
    workout.summary = done;
    workout.before = Object.fromEntries(done.exercises.flatMap((exercise) => (exercise.exerciseId in workout.previous ? [[exercise.exerciseId, workout.previous[exercise.exerciseId]]] : [])));
    workout.active = null;
    save();
    for (const exercise of done.exercises) delete workout.previous[exercise.exerciseId];
    if (outcome === "saved") refresh();
  }
  return outcome;
}

// ---- Finished workouts waiting on the phone (README, *Logging a workout*) ----

/** One still to send. */
export function waitingWorkout(id: string): DraftWorkout | undefined {
  return workout.pending.find((item) => item.id === id && workout.tries[id]?.kind !== "sent");
}

function setPending(items: DraftWorkout[]): void {
  workout.pending = items;
  keepPending();
}

function keepPending(): void {
  writeJson(pendingKey(), workout.pending.filter((item) => workout.tries[item.id]?.kind !== "sent"));
}

/** Another tab sent, changed or deleted one: this one follows, so it doesn't send the old copy. */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (!account || event.key !== pendingKey()) return;
    const kept = readJson<DraftWorkout[]>(pendingKey(), []);
    const isKept = (item: DraftWorkout) => kept.some((other) => other.id === item.id);
    const gone = workout.pending.some((item) => waitingWorkout(item.id) && !isKept(item));
    const sent = workout.pending.filter((item) => !waitingWorkout(item.id) && !isKept(item));
    for (const item of kept) {
      const mine = workout.pending.find((other) => other.id === item.id);
      if (workout.tries[item.id]?.kind !== "failed" && JSON.stringify(mine) !== JSON.stringify(item)) delete workout.tries[item.id];
    }
    workout.pending = [...sent, ...kept];
    timeNextSend();
    if (gone) void refreshSent();
  });
}

/** A copy that shares nothing with the workout on screen, as the phone's storage gives it back. */
function copyOf(draft: DraftWorkout): DraftWorkout {
  return JSON.parse(JSON.stringify(draft)) as DraftWorkout;
}

/** Keeps a finished workout on the phone until the server has it, in place of the copy of it there. Changed, a refused or sent one may go. */
function keepWaiting(draft: DraftWorkout): void {
  if (workout.tries[draft.id]?.kind !== "failed") delete workout.tries[draft.id];
  const copy = copyOf({ ...draft, onAccount: draft.onAccount ?? waitingWorkout(draft.id)?.onAccount });
  setPending(workout.pending.some((item) => item.id === draft.id) ? workout.pending.map((item) => (item.id === draft.id ? copy : item)) : [...workout.pending, copy]);
}

function forgetWaiting(id: string): void {
  setPending(workout.pending.filter((item) => item.id !== id));
  delete workout.tries[id];
}

/** Deletes a workout from the account, and what the phone still lists of it. */
async function deleteSaved(id: string): Promise<void> {
  await deleteWorkout(id);
  forgetWaiting(id);
}

/** The mark of a workout the account has as it is here, for a change to it that waits. */
const asSaved = (draft: DraftWorkout) => ({ counted: !!draft.plan && !draft.skipped });

/** Workouts being deleted: they aren't sent meanwhile. */
const dropping = new Set<string>();

/**
 * Deletes a waiting workout, once a try on its way is over. The account has it when it was saved before the change that
 * waits, or when that try got there: then it's only gone once the server deleted it, and this throws when it can't.
 * Otherwise a try whose answer was lost may still have got there, so the server is asked too, when it can be.
 */
async function dropWaiting({ id }: DraftWorkout): Promise<void> {
  dropping.add(id);
  try {
    await sending;
    const saved = !waitingWorkout(id) || !!waitingWorkout(id)?.onAccount || workoutHistory.rows.some((row) => row.id === id);
    if (saved) await deleteSaved(id);
    else {
      if (!connection.offline) await deleteWorkout(id).catch(() => {});
      forgetWaiting(id);
    }
  } catch (error) {
    // It goes on waiting, and its time may have come meanwhile.
    dropping.delete(id);
    if (!connection.offline) void sendPendingWorkouts();
    throw error;
  }
  dropping.delete(id);
  if (!connection.offline) refresh();
}

/** The send going on, if any: one at a time. */
let sending: Promise<void> | null = null;
let sendTimer: ReturnType<typeof setTimeout> | undefined;
/** The workouts to send whatever their wait. */
const sendAhead = new Set<string>();

/** Sends the finished workouts waiting on the phone whose wait is over, oldest first (lib/waitingWorkouts.ts). */
export function sendPendingWorkouts(): Promise<void> {
  return (sending ??= Promise.resolve().then(sendDue));
}

/** Sends without the wait: the workout asked for, or all of them but the ones the server refused. */
export function sendWaitingNow(id?: string): Promise<void> {
  for (const item of workout.pending) {
    if (waitingWorkout(item.id) && (id ? item.id === id : workout.tries[item.id]?.kind !== "refused")) sendAhead.add(item.id);
  }
  return sendPendingWorkouts();
}

function nextToSend(): DraftWorkout | undefined {
  const now = Date.now();
  return workout.pending.find((item) => !dropping.has(item.id) && (sendAhead.has(item.id) || isDue(workout.tries[item.id], now)));
}

async function sendDue(): Promise<void> {
  let sent = false;
  try {
    for (let item = nextToSend(); item; item = nextToSend()) {
      let error: unknown = null;
      try {
        await putWorkout(item.id, toRequest(item, deviceTimeZone()));
        sent = true;
      } catch (thrown) {
        error = thrown;
      }
      // They all go once it answers.
      if (error instanceof ServerUnreachable) break;
      sendAhead.delete(item.id);
      const now = waitingWorkout(item.id);
      if (now !== item) {
        // Changed since: the answer was about the workout as it was, and this one goes again, now.
        delete workout.tries[item.id];
        if (now && !error) {
          now.onAccount = asSaved(item);
          keepPending();
        }
      } else if (error) workout.tries[item.id] = refused(error) ? { kind: "refused", reason: error.message } : failedTry(workout.tries[item.id], Date.now());
      else {
        workout.tries[item.id] = { kind: "sent", history: historyAsked, plans: plansAsked() };
        keepPending();
      }
    }
  } finally {
    sending = null;
    sendAhead.clear();
    timeNextSend();
  }
  // One sent before is still listed when the history or the plans couldn't be loaded then.
  if (sent || workout.pending.some((item) => !waitingWorkout(item.id))) void refreshSent();
}

/** The history and the plan once workouts were sent, shown in one step, so none goes from the screen and comes back. */
async function refreshSent(): Promise<void> {
  workoutHistory.changes++;
  const show = await askHistory();
  await loadPlan();
  show();
}

/** Wakes up for the next try. One already due has just found no server: it goes when the server answers. */
function timeNextSend(): void {
  clearTimeout(sendTimer);
  const now = Date.now();
  const next = Math.min(...workout.pending.map((item) => {
    const tried = workout.tries[item.id];
    return tried?.kind === "failed" && tried.next > now ? tried.next : Infinity;
  }));
  if (next < Infinity) sendTimer = setTimeout(() => void sendPendingWorkouts(), next - now);
}

/** The saved workouts, but the ones with a newer copy among the waiting ones: with those, everything done, each once. */
export const savedRows = computed(() => workoutHistory.rows.filter((row) => !workout.pending.some((item) => item.id === row.id)));

/** The waiting workouts the plans here may not have yet: one sent, until they've come from the server since. */
export const pendingForPlans = computed(() => workout.pending.flatMap((item): (PendingDone & { id: string })[] => {
  const sent = workout.tries[item.id]?.kind === "sent";
  if (sent && plansHave(item.id)) return [];
  const counted = workoutHistory.rows.some((row) => row.id === item.id && row.planWorkoutId != null && row.status === "done")
    || (item.onAccount?.counted ?? sent);
  return [{ id: item.id, plan: item.plan, skipped: item.skipped, counted }];
}));

/** Everything done or skipped, newest first: a waiting one is where its day is, before the saved ones of that day. */
export const doneWorkouts = computed(() => [
  ...[...workout.pending].reverse().map((draft) => ({
    id: draft.id, name: draft.name, date: draft.date, status: draft.skipped ? "skipped" : "done", exercises: draft.exercises.map((each) => each.exerciseId),
  })),
  ...savedRows.value,
].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)));

export function closeSummary(): void {
  workout.summary = null;
  workout.before = {};
}

/**
 * Next time's line for an exercise on Workout done: the load or reps suggested from this workout's sets, with last
 * time's as the one before (as the set table does from the last two). "" when nothing applies.
 */
export function doneNext(exercise: Pick<DraftExercise, "exerciseId" | "target" | "part">, sets: readonly DraftSet[]): string {
  const item = exerciseItem(exercise.exerciseId);
  if (!item || exercise.part) return "";
  const planned = exercise.target ? null : plannedRange(exercise.exerciseId);
  const target = loadTargetOf(exercise.target, item.measure, item.mechanic, sets, planned);
  // After a break, a good first session back closes part of the gap (the first session is behind it now).
  const back = easeFrom(workout.before[exercise.exerciseId]);
  const load = target ? suggestLoad(sets, workout.before[exercise.exerciseId]?.sets ?? null, target, item.equipment, back && { ...back, first: false }) : null;
  const more = !load && item.category === "strength" && !(item.measure === "weight_reps" && loadStep(item.equipment) != null)
    ? suggestMore(sets, exercise.target, item.measure, item.mechanic, planned)
    : null;
  return nextLine(load, more);
}

/** Workout done's Edit: the workout just finished opens to edit, as from the history. False when it can't be loaded (offline). */
export async function editDone(): Promise<boolean> {
  const done = workout.summary;
  if (!done || !(await openPast(done.id))) return false;
  closeSummary();
  return true;
}

/** After a workout is saved, changed or deleted: the history, and the plan's place in its sequence. */
function refresh(): void {
  reloadHistory();
  void loadPlan();
}

/** The history again, after workouts changed. */
export function reloadHistory(): void {
  workoutHistory.changes++;
  void loadHistory();
}

function today(): string {
  return todayInZone(deviceTimeZone());
}

/** Loads the last year of workouts for Train's history. Offline, the last copy shows. */
export async function loadHistory(): Promise<void> {
  const show = await askHistory();
  show();
}

let historyAsked = 0;
let historyShown = 0;
/** The last time the server was asked for it and answered, not the copy kept for offline. */
let historyAnswered = 0;

/** Whether the plans here came from the server after a workout was sent: they have it as it is there now. */
function plansHave(id: string): boolean {
  const tried = workout.tries[id];
  return tried?.kind === "sent" && plan.answered > tried.plans;
}

/** The workouts sent leave the waiting ones once the history and the plans came since. One in neither was deleted elsewhere. */
function forgetSent(): void {
  for (const item of workout.pending) {
    const tried = workout.tries[item.id];
    if (tried?.kind === "sent" && historyAnswered > tried.history && plansHave(item.id)) forgetWaiting(item.id);
  }
}
watch(() => plan.answered, forgetSent);

/** Asks for the history, and hands back what shows the answer. */
async function askHistory(): Promise<() => void> {
  if (workoutHistory.state === "idle" || workoutHistory.state === "failed") workoutHistory.state = "loading";
  const order = ++historyAsked;
  const to = today();
  const from = addDays(to, -365);
  try {
    const { workouts, kept } = await listWorkouts(from, to);
    return () => {
      // A later question was answered first.
      if (order < historyShown) return;
      historyShown = order;
      workoutHistory.rows = markRaw(workouts);
      workoutHistory.state = "ready";
      if (kept) return;
      historyAnswered = order;
      forgetSent();
    };
  } catch {
    return () => {
      if (workoutHistory.state !== "ready") workoutHistory.state = "failed";
    };
  }
}

/**
 * Opens a saved workout: on its summary (`review`, from the history and the exercise page; Edit goes on to edit it),
 * or to edit. One still waiting to send opens from the phone. False when it can't be loaded (offline and never opened).
 */
export async function openPast(id: string, review = false): Promise<boolean> {
  try {
    const waiting = waitingWorkout(id);
    const draft = waiting ? copyOf(waiting) : fromSaved(await getWorkout(id));
    seeKeys(draft);
    // A skipped one has nothing to sum up: it opens to edit, where ticking sets saves it as done. Just the session
    // (done, no sets) opens on its summary: its time, how it felt and its note.
    const summed = review && (draft.exercises.length > 0 || !draft.skipped);
    // The summary opens whole: each exercise's numbers first, all at once (kept for offline, like the exercise page).
    // The server doesn't have a waiting one among them, so there is no telling which came before it.
    const before = summed && !waiting ? await pastBefore(draft) : undefined;
    workout.past = { draft, isNew: false, review: summed, before };
    for (const exercise of workout.past.draft.exercises) void loadPrevious(exercise.exerciseId);
    return true;
  } catch {
    return false;
  }
}

async function pastBefore(draft: DraftWorkout): Promise<Record<string, Before | undefined>> {
  const ids = [...new Set(draft.exercises.map((exercise) => exercise.exerciseId))];
  const found = await Promise.all(ids.map(async (id) => {
    try {
      const answer = await getExerciseNumbers(id, "all");
      return [id, beforeFromDays(answer.days, draft.id, answer.measure)] as const;
    } catch {
      return [id, undefined] as const;
    }
  }));
  return Object.fromEntries(found);
}

/** Starts logging a workout afterwards: on the day given (the day Today shows), else today. Never a future day. */
export function newPast(date?: string): void {
  const now = today();
  workout.past = {
    draft: { id: newId(), date: date && date <= now ? date : now, startedAt: null, endedAt: null, name: null, exercises: [], restEndsAt: null, restFor: 0 },
    isNew: true,
  };
}

/**
 * "Done this one already?": a quick workout not started yet becomes a past one (Log a workout) on today, with what's
 * in it and its ticks; no clock and no rests. Not a plan's workout: a past one is saved off the plan.
 */
export function logActiveAsPast(): boolean {
  const active = workout.active;
  if (!active || active.startedAt || active.plan) return false;
  workout.past = { draft: { ...active, date: today(), startedAt: null, endedAt: null, restEndsAt: null, restFor: 0 }, isNew: true };
  workout.active = null;
  save();
  return true;
}

/** A past workout's times: from and to on its day ("HH:MM"; to before from is past midnight), or none. */
export function setPastTimes(from: string | null, to: string | null): void {
  const draft = workout.past?.draft;
  if (!draft) return;
  const start = from ? atLocal(draft.date, from) : null;
  let end = start && to ? atLocal(draft.date, to) : null;
  if (start && end && Date.parse(end) <= Date.parse(start)) end = new Date(Date.parse(end) + 86_400_000).toISOString();
  draft.startedAt = start;
  draft.endedAt = end;
}

export function closePast(): void {
  workout.past = null;
}

export const PAST_NOTHING = "Tick off a set to save the workout.";
export const PAST_OFFLINE = "You're offline. Saving a past workout needs a connection.";

/** Saves the past workout being edited; one still waiting to send is saved on the phone and tried now. Returns null when saved, else what went wrong. */
export async function savePast(): Promise<string | null> {
  const past = workout.past;
  if (!past || workout.saving) return null;
  const done = dropUndone(past.draft);
  if (!done.exercises.length) return PAST_NOTHING;
  const waiting = !!waitingWorkout(done.id);
  workout.saving = true;
  try {
    if (waiting) {
      keepWaiting(done);
      await sendWaitingNow(done.id);
      const tried = workout.tries[done.id];
      if (tried?.kind === "refused") return tried.reason;
    } else {
      await putWorkout(done.id, toRequest(done, deviceTimeZone()));
    }
  } catch (error) {
    return error instanceof ApiError ? error.message : PAST_OFFLINE;
  } finally {
    workout.saving = false;
  }
  workout.past = null;
  for (const exercise of done.exercises) delete workout.previous[exercise.exerciseId];
  if (!waiting) refresh();
  return null;
}

/** A workout deleted, for Undo. `waiting`: it hadn't been sent yet. */
export interface DeletedWorkout {
  draft: DraftWorkout;
  waiting: boolean;
}

/** Deletes the past workout being edited. Returns it for Undo, else what went wrong ("" with nothing done). */
export async function deletePast(): Promise<DeletedWorkout | string> {
  const past = workout.past;
  if (!past || workout.saving) return "";
  const waiting = waitingWorkout(past.draft.id);
  const deleted = { draft: waiting ?? dropUndone(past.draft), waiting: !!waiting };
  workout.saving = true;
  try {
    if (waiting) await dropWaiting(waiting);
    else if (!past.isNew) await deleteSaved(past.draft.id);
  } catch (error) {
    return error instanceof ApiError ? error.message : PAST_OFFLINE;
  } finally {
    workout.saving = false;
  }
  workout.past = null;
  workout.previous = {};
  if (!waiting) refresh();
  return deleted;
}

/** Undo for a delete: the same workout, under the same id; one that hadn't been sent waits again. */
export async function restorePast({ draft, waiting }: DeletedWorkout): Promise<boolean> {
  if (waiting) {
    keepWaiting({ ...draft, onAccount: undefined });
    void sendWaitingNow(draft.id);
    return true;
  }
  try {
    await putWorkout(draft.id, toRequest(draft, deviceTimeZone()));
    workout.previous = {};
    refresh();
    return true;
  } catch {
    return false;
  }
}

/** The exercises you've done, the latest first. The picker and the tray rank by it. */
export const doneExercises = computed(() => recentExercises(doneWorkouts.value.filter((row) => row.status !== "skipped"), Infinity));
