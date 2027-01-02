// Training plans (docs/training.md, phase 3; README → Training plans). The server makes the workouts;
// this file holds the setup's choices, their labels and the lines the app shows.
import type { NextAcross, PlanAcross } from "./across";
import type { ReviewDue } from "./blockReview";
import { distanceText } from "./cardio";
import { addDays, diffDays, parse, weekStart } from "./dates";
import { listed, samePriorities } from "./priorities";
import { awayText } from "./progression";
import type { NextRace } from "./race";
import { whereLine as weeksWhere, type RunTarget, type RunWeeks } from "./runWeeks";
import type { PlanShare } from "./share";
import type { Load, PlanWeekShape, WorkoutLoad } from "./sideBySide";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";
import { comingTurns, mergeOrder, takeTurns, type PlanPlace, type PlanTurns } from "./turns";

export type PlanGoal = "muscle" | "strength" | "fitness" | "hyrox";
export type Experience = "new" | "some" | "experienced";
export type EquipmentPreset = "gym" | "home" | "dumbbells" | "kettlebells" | "bodyweight";
export type Joint = "shoulders" | "elbows" | "wrists" | "lower-back" | "hips" | "knees" | "ankles";
export type Split = "full_body" | "upper_lower" | "push_pull_legs" | "ppl_upper_lower" | "custom" | "hyrox";

export interface PlanExercise {
  exerciseId: string;
  sets: number;
  repMin: number | null;
  repMax: number | null;
  /** A hold's target, in seconds, instead of reps. */
  seconds: number | null;
  restSeconds: number;
  /** A run's, row's or carry's distance. Missing from plans made before it was added. */
  metres?: number | null;
  /** Joined to the exercise before, as a circuit (lib/workout.ts `superset`). */
  superset?: boolean;
  /** On a circuit's first exercise: done on the clock (lib/timed.ts): for time, or an EMOM or AMRAP of `minutes`. */
  format?: "for_time" | "emom" | "amrap" | null;
  minutes?: number | null;
  /**
   * Priorities (docs/training.md → Plans that grow): sets added in every week, or given up below 0. The server keeps
   * them apart from `sets`; the app shows the two together in `sets` (lib/growth.ts `asShown`).
   */
  lean?: number;
  /** Sets added at each of the block's step weeks (`weekSets`). */
  grow?: number;
  /** Brought in by a priority: Balanced takes it out again. */
  added?: boolean;
  /** Seconds already taken off restSeconds to make room for a priority; the rest as made is the two added. */
  restCut?: number;
  /** An accessory swapped between blocks (lib/swaps.ts): the exercise the plan was made with… */
  origin?: string;
  /** …and the one it replaced, while the swap can still change. */
  swappedFrom?: string;
}

export interface PlanWorkout {
  id: string;
  name: string;
  /** The estimate, to the nearest 5. */
  minutes: number;
  exercises: PlanExercise[];
  /** Changed by hand in the editor. Remaking the plan from the answers drops it. */
  edited?: boolean;
  /** Dynamic moves before its exercises and stretches after, when the plan has them on; null when off. */
  warmUp?: PlanExercise[] | null;
  coolDown?: PlanExercise[] | null;
  /** Its own way to log, kept only when it differs from the plan's (lib/workoutLog.ts); null follows the plan. */
  log?: "sets" | "session" | null;
  /** Just the session's usual time, in minutes; null for `minutes`. */
  sessionMinutes?: number | null;
  /** What it is each week of a written Cardio plan that follows its weeks (lib/runWeeks.ts); absent without. */
  weeks?: RunTarget[] | null;
  /** What it is next to other plans, set by hand (lib/sideBySide.ts); absent goes by what it holds (`Plan.loads`). */
  load?: Load | null;
}

/** The setup's answers, as `PUT /api/plan` takes them. Null takes the server's default. */
export interface PlanAnswers {
  goal: PlanGoal;
  /** 0 = Monday. */
  weekdays: number[];
  minutes: number;
  experience: Experience;
  equipment: EquipmentPreset[];
  goEasy: Joint[];
  easeIn: boolean | null;
  split: Split | null;
  /** A mobility warm-up and a cool-down of stretches in each workout. Off unless on. */
  warmUp: boolean;
  coolDown: boolean;
  /** Each block ends with a lighter week. Left out, the plan keeps its setting (on for a new plan). */
  lighterWeek?: boolean;
  /** Your own's kind, Gym or Hybrid (Add a plan). Left out, the plan keeps its kind, or follows the split. */
  kind?: "gym" | "hybrid";
  /** What the plan grows first ("group:chest", lib/priorities.ts); empty is Balanced. Left out, the plan keeps its own. */
  priorities?: string[];
}

/** How the plan's lifts are going (server `LiftTrends`): those with 3 days to judge, and those dropping. */
export interface LiftTrend {
  /** Lifts whose estimated max fell two sessions running, most done first. */
  dropping: string[];
  tracked: number;
}

export interface Plan {
  id: string;
  goal: PlanGoal;
  weekdays: number[];
  minutes: number;
  experience: Experience;
  equipment: EquipmentPreset[];
  goEasy: Joint[];
  easeIn: boolean;
  split: Split;
  warmUp: boolean;
  coolDown: boolean;
  blockWeeks: number;
  startDate: string;
  updatedAt: string;
  workouts: PlanWorkout[];
  /** The highest place in the sequence done or skipped from this plan's workouts, or null before the first. */
  lastPosition: number | null;
  /** Each workout's kind by its id, as it will be saved once done (strength, cardio, hybrid, mobility, sport). Absent from an older server. */
  kinds?: Record<string, string>;
  /** Each block ends with a lighter week; off, one comes only when asked for. Absent from an older server: on. */
  lighterWeek?: boolean;
  /** Where each lighter week taken early (Go lighter, race week) began, in order. */
  lighterPlaces?: number[];
  /** The blocks before its first: from the plan's days before it started again (Start the block again, a new split). */
  blocksBefore?: number;
  /** The days a week it had before these, and until which place in the sequence, in order. */
  pastDays?: PastDays[];
  /** Whose turn it is, after its last place (lib/turns.ts). Absent from an older server. */
  turns?: Omit<PlanTurns, "lastPosition">;
  lifts?: LiftTrend;
  /** Back after a break (docs/training.md → Long breaks): set while there's one, with the answer once given. */
  back?: PlanBack | null;
  /** gym, hybrid, cardio or mobility (one active plan of each). Absent from an older server. */
  kind?: string;
  /** built, own, again (Use again), library (Pick a plan) or shared (from someone's link). */
  source?: string;
  /** The library plan it was picked from (lib/library.ts), or null. */
  library?: string | null;
  /** Its own name, when given; else its split's (`planName`). */
  name?: string | null;
  /** The latest version (docs/training.md, Plan history). */
  version?: number;
  /** What its workouts log unless one says otherwise: every set or just the session. Absent from an older server: sets. */
  log?: "sets" | "session";
  /** A block just over whose review isn't opened yet (docs/training.md → Block review): Up next offers it. */
  review?: ReviewDue | null;
  /** What it grows first (lib/priorities.ts); empty or absent is Balanced. */
  priorities?: string[];
  /** The weeks of this block that step up (3 and 5; after How was this block? Too easy 3, 4, 5, Too much none). */
  stepWeeks?: number[];
  /** Priority muscles nothing in the plan trains: no exercise fits the kit, the go-easy areas or the time. */
  unmet?: string[];
  /** What the diet did to this block's steps (docs/training.md → Life events): a cut held them, a gain added one. */
  diet?: "cut" | "bulk" | null;
  /** Away with what's there and Sore or hurt (docs/training.md → Life events): its spans from today on. Absent from an older server. */
  life?: LifeSpan[];
  /** What a Sore or hurt swapped, lighter for the week after it ends. */
  lifeEase?: LifeEase[];
  /** A written Cardio plan's weeks: where it is (lib/runWeeks.ts); null for a plan without. */
  weeks?: RunWeeks | null;
  /** Its live share link (lib/share.ts), or null. Absent from an older server. */
  share?: PlanShare | null;
  /** The main plan (docs/training.md → Plans side by side): on a clash, the others give way first. */
  main?: boolean;
  /** What each workout is next to other plans, by its id: as set by hand, else read from it (lib/sideBySide.ts). */
  loads?: Record<string, WorkoutLoad>;
  /** Its sets counted across plans when it gives way to another (lib/across.ts); absent for the main plan or one plan. */
  across?: PlanAcross | null;
}

/** One exercise a life event swapped: `to` null when it's left out. */
export interface LifeSwap {
  from: string;
  to: string | null;
}

/** A workout as a life event remakes it (server `LifeWorkouts.Remake`); `bike` is a run logged as a session, on the bike. */
export interface LifeWorkout {
  id: string;
  minutes: number;
  exercises: PlanExercise[];
  swaps: LifeSwap[];
  bike?: boolean;
}

/** Days with the same Away with what's there (`equipment`, `minutes`) and the same sore `joints`, with the workouts that change. */
export interface LifeSpan {
  from: string;
  to: string;
  equipment: EquipmentPreset[];
  minutes: number | null;
  joints: Joint[];
  workouts: LifeWorkout[];
}

/** The exercises a Sore or hurt swapped out, lighter from `from` to `to`. */
export interface LifeEase {
  from: string;
  to: string;
  exercises: string[];
}

/** How to go on after a break, as the server keeps it. */
export type PlanReturn = "again" | "pickup";

/** A break in training the plan asks about: its days, the last workout's day, and the answer, null while asking. */
export interface PlanBack {
  days: number;
  lastWorkout: string;
  choice: PlanReturn | null;
  /** Away or Not 100% explain the break (docs/training.md → Life events): no question, the plan picks up where it was. */
  told?: boolean;
}

/** The question's choices: two the server keeps, and Make a new plan and End the plan, which are the plan's own. */
export type ReturnChoice = PlanReturn | "new" | "end";

/** Up next's question after a break: "5 weeks since your last workout · you were at week 4 of 6". */
export function returnLine(back: Pick<PlanBack, "days">, next: Pick<UpNext, "week">, blockWeeks: number): string {
  const away = awayText(back.days);
  return `${away[0].toUpperCase()}${away.slice(1)} since your last workout · you were at week ${next.week} of ${blockWeeks}`;
}

/** The choices, the suggested one first, each with its line. */
export function returnChoices(next: Pick<UpNext, "week" | "workout">, blockWeeks: number): { id: ReturnChoice; icon: string; title: string; sub: string }[] {
  return [
    { id: "again", icon: "refresh", title: "Start the block again", sub: "Suggested · week 1, further from failure for 2 weeks" },
    { id: "pickup", icon: "play", title: "Pick up where you left", sub: `Week ${next.week} of ${blockWeeks} · ${next.workout.name}` },
    { id: "new", icon: "plus", title: "Make a new plan", sub: "Starts from this plan's answers, ready to change" },
    { id: "end", icon: "x", title: "End the plan", sub: "Free workouts from now · History keeps everything" },
  ];
}

export interface PlanPreview {
  split: Split;
  easeIn: boolean;
  warmUp: boolean;
  coolDown: boolean;
  blockWeeks: number;
  workouts: PlanWorkout[];
  /** Each workout next to other plans, in order (Plans side by side). */
  loads?: Load[];
  /** Whose turn it would be once the plan it's for is saved so. */
  turns?: Plan["turns"] | null;
}

export const GOALS: { value: PlanGoal; label: string }[] = [
  { value: "muscle", label: "Muscle" },
  { value: "strength", label: "Strength" },
  { value: "fitness", label: "Fitness" },
  { value: "hyrox", label: "Hyrox" },
];

export const EXPERIENCES: { value: Experience; label: string }[] = [
  { value: "new", label: "New" },
  { value: "some", label: "Some" },
  { value: "experienced", label: "Experienced" },
];

export const EQUIPMENT: { id: EquipmentPreset; label: string }[] = [
  { id: "gym", label: "Full gym" },
  { id: "home", label: "Home gym" },
  { id: "dumbbells", label: "Dumbbells" },
  { id: "kettlebells", label: "Kettlebells" },
  { id: "bodyweight", label: "Body weight" },
];

export const JOINTS: { id: Joint; label: string }[] = [
  { id: "shoulders", label: "Shoulders" },
  { id: "elbows", label: "Elbows" },
  { id: "wrists", label: "Wrists" },
  { id: "lower-back", label: "Lower back" },
  { id: "hips", label: "Hips" },
  { id: "knees", label: "Knees" },
  { id: "ankles", label: "Ankles" },
];

export const SPLITS: { id: Split; label: string }[] = [
  { id: "full_body", label: "Full body" },
  { id: "upper_lower", label: "Upper / Lower" },
  { id: "push_pull_legs", label: "Push / Pull / Legs" },
  { id: "ppl_upper_lower", label: "Push / Pull / Legs + Upper / Lower" },
  { id: "custom", label: "Your own" },
  { id: "hyrox", label: "Hyrox" },
];

/** The splits a goal can take: Hyrox has its own (or your own), and the others don't take it. */
export function splitsFor(goal: PlanGoal): typeof SPLITS {
  return SPLITS.filter((item) => item.id === "custom" || (item.id === "hyrox") === (goal === "hyrox"));
}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const MIN_MINUTES = 10;
export const MAX_MINUTES = 120;
export const MINUTE_STEP = 5;

export function defaultAnswers(): PlanAnswers {
  return { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], easeIn: null, split: null, warmUp: false, coolDown: false, lighterWeek: true };
}

/** A saved plan's answers, for editing it. */
export function answersOf(plan: Plan): PlanAnswers {
  return {
    goal: plan.goal,
    weekdays: [...plan.weekdays],
    minutes: plan.minutes,
    experience: plan.experience,
    equipment: [...plan.equipment],
    goEasy: [...plan.goEasy],
    easeIn: plan.easeIn,
    split: plan.split,
    // A plan from before these settings has neither.
    warmUp: plan.warmUp ?? false,
    coolDown: plan.coolDown ?? false,
    lighterWeek: plan.lighterWeek ?? true,
    priorities: [...(plan.priorities ?? [])],
  };
}

/** The split that follows from the goal and the days a week, as the server picks it. */
export function splitFor(days: number, goal?: PlanGoal): Split {
  if (goal === "hyrox") return "hyrox";
  if (days <= 3) return "full_body";
  if (days === 4) return "upper_lower";
  if (days === 5) return "ppl_upper_lower";
  return "push_pull_legs";
}

/** Ease in is on for New and for anyone going easy on an area, unless switched. */
export function easeInFor(answers: PlanAnswers): boolean {
  return answers.easeIn ?? (answers.experience === "new" || answers.goEasy.length > 0);
}

export function splitLabel(split: Split): string {
  return SPLITS.find((item) => item.id === split)?.label ?? split;
}

/** A plan's name: its own, or its split's ("Upper / Lower", "Your own"); a Cardio or Mobility plan's kind's. */
export function planName(plan: { name?: string | null; split: Split; kind?: string | null }): string {
  return plan.name?.trim() || (scratchKind(plan.kind) ? KIND_NAMES[plan.kind] : splitLabel(plan.split));
}

export function goalLabel(goal: PlanGoal): string {
  return GOALS.find((item) => item.value === goal)?.label ?? goal;
}

/** Five minutes more or less, kept from 10 to 120. */
export function stepMinutes(minutes: number, delta: number): number {
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, minutes + delta));
}

/** Adds the item when it's missing, takes it out when it's there; keeps the list's own order. */
export function toggled<T>(list: readonly T[], item: T, order: readonly T[]): T[] {
  const next = list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
  return order.filter((value) => next.includes(value));
}

/** All one circuit on the clock: it goes by rounds, not sets. */
export const oneCircuit = ({ exercises }: Pick<PlanWorkout, "exercises">): boolean =>
  !!exercises[0]?.format && exercises.every((item, index) => index === 0 || !!item.superset);

export function setCount(workout: PlanWorkout): number {
  return workout.exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
}

/**
 * "6 exercises · 16 sets · ~55 min", "5 exercises · 2 rounds · ~45 min" for a circuit; "No exercises yet" for one of
 * your own not filled in. Not `timed`, it has no minutes.
 */
export function workoutLine(workout: PlanWorkout, timed = true): string {
  const count = workout.exercises.length;
  if (!count) return EMPTY_WORKOUT;
  const [first] = workout.exercises;
  const time = timed ? ` · ~${workout.minutes} min` : "";
  if (oneCircuit(workout)) {
    return `${count} ${count === 1 ? "exercise" : "exercises"} · ${first.sets} ${first.sets === 1 ? "round" : "rounds"}${time}`;
  }
  // A finisher on the clock is its minutes, not its sets: "6 exercises · 12 sets + EMOM 10 min · ~45 min".
  const finisher = finisherOf(workout);
  const sets = setCount(finisher ? { ...workout, exercises: workout.exercises.slice(0, finisher.at) } : workout);
  const tail = finisher ? ` + ${finisher.label}` : "";
  return `${count} ${count === 1 ? "exercise" : "exercises"} · ${sets} ${sets === 1 ? "set" : "sets"}${tail}${time}`;
}

/** Where a plan that wasn't built from answers came from, as its line says it (server `PlanSources`). */
const TAKEN_WORDS: Record<string, string> = {
  library: "from the library",
  shared: "shared with you",
  imported: "imported",
  workouts: "from your workouts",
};

/** A plan taken whole (the library, a link, an import, your workouts): it keeps all its workouts, and has no split to show. */
export const takenPlan = (source: string | null | undefined) => !!source && source in TAKEN_WORDS;

/** "Muscle · Upper / Lower · 4 days · 60 min", "Hyrox · 4 days · 45 min"; "Cardio · 2 days · ~60 min" */
export function planLine(plan: Pick<Plan, "goal" | "split" | "weekdays" | "minutes"> & { kind?: string | null; source?: string | null }): string {
  const days = plan.weekdays.length;
  // A plan from the library, a link or an import says so instead of its split (Your own, as the server keeps it).
  const from = TAKEN_WORDS[plan.source ?? ""];
  const library = from ? [from] : [];
  if (scratchKind(plan.kind)) return [KIND_NAMES[plan.kind], `${days} ${days === 1 ? "day" : "days"}`, `~${plan.minutes} min`, ...library].join(" · ");
  const split = plan.split === "hyrox" || library.length ? [] : [splitLabel(plan.split)];
  return [goalLabel(plan.goal), ...split, `${days} ${days === 1 ? "day" : "days"}`, `${plan.minutes} min`, ...library].join(" · ");
}

export const EMPTY_WORKOUT = "No exercises yet";

/** "With a warm-up and cool-down", "With a warm-up", "With a cool-down", or "" when it has neither. */
/** The mobility warm-up's and cool-down's minutes each, on top of a workout's own (server `Mobility.PartSeconds`). */
export const MOBILITY_MINUTES = 3;

/** "+ 3 min warm-up · 3 min cool-down", or just the one, or "": what a workout adds to its own minutes. */
export function mobilityLine(workout: Pick<PlanWorkout, "warmUp" | "coolDown">): string {
  const parts = [workout.warmUp?.length ? `${MOBILITY_MINUTES} min warm-up` : "", workout.coolDown?.length ? `${MOBILITY_MINUTES} min cool-down` : ""].filter(Boolean);
  return parts.length ? `+ ${parts.join(" · ")}` : "";
}

/** One workout, as Update plan shows it: now and once updated. */
export interface WorkoutChange {
  name: string;
  minutesNow: number;
  minutesNew: number;
  setsNow: number;
  setsNew: number;
  /** Exercise ids it gains and loses, in the workout's order. */
  added: string[];
  removed: string[];
  /** Edited by hand, so updating makes it again. */
  edited: boolean;
}

const setsOf = (workout: PlanWorkout) => workout.exercises.reduce((total, item) => total + item.sets, 0);

/** Each of the updated plan's workouts against the one it replaces (same name, else the same place). */
export function workoutChanges(current: readonly PlanWorkout[], next: readonly PlanWorkout[]): WorkoutChange[] {
  return next.map((item, index) => {
    const was = current.find((workout) => workout.name === item.name) ?? current[index];
    const before = was?.exercises.map((exercise) => exercise.exerciseId) ?? [];
    const after = item.exercises.map((exercise) => exercise.exerciseId);
    return {
      name: item.name,
      minutesNow: was?.minutes ?? 0,
      minutesNew: item.minutes,
      setsNow: was ? setsOf(was) : 0,
      setsNew: setsOf(item),
      added: after.filter((id) => !before.includes(id)),
      removed: before.filter((id) => !after.includes(id)),
      edited: was?.edited ?? false,
    };
  });
}

/** "~40 → ~45 min · 15 → 18 sets", then "+ Lateral raise · − Curl"; or just "No change". */
export function workoutChangeLines(change: WorkoutChange, nameOf: (id: string) => string): string[] {
  const sizes = [
    change.minutesNow !== change.minutesNew ? `~${change.minutesNow} → ~${change.minutesNew} min` : "",
    change.setsNow !== change.setsNew ? `${change.setsNow} → ${change.setsNew} sets` : "",
  ].filter(Boolean).join(" · ");
  const swaps = [...change.added.map((id) => `+ ${nameOf(id)}`), ...change.removed.map((id) => `− ${nameOf(id)}`)].join(" · ");
  const lines = [sizes, swaps].filter(Boolean);
  return lines.length ? lines : ["No change"];
}

/**
 * Saving answers for your own plan keeps its workouts; fewer days drop the last ones. These are their names, or
 * none when nothing would go (or when the plan is made again anyway).
 */
export function droppedOwn(current: (Pick<Plan, "split" | "workouts"> & { source?: string }) | null, split: Split, days: number): string[] {
  // A plan from the library, a link or an import keeps all its workouts: they take turns over the days.
  if (!current || current.split !== "custom" || split !== "custom" || takenPlan(current.source)) return [];
  return current.workouts.slice(Math.max(1, days)).map((workout) => workout.name);
}

/**
 * Saving these answers makes the workouts again from scratch, so edits by hand go. Your own plan keeps its own,
 * and so does a change to only the warm-up or cool-down, or only the lighter week (`answers` against `current`'s).
 */
export function remakes(current: (Pick<Plan, "split"> & Partial<Plan>) | null, split: Split, answers?: PlanAnswers): boolean {
  if (!current || (current.split === "custom" && split === "custom")) return false;
  if (!answers || !current.workouts) return true;
  const was = answersOf(current as Plan);
  return !onlyKeptChanged(was, answers) && !onlyLighterChanged(was, answers);
}

/**
 * Only the warm-up, cool-down or priorities differ: the server keeps the workouts, edits and all, makes just the
 * warm-ups again and works out the priorities' sets and order (`PlanRules.OnlyKeptChanged`).
 */
export function onlyKeptChanged(current: PlanAnswers, next: PlanAnswers): boolean {
  return (current.warmUp !== next.warmUp || current.coolDown !== next.coolDown || !samePriorities(current.priorities, next.priorities))
    && sameWorkouts(current, next);
}

/** Only the lighter week switch differs: the server keeps the workouts as they are (`PlanRules.Unchanged`). */
export function onlyLighterChanged(current: PlanAnswers, next: PlanAnswers): boolean {
  return (current.lighterWeek ?? true) !== (next.lighterWeek ?? true)
    && current.warmUp === next.warmUp && current.coolDown === next.coolDown && samePriorities(current.priorities, next.priorities)
    && sameWorkouts(current, next);
}

function sameWorkouts(current: PlanAnswers, next: PlanAnswers): boolean {
  const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && [...a].sort().every((item, index) => item === [...b].sort()[index]);
  return current.goal === next.goal && same(current.weekdays, next.weekdays) && current.minutes === next.minutes
    && current.experience === next.experience && same(current.equipment, next.equipment) && same(current.goEasy, next.goEasy)
    && easeInFor(current) === easeInFor(next) && (current.split ?? splitFor(current.weekdays.length, current.goal)) === (next.split ?? splitFor(next.weekdays.length, next.goal));
}

/** The setup's summary of what the answers make: a title and a line under it. */
export function previewSummary(preview: PlanPreview, lighterWeek = true): { title: string; line: string } {
  const count = preview.workouts.length;
  if (preview.split === "custom") {
    return {
      title: `Your own, ${count} ${count === 1 ? "workout" : "workouts"} in turn`,
      line: "They start empty: after saving, tap each one on the Plan card to add exercises.",
    };
  }
  const exercises = Math.round(preview.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0) / Math.max(1, count));
  const sets = Math.round(preview.workouts.reduce((sum, workout) => sum + setCount(workout), 0) / Math.max(1, count));
  return {
    title: `${splitLabel(preview.split)}, ${count} ${count === 1 ? "workout" : "workouts"} in turn`,
    line: `About ${exercises} exercises and ${sets} sets each · ${preview.blockWeeks}-week blocks, lighter week ${lighterWeek ? "on" : "off"}`,
  };
}

/** "3 × 6–10", "3 × 20", "3 × 45 s", "4 × 1 km" */
export function prescription(exercise: PlanExercise): string {
  if (exercise.seconds != null) return `${exercise.sets} × ${exercise.seconds} s`;
  if (exercise.metres != null) return `${exercise.sets} × ${distanceText(exercise.metres)}`;
  if (exercise.repMin != null && exercise.repMin === exercise.repMax) return `${exercise.sets} × ${exercise.repMin}`;
  if (exercise.repMin != null && exercise.repMax != null) return `${exercise.sets} × ${exercise.repMin}–${exercise.repMax}`;
  return `${exercise.sets} sets`;
}

/** What a plan workout asks of one exercise while it's logged: the range, the hold, the reps in reserve and the rest. */
export interface PlanTarget {
  repMin: number | null;
  repMax: number | null;
  seconds: number | null;
  /** A distance to cover each set. Missing on drafts from before it was added. */
  metres?: number | null;
  /** In a plan circuit: done on the clock, so no reps in reserve. */
  circuit?: boolean;
  rir: number;
  restSeconds: number;
  /** Ease in's first weeks: load suggestions take half steps. Missing on drafts from before it was added. */
  easing?: boolean;
  /** Lighter today, whatever made it so: load suggestions keep the weight and take fewer reps. */
  lighter?: boolean;
  /** With `lighter`: the reps in reserve before it was (`UpNext.usualRir`). Missing on drafts from before it was added. */
  usualRir?: number;
  /** With `lighter`: the workout's next time in the plan (`UpNext.after`). Missing on drafts from before it was added. */
  after?: WeekEffort;
}

/** The effort a place in the plan asks for, from its week of the block alone. */
export interface WeekEffort {
  /** The reps to leave in reserve on working sets. */
  rir: number;
  /** The same before anything made it lighter: this week's own, or in the block's lighter week the week before's. */
  usualRir: number;
  /** The block's lighter week: half the sets, further from failure. */
  lighter: boolean;
  /** Ease in's first two weeks of the first block: further from failure, half load steps. */
  easing: boolean;
}

/** The plan's next workout and where it sits in the block. */
export interface UpNext extends WeekEffort {
  workout: PlanWorkout;
  /** Its place in the sequence, from 0, as the session will store it. */
  position: number;
  /** Whose turn it takes: its own, or another's (a swap). */
  turnId: string;
  /** With a swap this week: the workout's own place, which its next turn is counted from. */
  ownPosition?: number;
  /** The plan's turns before it, for its coming days. */
  turns: PlanTurns;
  /** The block, from 1. */
  block: number;
  /** The week in the block, from 1 to blockWeeks. */
  week: number;
  /** A lighter week taken early (Go lighter): a new block starts after it. */
  early: boolean;
  /** The same workout's next turn, as the plan has it: what comes of it on the day isn't known yet. */
  after: WeekEffort;
  /** The block's step weeks, when the plan grows (`weekSets`). */
  stepWeeks?: number[];
  /**
   * What a life event made of it (lib/life.ts `lifeNext`): lighter while Not 100% ("sick", weights kept) or on the
   * first workout back after resting ("rested"); shorter on a busy week, with the exercises it dropped.
   */
  life?: {
    lighter: "sick" | "rested" | null;
    busy: boolean;
    dropped: string[];
    /** Away with what's there: remade for the kit, and fitted to its minutes. */
    kit?: boolean;
    /** Sore or hurt: the joints it goes easy on. */
    joints?: string[];
    /** A run logged as a session, on the bike. */
    bike?: boolean;
    /** Back in after a Sore or hurt: these exercises are lighter (a third fewer sets, more reps in reserve). */
    eased?: string[];
    /** Lighter legs, Fix on a clash with another plan (lib/sideBySide.ts): these are lighter, the same way. */
    legs?: string[];
  };
  /** What it gives up while other plans run (lib/across.ts `acrossNext`): sets fewer, and the exercises left out. */
  across?: NextAcross;
  /** What a race made of it (lib/race.ts `raceNext`): the taper, the day before, the easy days, race week, first legs back. */
  race?: NextRace;
  /**
   * Where the plan's line stood before heavy-legs workouts left out on their coming days (lib/race.ts): its coming
   * days start there, so the left-out ones keep their places.
   */
  head?: number;
}

/**
 * Reps in reserve for a week of the block (docs/training.md, Rules): the working weeks step from 3 to 1
 * (3, 3, 2, 2, 1 in a 6-week block), and the last week is lighter at 4. Easing in, the plan's first two
 * weeks are 4, then 3.
 */
export function weekRir(week: number, blockWeeks: number, easing: boolean, lighterWeek = true): number {
  if (lighterWeek && week >= blockWeeks) return 4;
  if (easing && week <= 2) return week === 1 ? 4 : 3;
  // With no lighter week, every week of the block works: 3 down to 1 over all of them.
  const working = Math.max(1, lighterWeek ? blockWeeks - 1 : blockWeeks);
  return 3 - Math.floor(((week - 1) * 2) / Math.max(1, working - 1));
}

/** Up to place `until` of the sequence, a week was `days` workouts. */
export interface PastDays { until: number; days: number }

/** What a plan's blocks are counted from. */
export interface BlockShape {
  weekdays: readonly number[];
  blockWeeks: number;
  lighterPlaces?: readonly number[];
  blocksBefore?: number;
  pastDays?: readonly PastDays[];
}

/** What the effort of a place in the plan comes from (`effortAt`). */
export type EffortShape = BlockShape & { easeIn?: boolean; lighterWeek?: boolean };

/**
 * Where a place in the sequence sits (server `PlanRecord.BlockAt`): its block and week, from 1, and whether it's an
 * early lighter week. A week is as many workouts as the plan had days a week then: where the days changed (`pastDays`),
 * the week it was in goes on at its new length, and always has the next place. Go lighter makes a week from each of
 * `lighterPlaces` the lighter week, in the week it took over, then a new block starts. The first block counts on from
 * `blocksBefore`.
 */
export function blockAt(position: number, plan: BlockShape): { block: number; week: number; early: boolean } {
  const blockWeeks = Math.max(1, plan.blockWeeks);
  const past = plan.pastDays ?? [];
  const daysAfter = (changes: number) => Math.max(1, past[changes]?.days ?? plan.weekdays.length);
  // Days changed where a lighter week starts count for it, so the changes come first.
  const marks = [
    ...past.map((change, at) => ({ place: change.until, days: daysAfter(at + 1) })),
    ...(plan.lighterPlaces ?? []).map((place) => ({ place, days: null })),
  ].sort((a, b) => a.place - b.place);

  // The week counted so far: its first place, the one after its last, and the weeks and blocks before it.
  let days = daysAfter(0);
  let start = 0;
  let end = days;
  let weeks = 0;
  let blocks = plan.blocksBefore ?? 0;
  let early = false;
  const moveTo = (place: number) => {
    if (place < end) return;
    if (early) {
      blocks += Math.floor(weeks / blockWeeks) + 1;
      weeks = 0;
      early = false;
    } else {
      weeks += 1;
    }
    const whole = Math.floor((place - end) / days);
    weeks += whole;
    start = end + whole * days;
    end = start + days;
  };
  for (const mark of marks) {
    if (mark.place > position) break;
    moveTo(mark.place);
    if (mark.days !== null) {
      days = mark.days;
      end = Math.max(start + days, mark.place + 1);
    } else if (!early) {
      start = mark.place;
      end = start + days;
      early = true;
    }
  }
  moveTo(position);
  return { block: blocks + Math.floor(weeks / blockWeeks) + 1, week: (weeks % blockWeeks) + 1, early };
}

/** A block the plan eases into (Ease in): its first since it began, or started again. */
export const easesIn = (plan: EffortShape, block: number): boolean => !!plan.easeIn && block === (plan.blocksBefore ?? 0) + 1;

/** Whose turn it is in a plan, counting the finished workouts still `waiting` to send. */
export function turnsOf(plan: { workouts: readonly { id: string }[]; lastPosition: number | null; turns?: Plan["turns"] }, waiting: readonly PlanPlace[] = []): PlanTurns {
  const ids = plan.workouts.map((item) => item.id);
  const order = mergeOrder(ids, plan.turns?.order ?? ids);
  // An older server says only the last place: its workouts take turns from the first.
  const { last, instead } = plan.turns ?? { last: plan.lastPosition === null ? null : ids[plan.lastPosition % ids.length], instead: {} };
  // With none of its workouts left it starts again.
  const now = last !== null && order.includes(last) ? { order, lastPosition: plan.lastPosition, last, instead } : { order, lastPosition: null, last: null, instead: {} };
  return takeTurns(now, waiting);
}

/**
 * A plan's workout at each place to come, and whose turn it takes: its workouts take turns (lib/turns.ts), from the
 * first with no `turns`. This week's `swaps` put a place's partner there, while both are still to come.
 */
export function workoutsFrom<T extends { id: string }>(
  workouts: readonly T[],
  turns: PlanTurns = { order: workouts.map((item) => item.id), lastPosition: null, last: null, instead: {} },
  swaps: PlanWeekShape["swaps"] = {},
): (position: number) => { workout: T; turnId: string } {
  const byId = new Map(workouts.map((item) => [item.id, item]));
  const coming = comingTurns(turns, new Set(byId.keys()));
  return (position) => {
    const { workoutId, turnId } = coming(position);
    const partner = swaps[position];
    const swapped = partner !== undefined && partner > (turns.lastPosition ?? -1);
    return { workout: byId.get(swapped ? coming(partner).workoutId : workoutId)!, turnId };
  };
}

/** Where a workout is in its plan's sequence, as its draft keeps it. */
export const placeOf = (next: Pick<UpNext, "workout" | "position" | "turnId">): PlanPlace =>
  ({ workoutId: next.workout.id, position: next.position, ...(next.turnId === next.workout.id ? {} : { turnId: next.turnId }) });

/**
 * The next workout: the one after the latest done or skipped, counting the finished ones still waiting to
 * send, or the one at `place`, further on. A week of the block is as many plan workouts as days a week, so a missed day doesn't move it on.
 * With the lighter week off, the block's last week works like the others; Go lighter puts one in early.
 */
export function upNext(
  plan: Pick<Plan, "workouts" | "weekdays" | "blockWeeks" | "easeIn" | "lastPosition"> & Partial<Pick<Plan, "lighterWeek" | "lighterPlaces" | "blocksBefore" | "pastDays" | "turns" | "stepWeeks">>,
  waiting: readonly PlanPlace[] = [],
  place?: number,
): UpNext | null {
  if (!plan.workouts.length) return null;
  const turns = turnsOf(plan, waiting);
  const position = place ?? (turns.lastPosition ?? -1) + 1;
  const { block, week, early } = blockAt(position, plan);
  return {
    ...workoutsFrom(plan.workouts, turns)(position),
    position,
    turns,
    block,
    week,
    early,
    ...effortAt(plan, position),
    after: effortAt(plan, position + plan.workouts.length),
    ...(plan.stepWeeks ? { stepWeeks: [...plan.stepWeeks] } : {}),
  };
}

export function effortAt(plan: EffortShape, position: number): WeekEffort {
  const blockWeeks = Math.max(1, plan.blockWeeks);
  const lighterWeek = plan.lighterWeek ?? true;
  const { block, week, early } = blockAt(position, plan);
  const lighter = early || (lighterWeek && week === blockWeeks);
  const easing = easesIn(plan, block);
  return {
    rir: lighter ? 4 : weekRir(week, blockWeeks, easing, lighterWeek),
    usualRir: weekRir(lighterWeek && week === blockWeeks ? Math.max(1, week - 1) : week, blockWeeks, easing, lighterWeek),
    lighter,
    easing: !lighter && easing && week <= 2 && week < blockWeeks,
  };
}

/** Lifts dropping before a lighter week is offered early: at least this many, and this share of those judged. */
export const DROPPING_LIFTS = 2;
export const DROPPING_SHARE = 1 / 3;

/**
 * A lighter week offered early (docs/training.md, Rules → A lighter week early): the lifts dropping, when at least
 * 2 are and they're at least a third of the plan's lifts with 3 days to judge; never in the block's first 2 weeks,
 * in a lighter week, or the week before the block's own. Null otherwise. Only an offer: Go lighter takes it.
 */
export function lighterOffer(
  plan: Pick<Plan, "blockWeeks"> & Partial<Pick<Plan, "lighterWeek" | "lifts" | "kind">>,
  next: Pick<UpNext, "week" | "lighter">,
): string[] | null {
  const lifts = plan.lifts;
  if (!lifts || next.lighter || next.week <= 2 || scratchKind(plan.kind)) return null;
  if ((plan.lighterWeek ?? true) && next.week >= plan.blockWeeks - 1) return null;
  const dropping = lifts.dropping.length;
  return dropping >= DROPPING_LIFTS && dropping >= lifts.tracked * DROPPING_SHARE ? lifts.dropping : null;
}

/** "Squat and Bench press dropped two sessions running", "Squat, Bench press and Row …", more as "and 2 more". */
export function droppingLine(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : [...names];
  const list = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0] ?? "";
  return `${list} dropped two sessions running`;
}

/**
 * An exercise's working sets in a week of the block (server `Growth.SetsFor`): half in a lighter week, at least one;
 * else its sets and, when it grows, `grow` more at each step week reached, never past the peak (or its sets, if more).
 */
export function weekSets(exercise: Pick<PlanExercise, "sets" | "grow">, lighter: boolean, week = 1, stepWeeks: readonly number[] = [], numbers: TrainingNumbers = NUMBERS): number {
  if (lighter) return Math.max(1, Math.ceil(exercise.sets / 2));
  const grow = exercise.grow ?? 0;
  if (grow <= 0) return exercise.sets;
  const steps = stepWeeks.filter((step) => week >= step).length;
  return Math.min(Math.max(exercise.sets, numbers.priorities.peakMax), exercise.sets + grow * steps);
}

/** An EMOM's minutes when the plan has none for it. */
const EMOM_MINUTES = 10;

/**
 * A workout's sets in a week of the block, exercise by exercise (`weekSets`). An EMOM has a round each minute, so its
 * exercises get a set for each, whatever the plan's count or the week.
 */
export function workoutSets(exercises: readonly PlanExercise[], { lighter, week, stepWeeks = [] }: Pick<UpNext, "lighter" | "week" | "stepWeeks">): number[] {
  let lead: PlanExercise | undefined;
  return exercises.map((item) => {
    if (!item.superset) lead = item;
    return lead?.format === "emom" ? Math.max(1, lead.minutes ?? EMOM_MINUTES) : weekSets(item, lighter, week, stepWeeks);
  });
}

/** "Week 2 of 6 · 3 reps in reserve", "Week 6 of 6 · lighter week". */
export function weekLine(next: Pick<UpNext, "week" | "rir" | "lighter"> & Partial<Pick<UpNext, "early">> & { workout?: PlanWorkout }, blockWeeks: number): string {
  if (next.early) return `Week ${next.week} of ${blockWeeks} · lighter week, early`;
  if (next.lighter) return `Week ${next.week} of ${blockWeeks} · lighter week`;
  // A circuit on the clock or run intervals go by time, not reps in reserve.
  if (next.workout && conditioning(next.workout)) return `Week ${next.week} of ${blockWeeks}`;
  return `Week ${next.week} of ${blockWeeks} · ${next.rir} ${next.rir === 1 ? "rep" : "reps"} in reserve`;
}

/** A Hyrox conditioning workout: a circuit done for time, or only distances (run intervals). */
export function conditioning(workout: PlanWorkout): boolean {
  return workout.exercises.length > 0
    && (workout.exercises.some((item) => item.format === "for_time") || workout.exercises.every((item) => item.metres != null));
}

/** "EMOM 10 min", "AMRAP 8 min", "For time": a plan circuit's clock. */
export function clockLabel(exercise: Pick<PlanExercise, "format" | "minutes">): string {
  if (exercise.format === "emom") return `EMOM ${exercise.minutes ?? EMOM_MINUTES} min`;
  if (exercise.format === "amrap") return `AMRAP ${exercise.minutes ?? 12} min`;
  return exercise.format === "for_time" ? "For time" : "";
}

/** A finisher: the EMOM or AMRAP block at the end of a kettlebell plan's workout (README → Kettlebell plans). */
export function finisherOf(workout: Pick<PlanWorkout, "exercises">): { at: number; label: string } | null {
  const at = workout.exercises.findIndex((item) => item.format === "emom" || item.format === "amrap");
  return at > 0 ? { at, label: clockLabel(workout.exercises[at]) } : null;
}

/**
 * "5 exercises · 8 sets · ~30 min" for the week: a lighter week counts its halved sets and not its time; a week after
 * a step counts the sets it grew to.
 */
export function nextLine(next: UpNext): string {
  const sets = workoutSets(next.workout.exercises, next);
  return workoutLine({ ...next.workout, exercises: next.workout.exercises.map((item, index) => ({ ...item, sets: sets[index] })) }, !next.lighter);
}

/** Whether the whole workout is lighter already, whatever made it so: it never gets lighter twice. */
export const madeLighter = (next: Partial<Pick<UpNext, "lighter" | "life" | "race">>): boolean =>
  !!next.lighter || !!next.life?.lighter || next.race?.role === "back";

/** An exercise's target for this session. */
export function targetOf(exercise: PlanExercise, next: Pick<UpNext, "rir" | "usualRir"> & Partial<Pick<UpNext, "easing" | "lighter" | "life" | "race" | "after">>): PlanTarget {
  // Lighter legs (Fix on a clash with another plan) are lighter the same way.
  const eased = !!next.life?.eased?.includes(exercise.exerciseId) || !!next.life?.legs?.includes(exercise.exerciseId);
  return {
    repMin: exercise.repMin, repMax: exercise.repMax, seconds: exercise.seconds, metres: exercise.metres ?? null,
    // Back in after a Sore or hurt, the exercises it swapped are lighter, as Not 100% is.
    rir: next.rir + (eased ? NUMBERS.life.lighterRir : 0), restSeconds: exercise.restSeconds, easing: next.easing ?? false,
    ...(madeLighter(next) || eased ? { lighter: true, usualRir: next.usualRir, ...(next.after ? { after: next.after } : {}) } : {}),
    ...(exercise.superset || exercise.format ? { circuit: true } : {}),
  };
}

/**
 * The target to word next time by, once this one is done. After a lighter workout it's the plan's own for the
 * workout's next turn: a new block after its lighter week, and lighter again only when that turn is in one too. Nobody
 * knows yet what life or a race makes of that day.
 */
export function targetAfter(target: PlanTarget): PlanTarget {
  if (!target.lighter) return target;
  return { ...target, ...(target.after ?? { rir: target.usualRir ?? target.rir, lighter: false }), after: undefined };
}

/** An exercise of a plan's next workout as the day has it. */
export interface DayExercise {
  exercise: PlanExercise;
  sets: number;
  target: PlanTarget;
  part?: "warmup" | "cooldown";
  /** Done with the one before it: a superset or a circuit. */
  joined: boolean;
}

/**
 * The exercises of a plan's next workout in the order they're done, with this week's sets (`workoutSets`).
 * The warm-up's moves and the cool-down's stretches keep their sets, whatever the week.
 */
export function dayExercises(next: UpNext): DayExercise[] {
  const { warmUp, coolDown, exercises } = next.workout;
  const mobility = (list: PlanExercise[] | null | undefined, part: "warmup" | "cooldown"): DayExercise[] =>
    (list ?? []).map((exercise) => ({ exercise, sets: exercise.sets, target: targetOf(exercise, next), part, joined: false }));
  const sets = workoutSets(exercises, next);
  const main = exercises.map((exercise, index): DayExercise => ({
    exercise, sets: sets[index], target: targetOf(exercise, next), joined: index > 0 && !!exercise.superset,
  }));
  return [...mobility(warmUp, "warmup"), ...main, ...mobility(coolDown, "cooldown")];
}

/**
 * "6–10 reps · 2 in reserve", "45 s hold", "1 km". The line over a plan exercise's set table.
 * A warm-up move keeps going rather than holding, so it's just "30 s".
 */
export function targetLine(target: PlanTarget, moving = false): string {
  if (target.seconds != null) return moving ? `${target.seconds} s` : `${target.seconds} s hold`;
  if (target.metres != null) return distanceText(target.metres);
  const reps = target.repMin != null && target.repMax != null
    ? target.repMin === target.repMax ? `${target.repMin} reps` : `${target.repMin}–${target.repMax} reps`
    : "";
  return [reps, target.circuit ? "" : `${target.rir} in reserve`].filter(Boolean).join(" · ");
}

/** A coming plan workout on a projected day. */
export interface PlannedDay {
  date: string;
  workout: PlanWorkout;
  position: number;
  /** Whose turn the workout takes, when that's another's (a swap). */
  turnId?: string;
  /** Moved here from this day, just this week (Fix on a clash with another plan). */
  from?: string;
  /** Not a workout (lib/race.ts): its heavy-legs workout is left out for a race, or the race takes the run's place. */
  out?: "legs" | "race";
}

/** 0 = Monday, as the plan's weekdays. */
export function weekdayOf(date: string): number {
  return (parse(date).getDay() + 6) % 7;
}

/**
 * The coming plan workouts on your training days (docs/training.md, decision 2). The days only project
 * dates: Up next goes on the first training day from today, or from tomorrow once a plan workout is done
 * or skipped today, and the ones after it on the training days that follow. Training off-pattern moves
 * the projection, never the sequence.
 */
export function projectDays(
  plan: { workouts: readonly PlanWorkout[]; weekdays: readonly number[] },
  next: Pick<UpNext, "position"> & Partial<Pick<UpNext, "head" | "turns">>,
  today: string,
  doneToday: boolean,
  count: number,
  skip: (date: string, taken: readonly PlannedDay[], workout: PlanWorkout) => boolean | "out" | "race" = () => false,
  week: PlanWeekShape = { moves: [], swaps: {} },
  keepOut = false,
): PlannedDay[] {
  if (!plan.workouts.length || !plan.weekdays.length) return [];
  const days: PlannedDay[] = [];
  const taken: PlannedDay[] = [];
  let date = doneToday ? addDays(today, 1) : today;
  // This week's fixes (lib/sideBySide.ts): a day a workout moved from isn't a training day and the day it moved to is;
  // a swapped place does its partner's workout.
  const movedTo = (day: string) => week.moves.find((move) => move.to === day) ?? null;
  const trains = (day: string) => !!movedTo(day) || (plan.weekdays.includes(weekdayOf(day)) && !week.moves.some((move) => move.from === day));
  // Life events (lib/life.ts `skipDay`) can take days out: the plan waits, or a busy week has fewer. A long Away
  // looks further ahead. A race (lib/race.ts) can leave a heavy-legs workout out, or take a run's place: its place
  // goes, and the day isn't one of the `count` (kept, marked, with `keepOut`).
  const at = workoutsFrom(plan.workouts, next.turns, week.swaps);
  let position = next.head ?? next.position;
  for (let guard = 0; taken.length < count && guard < 7 * (count + 1) + 400; guard++, date = addDays(date, 1)) {
    if (!trains(date)) continue;
    const { workout, turnId } = at(position);
    const skipped = skip(date, taken, workout);
    if (skipped === true) continue;
    const from = movedTo(date)?.from;
    const day: PlannedDay = { date, workout, position, ...(turnId === workout.id ? {} : { turnId }), ...(from ? { from } : {}) };
    position++;
    if (skipped === "out" || skipped === "race") {
      if (keepOut) days.push({ ...day, out: skipped === "out" ? "legs" : "race" });
      continue;
    }
    days.push(day);
    taken.push(day);
  }
  return days;
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** "Today", "Tomorrow", "Mon 30 Nov". */
export function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  return DAY_FORMAT.format(parse(date));
}

/** `dayLabel` inside a line: "today", "tomorrow", "Mon 30 Nov". */
export function dayWords(date: string, today: string): string {
  return diffDays(date, today) < 2 ? dayLabel(date, today).toLowerCase() : dayLabel(date, today);
}

// A new plan before it starts (README → The plan on Train): its week, each workout's days and what to expect. The
// days are Train's own (state/sideBySide.ts `startingDays`).

/**
 * When a Cardio or Mobility plan from scratch starts, and with what: "Starts on Sunday with Long run, then on in this
 * order, week after week." A day a week or more away has its date, and a workout with no name yet is left out.
 */
export function startsLine(first: Pick<PlannedDay, "date" | "workout"> | null, today: string): string {
  if (!first) return "Then on in this order, week after week.";
  const wait = diffDays(first.date, today);
  const when = wait < 2 ? dayWords(first.date, today) : `on ${wait < 7 ? WEEKDAYS[weekdayOf(first.date)] : dayLabel(first.date, today)}`;
  const name = first.workout.name.trim();
  return `Starts ${when}${name ? ` with ${name}` : ""}, then on in this order, week after week.`;
}

/** "Mon, Thu" */
export function dayNames(days: readonly number[]): string {
  return days.map((day) => WEEKDAYS[day].slice(0, 3)).join(", ");
}

/** The workouts' time to the nearest 5, or the time asked for while they're empty (your own). */
export function eachMinutes(workouts: readonly Pick<PlanWorkout, "minutes" | "exercises">[], asked: number): number {
  const timed = workouts.filter((workout) => workout.exercises.length);
  if (!timed.length) return asked;
  return Math.round(timed.reduce((sum, workout) => sum + workout.minutes, 0) / timed.length / 5) * 5;
}

/** The Lighter week switch's caption: "Every 6th week, or sooner if several lifts drop two sessions running." */
export function lighterCaption(blockWeeks: number): string {
  return `Every ${blockWeeks}th week, or sooner if several lifts drop two sessions running.`;
}

/** How the block runs, in a line. */
export function blockNote(preview: Pick<PlanPreview, "split" | "easeIn" | "blockWeeks">, lighterWeek = true): string {
  if (preview.split === "custom") return "The workouts start empty. Once the plan starts, tap each one in your plan to add exercises.";
  const build = lighterWeek
    ? `Each week adds a little, then week ${preview.blockWeeks} is lighter so you recover.`
    : `Each week adds a little for ${preview.blockWeeks} weeks, then a new block starts.`;
  return preview.easeIn ? `The first 2 weeks ease in. ${build}` : build;
}

/** The kinds of plan Explore → Plans shows: the splits the days pick, Hyrox, and your own. */
export interface PlanKind {
  split: Split;
  /** Days a week it's made for, the least and the most. */
  minDays: number;
  maxDays: number;
  /** "1–3 days" */
  days: string;
  line: string;
  goals: string;
  /** The days its sample week uses when yours don't fit it. */
  sample: number[];
}

export const PLAN_KINDS: PlanKind[] = [
  { split: "full_body", minDays: 1, maxDays: 3, days: "1–3 days", line: "Every muscle each time, A and B in turn", goals: "Muscle · Strength · Fitness", sample: [0, 2, 4] },
  { split: "upper_lower", minDays: 4, maxDays: 4, days: "4 days", line: "Two upper days and two lower days", goals: "Muscle · Strength · Fitness", sample: [0, 1, 3, 4] },
  { split: "ppl_upper_lower", minDays: 5, maxDays: 5, days: "5 days", line: "Push, pull and legs, then upper and lower", goals: "Muscle · Strength · Fitness", sample: [0, 1, 2, 4, 5] },
  { split: "push_pull_legs", minDays: 6, maxDays: 7, days: "6–7 days", line: "Each muscle twice a week", goals: "Muscle · Strength · Fitness", sample: [0, 1, 2, 3, 4, 5] },
  { split: "hyrox", minDays: 1, maxDays: 7, days: "Any days", line: "Strength, the race's stations and runs", goals: "Hyrox", sample: [0, 2, 4] },
  { split: "custom", minDays: 1, maxDays: 7, days: "Any days", line: "Empty workouts you fill and name", goals: "Any goal", sample: [0, 2, 4] },
];

/** Your days when there are as many as the kind is made for, else its sample week. */
export function kindDays(kind: PlanKind, weekdays: number[]): number[] {
  return weekdays.length >= kind.minDays && weekdays.length <= kind.maxDays ? [...weekdays].sort((a, b) => a - b) : [...kind.sample];
}

/** Hyrox takes its own goal; the others keep yours, or Muscle when yours is Hyrox. */
export function kindGoal(kind: PlanKind, goal: PlanGoal): PlanGoal {
  if (kind.split === "hyrox") return "hyrox";
  if (kind.split === "custom") return goal;
  return goal === "hyrox" ? "muscle" : goal;
}

// Several plans at once (docs/training.md, Plan history → Several plans): one active plan per kind, all on the same
// week. Gym and Hybrid for now, the kinds the setup's answers make.

/** The order active plans are listed in, as the server lists them. */
export const PLAN_KIND_ORDER = ["gym", "hybrid", "cardio", "mobility"] as const;
export type PlanKindId = (typeof PLAN_KIND_ORDER)[number];
const KIND_NAMES: Record<PlanKindId, string> = { gym: "Gym", hybrid: "Hybrid", cardio: "Cardio", mobility: "Mobility" };

/**
 * The kind a split's plan is, as the server keeps it: Hyrox's is hybrid, every other split's is gym. Your own is the
 * kind asked for (Add a plan → Hybrid → Start from scratch), else the kind it is, else gym.
 */
export function planKindOf(split: Split, asked?: string | null): PlanKindId {
  if (split === "hyrox") return "hybrid";
  return split === "custom" && (asked === "gym" || asked === "hybrid") ? asked : "gym";
}

/** A plan's kind; from its split for a plan from an older server. */
export function kindOfPlan(plan: Pick<Plan, "split"> & { kind?: string }): PlanKindId {
  return (PLAN_KIND_ORDER as readonly string[]).includes(plan.kind ?? "") ? (plan.kind as PlanKindId) : planKindOf(plan.split);
}

export function kindName(kind: PlanKindId): string {
  return KIND_NAMES[kind];
}

/** Plans by kind, Gym first, as the server lists them. */
export function sortPlans<T extends Pick<Plan, "split"> & { kind?: string }>(plans: readonly T[]): T[] {
  return [...plans].sort((a, b) => PLAN_KIND_ORDER.indexOf(kindOfPlan(a)) - PLAN_KIND_ORDER.indexOf(kindOfPlan(b)));
}

/**
 * The plans after one is saved: it takes its own place, and another of its kind is gone (replaced, now under Past
 * plans), as is the one it started over from.
 */
export function withSaved<T extends Pick<Plan, "id" | "split"> & { kind?: string }>(plans: readonly T[], saved: T, replacing: string | null = null): T[] {
  const kind = kindOfPlan(saved);
  return sortPlans([...plans.filter((item) => item.id !== saved.id && item.id !== replacing && kindOfPlan(item) !== kind), saved]);
}

/**
 * What a new or changed plan does to the others, under the goal: "A Hybrid plan. It runs beside Upper / Lower, on
 * the same week." or "A Gym plan. It takes over from Upper / Lower, which moves to Past plans with its history."
 * Empty with no other plan.
 */
export function kindNote(split: Split, plans: readonly Plan[], editing: string | null, asked?: string | null): string {
  const kind = planKindOf(split, asked);
  const others = plans.filter((item) => item.id !== editing);
  if (!others.length) return "";
  const same = others.find((item) => kindOfPlan(item) === kind);
  const lead = `A ${kindName(kind)} plan.`;
  if (same) return `${lead} It takes over from ${planName(same)}, which moves to Past plans with its history.`;
  return `${lead} It runs beside ${others.map(planName).join(" and ")}, on the same week.`;
}

/** The other plans that stay beside one of `kind`, for marking their days in the day picker. */
export function besidePlans(kind: PlanKindId, plans: readonly Plan[], editing: string | null): Plan[] {
  return plans.filter((item) => item.id !== editing && kindOfPlan(item) !== kind);
}

/**
 * "Mon Wed Fri are Upper / Lower's." and, for days picked that another plan has: "Fri would have both: fine. With legs
 * that day, lift first, or 6 hours apart."
 */
export function sharedDaysNote(picked: readonly number[], beside: readonly Plan[]): string {
  if (!beside.length) return "";
  const short = (day: number) => WEEKDAYS[day].slice(0, 3);
  const days = (list: readonly number[]) => [...list].sort((a, b) => a - b).map(short).join(" ");
  const marked = beside.map((item) => `${days(item.weekdays)} ${item.weekdays.length === 1 ? "is" : "are"} ${planName(item)}'s`).join("; ");
  const shared = [...picked].sort((a, b) => a - b).filter((day) => beside.some((item) => item.weekdays.includes(day)));
  if (!shared.length) return `${marked}.`;
  return `${marked}. ${listed(shared.map(short))} would have both: fine. With legs that day, lift first, or ${NUMBERS.sideBySide.apartHours} hours apart.`;
}

/** The badge a plan's days wear (TrainBadge): Gym's is strength's dumbbell; the others are their own kind. */
export function planBadgeKind(kind: PlanKindId): "strength" | "hybrid" | "cardio" | "mobility" {
  return kind === "gym" ? "strength" : kind;
}

// Cardio and Mobility plans (docs/training.md → Cardio and Mobility plans): made from scratch, a name, days and a
// workout a day with a usual time. No blocks, lighter weeks or easing in: Up next counts the week instead.

export type ScratchKind = "cardio" | "mobility";

/** Cardio or Mobility: a plan made from scratch, with no blocks. */
export function scratchKind(kind: string | null | undefined): kind is ScratchKind {
  return kind === "cardio" || kind === "mobility";
}

/** The plan runs in blocks (Gym, Hybrid): weeks of a block, reps in reserve, a lighter week. */
export function hasBlocks(plan: { kind?: string | null }): boolean {
  return !scratchKind(plan.kind);
}

/**
 * The plan's week by the calendar, from 1: Monday to Sunday, the week it started being week 1. Missed days don't hold
 * it back, so it matches the 6-week reviews ("Weeks 7–12 began").
 */
export function planWeek(startDate: string, today: string): number {
  return Math.floor(Math.max(0, diffDays(today, weekStart(startDate))) / 7) + 1;
}

/** Workouts done from a plan this week, Monday to today: from the history and the ones waiting to send. Skips don't count. */
export function doneThisWeek(
  ids: ReadonlySet<string>,
  done: readonly { date: string; planWorkoutId?: string | null; status?: string }[],
  today: string,
): number {
  const monday = addDays(today, -weekdayOf(today));
  return done.filter((row) => row.planWorkoutId != null && ids.has(row.planWorkoutId) && row.status !== "skipped" && row.date >= monday && row.date <= today).length;
}

/**
 * Up next's place line: "Week 2 of 6 · 3 reps in reserve" for a plan in blocks, "Week 4" by the calendar for one
 * without. How its week is going is its line under the week (docs/training.md → Your plans this week).
 */
export function placeLine(plan: Pick<Plan, "blockWeeks" | "weekdays" | "startDate"> & { kind?: string | null }, next: UpNext, today: string): string {
  return scratchKind(plan.kind) ? `Week ${planWeek(plan.startDate, today)}` : weekLine(next, plan.blockWeeks);
}

/**
 * "Block 1 · week 2 of 6 · Upper B next" on Your plans; "Week 3 · Run next" for a plan without blocks, by the
 * calendar; "Week 3 of 9 · Run / walk next" for one that follows its weeks (lib/runWeeks.ts).
 */
export function whereLine(
  plan: Pick<Plan, "blockWeeks" | "weekdays" | "startDate"> & { kind?: string | null; weeks?: RunWeeks | null },
  next: Pick<UpNext, "block" | "week" | "position" | "workout">,
  today: string,
): string {
  if (plan.weeks) return weeksWhere(plan.weeks, next.workout.name);
  if (scratchKind(plan.kind)) return `Week ${planWeek(plan.startDate, today)} · ${next.workout.name} next`;
  return `Block ${next.block} · week ${next.week} of ${plan.blockWeeks} · ${next.workout.name} next`;
}

/**
 * Add a plan's note under What's it for: the kind's hint, then what a new plan of it does to the others, "It runs
 * beside Upper / Lower and Hyrox, on the same week." or "It takes over from Cardio, which moves to Past plans."
 */
export function addKindNote(kind: PlanKindId, plans: readonly (Pick<Plan, "split" | "name"> & { kind?: string })[]): string {
  const same = plans.find((item) => kindOfPlan(item) === kind);
  const hint = KIND_HINTS[kind];
  if (same) return `${hint} It takes over from ${planName(same)}, which moves to Past plans.`;
  if (!plans.length) return hint;
  return `${hint} It runs beside ${plans.map(planName).join(" and ")}, on the same week.`;
}

/** What each kind is for, in Add a plan. */
export const KIND_HINTS: Record<PlanKindId, string> = {
  gym: "Weights and machines.",
  hybrid: "Hyrox: stations, runs and strength.",
  cardio: "Running, cycling, swimming, rowing, sport: any mix in one plan.",
  mobility: "Stretching, yoga and mobility work.",
};

/** Name suggestions for a Cardio or Mobility workout, one tap each. */
export const SCRATCH_NAMES: Record<ScratchKind, string[]> = {
  cardio: ["Run", "Long run", "Ride", "Swim", "Row", "Walk", "Sport"],
  mobility: ["Stretch", "Yoga", "Hips", "Back", "Shoulders", "Full body"],
};

/** A new Cardio or Mobility workout's usual time. */
export const SCRATCH_MINUTES: Record<ScratchKind, number> = { cardio: 45, mobility: 20 };

/** The days a new Cardio or Mobility plan starts on: two the other plans leave free, if there are, else the first two. */
export function scratchDays(kind: ScratchKind, taken: readonly number[]): number[] {
  const order = kind === "cardio" ? [3, 6, 1, 5, 0, 2, 4] : [2, 6, 4, 0, 1, 3, 5];
  const free = order.filter((day) => !taken.includes(day));
  return (free.length >= 2 ? free : order).slice(0, 2).sort((a, b) => a - b);
}

/** A new Cardio or Mobility plan's first workouts, one a day: runs with a long run last, or full body then hips. */
export function scratchWorkouts(kind: ScratchKind, days: readonly number[]): { day: number; name: string; minutes: number }[] {
  return days.map((day, at) => {
    const last = at === days.length - 1 && days.length > 1;
    if (kind === "cardio") return { day, name: last ? "Long run" : "Run", minutes: last ? 75 : SCRATCH_MINUTES.cardio };
    return { day, name: at === 0 ? "Full body" : "Hips", minutes: SCRATCH_MINUTES.mobility };
  });
}

/** The well under the setup: "~120 min a week", from each workout's usual time. */
export function scratchTotal(workouts: readonly { minutes: number }[]): number {
  return workouts.reduce((sum, item) => sum + (Number.isFinite(item.minutes) ? item.minutes : 0), 0);
}

/** A Cardio or Mobility workout with no exercises, on Every set: Start opens it empty, to log as you go. */
export function emptyScratch(kind: string | null | undefined, workout: Pick<PlanWorkout, "exercises">): boolean {
  return scratchKind(kind) && !workout.exercises.length;
}

/** Such a workout's line: its usual time, "~45 min". */
export function usualLine(workout: Pick<PlanWorkout, "minutes" | "sessionMinutes">): string {
  return `~${workout.sessionMinutes ?? workout.minutes} min`;
}
