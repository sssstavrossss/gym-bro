// What to try next time on an exercise, from the server's "last time" (docs/training.md → Rules): the weight, or the
// reps or seconds of a move with no weight to step. The live workout asks it, and what a connected AI is told is worked
// out by it too (src/rules/nextWorkout.ts).
import type { PreviousSets } from "../api";
import type { ExerciseItem } from "./exercises";
import { loadStep, suggestLoad, suggestMore, type CountedSet, type EaseFrom, type LoadSuggestion, type LoadTarget, type LoggedSet, type MoreSuggestion } from "./progression";
import { NUMBERS } from "./trainingNumbers";

/**
 * What a lift eases back in from after a break (docs/training.md → Long breaks), or null. Off after "Use my usual
 * weights", unless `evenOff`. The first session back is one with no session of the lift since the break.
 */
export function easeFrom(last: PreviousSets | null | undefined, evenOff = false): EaseFrom | null {
  const back = last?.back;
  if (!last || !back || (back.off && !evenOff)) return null;
  return { usual: back.sets, share: back.share, days: back.days, first: last.date < back.back };
}

type DoneSets = readonly (LoggedSet & CountedSet)[];

/** What the next time is judged from: the sets of one workout, and of the one before it. */
export interface Judged {
  sets: DoneSets;
  earlier: DoneSets | null;
  /** They're not last time's: that was a lighter workout, and these are from before it. */
  beforeLighter?: true;
}

/**
 * The workouts that count towards the next time, newest first. The ones the app made lighter don't: their fewer reps
 * were asked for, so they'd read as falling short. None when a lift eases back in after a break and had only lighter
 * ones since (`doneSince`): the ones before it are the weight it's on its way back to.
 */
function normalTimes(last: PreviousSets, doneSince: boolean, evenOff = false) {
  const times = last.normal ?? (last.earlier ? [last, last.earlier] : [last]);
  const easing = doneSince && easeFrom(last, evenOff) != null;
  return times.length && easing && times[0].date < last.back!.back ? [] : times;
}

/** What the next time is judged from, before it. With no workout that counts, last time does, on its own. */
export function judged(last: PreviousSets, evenOff = false): Judged {
  const [latest, before] = normalTimes(last, !easeFrom(last, evenOff)?.first, evenOff);
  if (!latest) return { sets: last.sets, earlier: null };
  return { sets: latest.sets, earlier: before?.sets ?? null, ...(latest.workoutId === last.workoutId ? {} : { beforeLighter: true }) };
}

/** What the next time is judged from, right after a workout: its own sets, unless it was `lighter`. `last` is the time before it. */
export function judgedAfter(sets: DoneSets, lighter: boolean, last: PreviousSets | null | undefined): Judged {
  const [latest, before] = last ? normalTimes(last, lighter) : [];
  return lighter && latest ? { sets: latest.sets, earlier: before?.sets ?? null } : { sets, earlier: lighter ? null : latest?.sets ?? null };
}

/**
 * The weight to try, from the last two times that count (lib/progression.ts `suggestLoad`), eased after a break.
 * `evenOff` asks what it would be eased to after "Use my usual weights".
 */
export function loadNext(last: PreviousSets, item: Pick<ExerciseItem, "equipment">, target: LoadTarget, evenOff = false): LoadSuggestion | null {
  const { sets, earlier, beforeLighter } = judged(last, evenOff);
  const next = suggestLoad(sets, earlier, target, item.equipment, easeFrom(last, evenOff), NUMBERS, last.start);
  return next && beforeLighter ? { ...next, beforeLighter } : next;
}

/**
 * The reps or seconds to try on a body-weight move or a strength hold (a plank), from the last time that counts
 * (lib/progression.ts `suggestMore`). Null for kit with a load to step, and for cardio and stretches. `planned` is the
 * plan's range for an exercise done outside it.
 */
export function moreNext(
  { sets, beforeLighter }: Judged,
  item: Pick<ExerciseItem, "category" | "equipment" | "measure" | "mechanic">,
  target: Parameters<typeof suggestMore>[1],
  planned: Parameters<typeof suggestMore>[4] = null,
): MoreSuggestion | null {
  if (item.category !== "strength" || (item.measure === "weight_reps" && loadStep(item.equipment) != null)) return null;
  const next = suggestMore(sets, target, item.measure, item.mechanic, target ? null : planned);
  return next && beforeLighter ? { ...next, beforeLighter } : next;
}
