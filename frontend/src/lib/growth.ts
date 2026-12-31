// Plans that grow, on screen (docs/training.md → Plans that grow): a plan's sets by week, Up next's step, the plan's
// line, and Update plan's sets a week per muscle, now and once updated. The server shapes the workouts
// (Training/Priorities.cs `Growth`); this file only reads what it sent.
import type { ExerciseItem } from "./exercises";
import { setNumber } from "./format";
import { weekSets, type Plan, type PlanExercise, type PlanWorkout, type UpNext } from "./plan";
import { listed, musclesOf, pickLabel, picksOf, picksText, volumeAim, weeksText } from "./priorities";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

/**
 * A plan as the app shows it: the server keeps an exercise's sets as made and the priorities' `lean` apart (so
 * Balanced gives them back); the app shows week 1's, the two together, in `sets`. New objects: what came from the
 * server, and the offline copy of it, stay as they were.
 */
export function asShown<T extends { workouts: PlanWorkout[] }>(plan: T): T {
  return { ...plan, workouts: plan.workouts.map(shownWorkout) };
}

function shownWorkout(workout: PlanWorkout): PlanWorkout {
  if (!workout.exercises.some((item) => item.lean)) return workout;
  return { ...workout, exercises: workout.exercises.map((item) => (item.lean ? { ...item, sets: Math.max(1, item.sets + item.lean) } : item)) };
}

/** An exercise as the editor sends it: its sets as made, without the lean the server works out again. */
export function asSent(exercise: PlanExercise): PlanExercise {
  const { lean, grow: _grow, restCut, ...rest } = exercise;
  const made = restCut ? { ...rest, restSeconds: exercise.restSeconds + restCut } : rest;
  return lean ? { ...made, sets: Math.max(1, exercise.sets - lean) } : made;
}

/** An exercise a priority brought in is the person's own once they swap it, and keeps the sets it shows. */
export function asOwn(exercise: PlanExercise): PlanExercise {
  if (!exercise.added) return exercise;
  const { added: _added, lean = 0, ...own } = exercise;
  // Sets the priority added on top are still its own to work out again.
  return lean > 0 ? { ...own, lean } : own;
}

/** The step weeks of the plan's block: the server's, else the usual (weeks 3 and 5). */
export function stepWeeksOf(plan: Partial<Pick<Plan, "stepWeeks">>, numbers: TrainingNumbers = NUMBERS): number[] {
  return plan.stepWeeks ?? numbers.priorities.stepWeeks;
}

/** An exercise's sets in week 1 and after each step, a value each time it changes: [4, 5, 6]; [3] when it doesn't grow. */
export function setsByWeek(exercise: Pick<PlanExercise, "sets" | "grow">, stepWeeks: readonly number[], numbers: TrainingNumbers = NUMBERS): number[] {
  const weeks = [1, ...stepWeeks];
  const values = weeks.map((week) => weekSets(exercise, false, week, stepWeeks, numbers));
  return values.filter((value, index) => index === 0 || value !== values[index - 1]);
}

/** "4 → 5 → 6", "3 sets". */
export function setsByWeekText(exercise: PlanExercise, stepWeeks: readonly number[], numbers: TrainingNumbers = NUMBERS): string {
  const values = setsByWeek(exercise, stepWeeks, numbers);
  return values.length > 1 ? values.join(" → ") : `${values[0]} ${values[0] === 1 ? "set" : "sets"}`;
}

/** The workout's exercises that step up this block. */
export function growing(workout: PlanWorkout, stepWeeks: readonly number[]): PlanExercise[] {
  return stepWeeks.length ? workout.exercises.filter((item) => (item.grow ?? 0) > 0) : [];
}

/** "Bench Press 4 → 5 → 6 · Hammer Curl 3 → 4 → 5": a workout's growing exercises, for the plan's sheet. */
export function workoutGrowLine(workout: PlanWorkout, stepWeeks: readonly number[], nameOf: (id: string) => string, numbers: TrainingNumbers = NUMBERS): string {
  return growing(workout, stepWeeks)
    .map((item) => ({ item, values: setsByWeek(item, stepWeeks, numbers) }))
    .filter(({ values }) => values.length > 1)
    .map(({ item, values }) => `${nameOf(item.exerciseId)} ${values.join(" → ")}`)
    .join(" · ");
}

/**
 * Up next's step: "+1 set on chest and biceps" in a week that steps up (week 3 of the usual block), for the sets this
 * workout gains on last week; "" in other weeks, in a lighter week, or when nothing in it grows. On a cut (the plan's
 * `diet`, docs/training.md → Life events), a week that would have stepped up says "steps hold while you cut".
 */
export function stepLine(
  plan: Partial<Pick<Plan, "priorities" | "stepWeeks" | "diet">>,
  next: Pick<UpNext, "workout" | "week" | "lighter">,
  numbers: TrainingNumbers = NUMBERS,
): string {
  const steps = stepWeeksOf(plan, numbers);
  if (next.lighter) return "";
  if (!steps.includes(next.week)) {
    const held = plan.diet === "cut" && numbers.priorities.stepWeeks.includes(next.week) && next.workout.exercises.some((item) => (item.grow ?? 0) > 0);
    return held && picksText(plan.priorities, ["group", "muscle"]) ? "steps hold while you cut" : "";
  }
  const gained = growing(next.workout, steps)
    .reduce((sum, item) => sum + weekSets(item, false, next.week, steps, numbers) - weekSets(item, false, next.week - 1, steps, numbers), 0);
  const what = picksText(plan.priorities, ["group", "muscle"]);
  if (gained <= 0 || !what) return "";
  return `+${gained} ${gained === 1 ? "set" : "sets"} on ${what}`;
}

/** The workouts' sets in one week, for the line under Up next. */
export function weekWorkout(workout: PlanWorkout, week: number, stepWeeks: readonly number[], numbers: TrainingNumbers = NUMBERS): PlanWorkout {
  if (!growing(workout, stepWeeks).length) return workout;
  return { ...workout, exercises: workout.exercises.map((item) => ({ ...item, sets: weekSets(item, false, week, stepWeeks, numbers) })) };
}

/**
 * The plan sheet's line on what grows: "Grows chest and biceps: sets step up in weeks 3 and 5."; with an area,
 * "Leans toward upper body: more sets there, fewer elsewhere."; "" for Balanced. Growth follows the diet
 * (docs/training.md → Life events): on a cut the steps hold, when gaining there's a step more.
 */
export function growLine(plan: Partial<Pick<Plan, "priorities" | "stepWeeks" | "diet">>, numbers: TrainingNumbers = NUMBERS): string {
  const small = picksText(plan.priorities, ["group", "muscle"]);
  const area = picksText(plan.priorities, ["area"]);
  if (!small && !area) return "";
  const steps = weeksText(stepWeeksOf(plan, numbers));
  if (!small) return `Leans toward ${area}: more sets there, fewer elsewhere.`;
  const grows = area ? `Grows ${small} and leans toward ${area}` : `Grows ${small}`;
  if (plan.diet === "cut") return steps ? `${grows}: sets step up in ${steps}, then hold while you cut.` : `${grows}: sets hold while you cut, and step up again at maintenance or more.`;
  if (plan.diet === "bulk" && steps) return `${grows}: sets step up in ${steps}, a step more while you gain.`;
  return steps ? `${grows}: sets step up in ${steps}.` : `${grows}: sets hold this block, after Too much.`;
}

/** "No exercise for traps fits your equipment or time.": a priority the plan can't train, or "". */
export function unmetLine(plan: Partial<Pick<Plan, "unmet">>): string {
  const names = (plan.unmet ?? []).map((id) => pickLabel({ kind: "muscle", id }).toLowerCase());
  return names.length ? `No exercise for ${listed(names)} fits your equipment or time.` : "";
}

/** " · grows chest, biceps" after a plan's line on Your plans; "" for Balanced. */
export function growsTag(priorities: readonly string[] | null | undefined): string {
  const picks = picksOf(priorities);
  return picks.length ? ` · grows ${picks.map((pick) => pickLabel(pick).toLowerCase()).join(", ")}` : "";
}

/** Strength work counts toward a muscle's sets; runs, stretches and circuits on the clock don't (server `Counts`). */
function counts(exercise: PlanExercise, item: ExerciseItem | undefined): item is ExerciseItem {
  return !!item && exercise.format == null && exercise.metres == null && item.category !== "cardio" && item.category !== "stretching";
}

/**
 * A priority muscle's sets a week in a week of the block, as the server weighs them: a set in full where it's a main
 * muscle, half where it helps, times how often each workout comes round; "back" is the most of its muscles.
 */
export function muscleSets(
  workouts: readonly PlanWorkout[],
  daysAWeek: number,
  muscle: string,
  week: number,
  stepWeeks: readonly number[],
  find: (id: string) => ExerciseItem | undefined,
  numbers: TrainingNumbers = NUMBERS,
): number {
  if (!workouts.length) return 0;
  const perWeek = daysAWeek / workouts.length;
  const names = numbers.priorities.muscles.find((item) => item.id === muscle)?.muscles ?? [];
  const each = names.map((name) => workouts.reduce((total, workout) => total + workout.exercises.reduce((sum, exercise) => {
    const item = find(exercise.exerciseId);
    if (!counts(exercise, item)) return sum;
    const sets = weekSets(exercise, false, week, stepWeeks, numbers);
    return sum + (item.primaryMuscles.includes(name) ? sets : item.secondaryMuscles.includes(name) ? sets / 2 : 0);
  }, 0), 0) * perWeek);
  return each.length ? Math.max(...each) : 0;
}

/** One row of Update plan's sets a week: a muscle (or an area, and the rest), now and once updated. */
export interface VolumeRow {
  label: string;
  now: string;
  next: string;
}

/** A plan's workouts, its days a week and its block's step weeks, for `volumeRows`. */
export interface VolumeSide {
  workouts: readonly PlanWorkout[];
  days: number;
  stepWeeks: readonly number[];
}

/** "9", or "9 → 11.5" from week 1 to the last step. */
function span(first: number, last: number): string {
  return setNumber(first) === setNumber(last) ? setNumber(first) : `${setNumber(first)} → ${setNumber(last)}`;
}

/**
 * Update plan's sets a week: each grown muscle (a group's one by one), and for an area its muscles and the rest on
 * average, from week 1 to the block's last step, in the plan now and as it would be.
 */
export function volumeRows(
  now: VolumeSide,
  next: VolumeSide,
  priorities: readonly string[],
  find: (id: string) => ExerciseItem | undefined,
  numbers: TrainingNumbers = NUMBERS,
): VolumeRow[] {
  const at = (side: VolumeSide, muscle: string) => {
    const last = side.stepWeeks.length ? Math.max(...side.stepWeeks) : 1;
    return [muscleSets(side.workouts, side.days, muscle, 1, side.stepWeeks, find, numbers), muscleSets(side.workouts, side.days, muscle, last, side.stepWeeks, find, numbers)];
  };
  const average = (side: typeof now, muscles: readonly string[]) => {
    const values = muscles.map((muscle) => at(side, muscle));
    const mean = (index: number) => values.reduce((sum, value) => sum + value[index], 0) / Math.max(1, values.length);
    return [mean(0), mean(1)];
  };
  const rows: VolumeRow[] = [];
  const picks = picksOf(priorities, numbers);
  const area = picks.find((pick) => pick.kind === "area");
  const seen = new Set<string>();
  for (const pick of picks.filter((item) => item.kind !== "area")) {
    for (const muscle of musclesOf(pick, numbers)) {
      if (seen.has(muscle)) continue;
      seen.add(muscle);
      const [a, b] = at(now, muscle);
      const [c, d] = at(next, muscle);
      rows.push({ label: pickLabel({ kind: "muscle", id: muscle }), now: span(a, b), next: span(c, d) });
    }
  }
  if (area) {
    const inside = musclesOf(area, numbers).filter((muscle) => !seen.has(muscle));
    const rest = numbers.priorities.muscles.map((item) => item.id).filter((muscle) => !musclesOf(area, numbers).includes(muscle) && !seen.has(muscle));
    for (const [label, muscles] of [[`${pickLabel(area)}, each`, inside], ["The rest, each", rest]] as const) {
      if (!muscles.length) continue;
      const [a, b] = average(now, muscles);
      const [c, d] = average(next, muscles);
      rows.push({ label, now: span(a, b), next: span(c, d) });
    }
  }
  return rows;
}

/** "From week 1 to the last step. Your range is 10–14 a week.", under Update plan's sets a week. */
export function aimLine(experience: string | null | undefined): string {
  const aim = volumeAim(experience);
  return `From week 1 to the last step. Your range is ${aim.low}–${aim.high} a week.`;
}

/**
 * The exercises whose sets change between a workout now and once updated, in its order: "Bench Press 3 → 4 · Triceps
 * Pushdown 3 → 2 · 2 more" (week 1's; the steps have their own line). "" when none.
 */
export function setChangesLine(was: PlanWorkout | undefined, now: PlanWorkout, nameOf: (id: string) => string, most = 3): string {
  if (!was) return "";
  const changed = now.exercises.flatMap((item) => {
    const before = was.exercises.find((other) => other.exerciseId === item.exerciseId);
    return before && before.sets !== item.sets ? [`${nameOf(item.exerciseId)} ${before.sets} → ${item.sets}`] : [];
  });
  const shown = changed.length > most ? [...changed.slice(0, most - 1), `${changed.length - most + 1} more`] : changed;
  return shown.join(" · ");
}
