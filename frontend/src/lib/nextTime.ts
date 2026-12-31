// What to try next time on an exercise, from the server's "last time" (docs/training.md → Rules): the weight, or the
// reps or seconds of a move with no weight to step. The live workout asks it, and what a connected AI is told is worked
// out by it too (src/rules/nextWorkout.ts).
import type { PreviousSets } from "../api";
import type { ExerciseItem } from "./exercises";
import { loadStep, suggestLoad, suggestMore, type CountedSet, type EaseFrom, type LoadSuggestion, type LoadTarget, type LoggedSet, type MoreSuggestion } from "./progression";
import { NUMBERS } from "./trainingNumbers";

type DoneSets = readonly (LoggedSet & CountedSet)[];

/** One workout's sets of an exercise. */
interface Time { workoutId: string; date: string; sets: DoneSets }

/** What the next time goes by: the server's "last time", or what it will be after a workout (`lastAfter`). */
type LastTime = Time & Pick<PreviousSets, "back" | "start"> & { earlier?: Time | null; normal?: Time[] | null };

/**
 * What a lift eases back in from after a break (docs/training.md → Long breaks), or null. Off after "Use my usual
 * weights", unless `evenOff`. The first session back is one with no session of the lift since the break.
 */
export function easeFrom(last: LastTime | null | undefined, evenOff = false): EaseFrom | null {
  const back = last?.back;
  if (!last || !back || (back.off && !evenOff)) return null;
  return { usual: back.sets, share: back.share, days: back.days, first: last.date < back.back };
}

/** What the next time is judged from: the sets of one workout, and of the one before it. */
export interface Judged {
  sets: DoneSets;
  earlier: DoneSets | null;
  /** They're not last time's: that was a lighter workout, and these are from before it. */
  beforeLighter?: true;
}

/**
 * The workouts that count towards the next time, newest first. The ones the app made lighter don't: their fewer reps
 * were asked for, so they'd read as falling short.
 */
const normalTimes = (last: LastTime): Time[] => last.normal ?? (last.earlier ? [last, last.earlier] : [last]);

/**
 * What the next time is judged from, before it. With no workout that counts, last time does, on its own. So it does when
 * a lift eases back in after a break with only lighter ones since: the ones before it are the weight it's on its way to.
 */
export function judged(last: LastTime, evenOff = false): Judged {
  const [latest, before] = normalTimes(last);
  const from = easeFrom(last, evenOff);
  if (!latest || (from && !from.first && latest.date < last.back!.back)) return { sets: last.sets, earlier: null };
  return { sets: latest.sets, earlier: before?.sets ?? null, ...(latest.workoutId === last.workoutId ? {} : { beforeLighter: true }) };
}

/**
 * What the server's "last time" will be once a workout with these sets is in, `lighter` or not: `last` is the one it
 * was done with. What comes next after it is then worked out as the next workout will.
 */
export function lastAfter(sets: DoneSets, lighter: boolean, last: PreviousSets | null | undefined): LastTime {
  const back = last?.back;
  // Its day only has to be after the break: the first one back, at the earliest.
  const done: Time = { workoutId: "", date: back?.back ?? "", sets };
  const times = last ? normalTimes(last) : [];
  const normal = lighter ? times : [done, ...times.slice(0, 1)];
  // A try's weight still waits after a workout that was lighter for the lift.
  if (!last || !back?.ends) return { ...done, normal, back, start: lighter ? last?.start : null };
  // Easing in is over: the ones from before the break only count when no lighter workout eased it in.
  const eased = !back.off && (lighter || last.date >= back.back);
  return { ...done, normal: eased ? normal.filter((time) => time.date >= back.back) : normal };
}

/**
 * The weight to try, from the last two times that count (lib/progression.ts `suggestLoad`), eased after a break.
 * `evenOff` asks what it would be eased to after "Use my usual weights".
 */
export function loadNext(last: LastTime, item: Pick<ExerciseItem, "equipment">, target: LoadTarget, evenOff = false): LoadSuggestion | null {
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
