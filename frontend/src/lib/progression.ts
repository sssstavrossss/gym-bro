// Load suggestions: double progression with reps in reserve (docs/training.md → Rules). Fixed rules, no AI.
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

/** A logged set, as far as the rules need it. */
export interface LoggedSet {
  type: "warmup" | "working" | "drop";
  kg: number | null;
  reps: number | null;
  rir: number | null;
}

/** What the exercise aims for: a plan's target, or a range for a free workout (no effort target). */
export interface LoadTarget {
  repMin: number;
  repMax: number;
  /** Reps in reserve to stay at or above; null takes any effort. */
  rir: number | null;
  /** The plan's first weeks of Ease in: half steps. */
  easing: boolean;
  /** A lighter workout, whatever makes it one: the same weight, stopping further from failure. */
  lighter?: boolean;
  /** With `lighter`: the reps in reserve the plan has without it, for last time's sets that don't say. */
  usualRir?: number;
}

/** "ease" is easing off after falling short; "back" is easing back in after a break; "start" is a try's first weight. */
export type SuggestionKind = "up" | "hold" | "ease" | "lighter" | "back" | "start";

/** The weight something tried for a stuck lift starts at (api `PreviousSets.start`), until it's been done. */
export interface TryStart { kg: number; kind: string }

/** What a lift eases back in from after a break (api `PreviousSets.back`), as far as the rules need it. */
export interface EaseFrom {
  /** The lift's sets the last time before the break: its usual weight. */
  usual: readonly LoggedSet[];
  /** The share of the usual weight the first session back starts at. */
  share: number;
  /** How long the break was, in days. */
  days: number;
  /** No session of this lift since the break: this is the first one back. */
  first: boolean;
}

export interface LoadSuggestion {
  kind: SuggestionKind;
  /** The weight to use on working sets. */
  kg: number;
  /** The change from last time, in kg (0 for hold). */
  change: number;
  /**
   * The reps to aim for on each working set, in order: last time's sets at that weight, worked out again for the new
   * weight and effort. A set past the last one takes the last.
   */
  reps: number[];
  /** Hold: whether any set is asked for more reps than last time. */
  more: boolean;
  /** The weight last time, for the line. */
  lastKg: number;
  /** Set while easing back in after a break: the usual weight it's heading back to, and the break's length. */
  back?: { usualKg: number; days: number; first: boolean };
  /** Set on a try's first time: which try. */
  start?: string;
  /** Last time was a lighter workout, so it's worked out from the last one that wasn't (lib/nextTime.ts). */
  beforeLighter?: true;
}

/** Equipment with a load that steps, and its smallest step in kg (a pair of 1.25 plates, the next dumbbell, the next bell). */
const STEPS: Record<string, number> = {
  barbell: 2.5,
  "ez-bar": 2.5,
  cable: 2.5,
  machine: 2.5,
  other: 2.5,
  dumbbell: 2,
  kettlebell: 4,
};

/** Kit that can take a half step: microplates on a bar, the half plate on a stack. Dumbbells and bells come in fixed sizes. */
const HALVES = new Set(["barbell", "ez-bar", "cable", "machine", "other"]);

/** The smallest load step for the kit, or null when the load doesn't step (body weight, bands, balls). */
export function loadStep(equipment: string | null | undefined): number | null {
  return STEPS[equipment ?? ""] ?? null;
}

type Range = { repMin: number; repMax: number };

/** Compounds aim for 6–10 reps, isolation for 10–15 (docs/training.md → Rules). */
export function defaultRange(mechanic: string | null | undefined): Range {
  return mechanic === "compound" ? { repMin: 6, repMax: 10 } : { repMin: 10, repMax: 15 };
}

/** The ranges a free workout can settle on, by the reps done. Each top is the next one's bottom. */
const RANGES: readonly Range[] = [
  { repMin: 3, repMax: 6 },
  { repMin: 6, repMax: 10 },
  { repMin: 10, repMax: 15 },
  { repMin: 15, repMax: 20 },
  { repMin: 20, repMax: 30 },
];

/**
 * The range for reps done: `usual` when they're in it, else the first range that holds them. At a top that is also
 * the next range's bottom, the lower range wins, so reaching the top steps the weight up rather than moving the range.
 */
export function rangeFor(reps: number, usual: Range): Range {
  if (reps >= usual.repMin && reps <= usual.repMax) return usual;
  return RANGES.find((range) => reps <= range.repMax) ?? RANGES[RANGES.length - 1];
}

/**
 * The rep range and effort an exercise progresses against. Null for anything not weight × reps, and for a plan's
 * timed hold.
 * - In a plan workout: the plan's target.
 * - In a free workout: the plan's range for the same exercise when the plan has it (`planned`), else the range last
 *   time's reps were in (the middle set of the ones judged), else the default for the kind of lift. No effort target.
 */
export function loadTargetOf(
  target: { repMin: number | null; repMax: number | null; seconds: number | null; rir: number; easing?: boolean; lighter?: boolean; usualRir?: number } | null | undefined,
  measure: string,
  mechanic: string | null | undefined,
  last?: readonly LoggedSet[] | null,
  planned?: { repMin: number | null; repMax: number | null } | null,
): LoadTarget | null {
  if (measure !== "weight_reps" || target?.seconds != null) return null;
  if (target?.repMin != null && target.repMax != null) {
    return { repMin: target.repMin, repMax: target.repMax, rir: target.rir, easing: !!target.easing, ...(target.lighter ? { lighter: true, usualRir: target.usualRir } : {}) };
  }
  const free = { rir: null, easing: false };
  if (planned?.repMin != null && planned.repMax != null && planned.repMin < planned.repMax) return { repMin: planned.repMin, repMax: planned.repMax, ...free };
  const usual = defaultRange(mechanic);
  const judged = last ? judgedSets(last) : null;
  if (!judged) return { ...usual, ...free };
  const reps = judged.sets.map((set) => set.reps).sort((a, b) => a - b);
  return { ...rangeFor(reps[Math.floor((reps.length - 1) / 2)], usual), ...free };
}

type Row = { kg: number; reps: number; rir: number | null };

/** Working sets with a weight and reps. */
function working(sets: readonly LoggedSet[]): Row[] {
  return sets.flatMap((set) => (set.type === "working" && set.kg != null && set.kg > 0 && set.reps != null && set.reps > 0 ? [{ kg: set.kg, reps: set.reps, rir: set.rir }] : []));
}

/** Past this many reps the estimate drifts (lib/records.ts MAX_REPS). */
const SCORE_REPS = 20;

/** Epley with reps in reserve, kg × (1 + (reps + RIR) / 30); no RIR counts as `assumed`. */
function estimatedMax(row: Row, assumed: number): number {
  return row.kg * (1 + (Math.min(row.reps, SCORE_REPS) + Math.max(0, row.rir ?? assumed)) / 30);
}

/**
 * The weight to judge: the one of the set with the best estimated max (the heavier one on a tie), and the sets done
 * at it. So a heavy single before the real work, or a heavier set that fell apart, doesn't set the weight.
 */
function judgedSets(sets: readonly LoggedSet[]): { kg: number; sets: Row[] } | null {
  const rows = working(sets);
  if (!rows.length) return null;
  let best = rows[0];
  for (const row of rows) {
    const score = estimatedMax(row, 0);
    const bestScore = estimatedMax(best, 0);
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && row.kg > best.kg)) best = row;
  }
  return { kg: best.kg, sets: rows.filter((row) => row.kg === best.kg) };
}

/** The reps at `kg` that leave `rir` in reserve, from a set done: Epley turned round. */
function repsAt(row: Row, assumed: number, kg: number, rir: number): number {
  return Math.floor(30 * (estimatedMax(row, assumed) / kg - 1) - rir + 1e-6);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** To the nearest 0.25 kg, the finest a set is saved to. */
const quarter = (kg: number) => Math.round(kg * 4) / 4;

/** Reps in reserve left on every set with room to spare: two over the target (2 in a free workout). */
const SPARE = 2;

/**
 * The next session's weight and reps from the last one (and the one before). The sets judged are those at the weight
 * of last time's best set by estimated max.
 * - Every set reached the top of the range, at or under the target effort: one step up. Two steps when every set
 *   left 2 more in reserve than the target (2 in a free workout) and two steps stay within 10%.
 * - More than half the sets missed the bottom of the range for the second time running, at this weight or more,
 *   and the best set's estimated max didn't go up: about 10% down. One tired last set isn't falling short.
 * - A lighter workout: the same weight, with the reps that leave its reps in reserve.
 * - Otherwise the same weight, and a rep more on each set below the top, unless it was all-out (RIR 0).
 * Reps come from each set's estimated max at the new weight and effort, inside the range, so a step up from 80 × 12
 * suggests about 10, not the bottom of the range. The step is the kit's smallest; on a bar or a stack it's halved
 * when easing in, or when it would be more than 10%. Null when there's nothing to go on: no weighted working sets
 * last time, or kit that doesn't step.
 *
 * After a break (`back`, docs/training.md → Long breaks) the lift eases back in: see `easeBack`. A lighter workout keeps
 * its weights, except the lift's first time back: its old weight is no lighter workout then.
 * The first time after a try for a stuck lift (`start`), the weight is the try's: see `tryStart`. A break wins, and in
 * a lighter workout it waits for the next one.
 */
export function suggestLoad(
  last: readonly LoggedSet[],
  earlier: readonly LoggedSet[] | null,
  target: LoadTarget,
  equipment: string | null | undefined,
  back?: EaseFrom | null,
  numbers: TrainingNumbers = NUMBERS,
  start?: TryStart | null,
): LoadSuggestion | null {
  const normal = progress(last, earlier, target, equipment);
  if (!normal || (target.lighter && !back?.first)) return normal;
  if (back) return easeBack(normal, last, back, target, equipment, numbers) ?? normal;
  return start ? tryStart(normal, last, start, target) : normal;
}

/** The try's weight, with the reps that leave the target's effort at it, from last time's best sets. */
function tryStart(normal: LoadSuggestion, last: readonly LoggedSet[], start: TryStart, target: LoadTarget): LoadSuggestion {
  const top = judgedSets(last)!;
  const assumed = target.rir ?? 2;
  const reps = top.sets.map((row) => clamp(repsAt(row, assumed, start.kg, target.rir ?? row.rir ?? assumed), target.repMin, target.repMax));
  return { kind: "start", kg: start.kg, change: quarter(start.kg - normal.lastKg), reps, more: false, lastKg: normal.lastKg, start: start.kind };
}

/**
 * Easing back in after a break, from the usual weight (the lift's best sets the last time before it):
 * - The first session back: the break's share of the usual weight, to the nearest step (at least a step under it),
 *   for the reps done at the usual weight.
 * - After that, a good session (one that would step up) closes part of the gap left (`closeShare`), or steps up as
 *   usual when that's further. Short of the top, it holds as usual.
 * Null when there's nothing to ease: back at the usual weight, or nothing weighed to go on.
 */
function easeBack(
  normal: LoadSuggestion,
  last: readonly LoggedSet[],
  back: EaseFrom,
  target: LoadTarget,
  equipment: string | null | undefined,
  numbers: TrainingNumbers,
): LoadSuggestion | null {
  const step = loadStep(equipment);
  const usual = judgedSets(back.usual);
  if (step == null || !usual) return null;
  const info = { usualKg: usual.kg, days: back.days, first: back.first };
  const toStep = (kg: number) => quarter(Math.round(kg / step) * step);
  if (back.first) {
    let to = toStep(usual.kg * back.share);
    if (to >= usual.kg) to = quarter(usual.kg - step);
    if (to <= 0) return null;
    const reps = usual.sets.map((row) => clamp(row.reps, target.repMin, target.repMax));
    return { kind: "back", kg: to, change: quarter(to - normal.lastKg), reps, more: false, lastKg: normal.lastKg, back: info };
  }
  if (normal.kind !== "up" || normal.kg >= usual.kg) return null;
  const to = Math.min(usual.kg, toStep(normal.lastKg + (usual.kg - normal.lastKg) * numbers.easeBack.closeShare));
  if (to <= normal.kg) return { ...normal, back: info };
  const top = judgedSets(last);
  if (!top) return null;
  const assumed = target.rir ?? 2;
  const reps = top.sets.map((row) => clamp(repsAt(row, assumed, to, target.rir ?? row.rir ?? assumed), target.repMin, target.repMax));
  return { kind: "back", kg: to, change: quarter(to - normal.lastKg), reps, more: false, lastKg: normal.lastKg, back: info };
}

/** The usual rules, before any easing back in (`suggestLoad`). */
function progress(
  last: readonly LoggedSet[],
  earlier: readonly LoggedSet[] | null,
  target: LoadTarget,
  equipment: string | null | undefined,
): LoadSuggestion | null {
  const step = loadStep(equipment);
  const top = judgedSets(last);
  if (step == null || !top) return null;
  const kg = top.kg;
  // A set with no RIR is taken as on target, on a lighter day the target without it; one in a free workout as 2 short
  // of failure.
  const assumed = target.lighter ? target.usualRir ?? 1 : target.rir ?? 2;
  // The effort to aim for: the target's, or in a free workout the same as last time.
  const aim = (row: Row) => target.rir ?? row.rir ?? assumed;
  const at = (to: number, low: number) => top.sets.map((row) => clamp(repsAt(row, assumed, to, aim(row)), low, target.repMax));

  if (target.lighter) {
    return { kind: "lighter", kg, change: 0, reps: top.sets.map((row) => clamp(repsAt(row, assumed, kg, target.rir ?? 4), 1, Math.min(row.reps, target.repMax))), more: false, lastKg: kg };
  }

  const halves = HALVES.has(equipment ?? "");
  const one = halves && (target.easing || step > kg * 0.1) ? step / 2 : step;
  const reachedTop = top.sets.every((row) => row.reps >= target.repMax && (target.rir == null || row.rir == null || row.rir >= target.rir));
  if (reachedTop) {
    const spare = !target.easing && top.sets.every((row) => row.rir != null && row.rir >= (target.rir ?? SPARE) + SPARE);
    const up = spare && one * 2 <= kg * 0.1 ? one * 2 : one;
    const to = quarter(kg + up);
    return { kind: "up", kg: to, change: up, reps: at(to, target.repMin), more: false, lastKg: kg };
  }

  const before = earlier ? judgedSets(earlier) : null;
  const missed = (sets: Row[]) => sets.filter((row) => row.reps < target.repMin).length * 2 > sets.length;
  const best = (sets: Row[]) => Math.max(...sets.map((row) => estimatedMax(row, assumed)));
  if (missed(top.sets) && before && before.kg >= kg && missed(before.sets) && best(top.sets) <= best(before.sets)) {
    const down = Math.max(step, Math.round((kg * 0.1) / step) * step);
    const to = quarter(kg - down);
    // Sets that fell short were likely all-out: a set with no RIR counts as 0 here.
    const reps = top.sets.map((row) => clamp(repsAt(row, 0, to, target.rir ?? row.rir ?? 0), target.repMin, target.repMax));
    if (to > 0) return { kind: "ease", kg: to, change: -down, reps, more: false, lastKg: kg };
  }

  const reps = top.sets.map((row) => {
    if (row.reps >= target.repMax || row.rir === 0) return row.reps;
    return Math.min(target.repMax, Math.max(row.reps + 1, repsAt(row, assumed, kg, aim(row))));
  });
  return { kind: "hold", kg, change: 0, reps, more: reps.some((value, index) => value > top.sets[index].reps), lastKg: kg };
}

/** Working set `index`'s value from a suggestion's per-set list (0 is the first working set); past the end, the last. */
export function perSet(values: readonly number[] | undefined, index: number): number | null {
  return values?.length ? values[Math.min(index, values.length - 1)] : null;
}

/** A per-set list for today's working sets: cut short, or its last value again. All of it when there are none. */
function forSets(values: readonly number[], sets: number): readonly number[] {
  return sets > 0 ? Array.from({ length: sets }, (_, index) => perSet(values, index)!) : values;
}

const kgText = (kg: number) => `${Number(kg.toFixed(2))} kg`;

/** "9 reps a set" when they're all the same, else "10, 9, 9 reps". */
function repsText(reps: readonly number[]): string {
  return reps.every((value) => value === reps[0]) ? `${reps[0]} ${reps[0] === 1 ? "rep" : "reps"} a set` : `${reps.join(", ")} reps`;
}

/** A break's length: "3 weeks", "2 months", "a year". */
export function awayText(days: number): string {
  if (days < 60) return `${Math.floor(days / 7)} weeks`;
  if (days < 365) return `${Math.floor(days / 30)} months`;
  const years = Math.floor(days / 365);
  return years === 1 ? "a year" : `${years} years`;
}

/**
 * The small icon before a load suggestion's line: a sprout easing back in after a break, a climb for a step up, and
 * a feather for lighter (easing off, or a lighter workout). None when it holds.
 */
export function adviceIcon(kind: string, eased: boolean, change = 0): string | null {
  if (eased) return "sprout";
  if (kind === "up" || (kind === "start" && change > 0)) return "climb";
  if (kind === "ease" || kind === "lighter" || (kind === "start" && change < 0)) return "feather";
  return null;
}

/** When the sets it's worked out from were done. */
const doneWhen = ({ beforeLighter }: { beforeLighter?: true }) => (beforeLighter ? "in your last normal workout" : "last time");

/**
 * The line under an exercise's target, for its `sets` working sets today: "Try 62.5 kg for 8 reps a set, up 2.5: every
 * set reached 10 last time".
 */
export function suggestionLine(
  suggestion: LoadSuggestion,
  target: Pick<LoadTarget, "repMax"> & Partial<Pick<LoadTarget, "repMin">>,
  sets = 0,
): string {
  const reps = repsText(forSets(suggestion.reps, sets));
  switch (suggestion.kind) {
    case "start": {
      const at = `${kgText(suggestion.kg)} for ${reps}`;
      if (suggestion.start === "easier") return `Starting lighter to climb again: ${at}`;
      const range = target.repMin == null ? "other reps" : `${target.repMin}–${target.repMax} reps`;
      if (suggestion.start === "reps" && suggestion.change) return `${suggestion.change > 0 ? "More" : "Less"} weight for ${range}: ${at}`;
      return `Starting where you were with this one: ${at}`;
    }
    case "up":
      return `Try ${kgText(suggestion.kg)} for ${reps}, up ${Number(suggestion.change.toFixed(2))}: every set reached ${target.repMax} ${doneWhen(suggestion)}`;
    case "ease":
      return `Try ${kgText(suggestion.kg)}, down ${Number((-suggestion.change).toFixed(2))}: short of the range twice`;
    case "lighter":
      return `Lighter today: stay at ${kgText(suggestion.kg)} for ${reps}`;
    case "back":
      return suggestion.back?.first
        ? `Easing in after ${awayText(suggestion.back.days)}: ${kgText(suggestion.kg)} for ${reps}, back to ${kgText(suggestion.back.usualKg)} over a few workouts`
        : `Easing in: ${kgText(suggestion.kg)} for ${reps}, on the way back to ${kgText(suggestion.back?.usualKg ?? suggestion.kg)}`;
    case "hold":
      return suggestion.more
        ? `Stay at ${kgText(suggestion.kg)} and aim for ${reps}`
        : `Stay at ${kgText(suggestion.kg)} until every set reaches ${target.repMax}`;
  }
}

/** A set of a body-weight move or a hold, as far as the rules need it. */
export interface CountedSet {
  type: "warmup" | "working" | "drop";
  reps: number | null;
  seconds: number | null;
  rir: number | null;
}

export type MoreKind = "more" | "top" | "hold" | "lighter";

/** What a body-weight move or a hold aims for next: reps or seconds, set by set, up to a top. */
export interface MoreSuggestion {
  kind: MoreKind;
  /** Reps to aim for on each working set, in order (a body-weight move). */
  reps?: number[];
  /** Seconds to hold on each working set, in order (a plank). */
  seconds?: number[];
  /** What each of those sets had last time. */
  last: number[];
  /** The top of the range, or the longest hold worth timing. */
  top: number;
  /** As a load suggestion's. */
  beforeLighter?: true;
}

/** Body-weight moves aim for 8–15 reps (a compound) or 10–20 (isolation), as a plan's do. */
export function bodyRange(mechanic: string | null | undefined): Range {
  return mechanic === "compound" ? { repMin: 8, repMax: 15 } : { repMin: 10, repMax: 20 };
}

/** A hold grows 5 s at a time, up to 90 s; past that a harder version does more than a longer hold. */
export const HOLD_STEP = 5;
export const HOLD_TOP = 90;

/**
 * Next time's reps or seconds for a move with no load to step: a body-weight move (reps), or a hold (time).
 * - Reps: the plan's range, else as for a free workout's weights (`loadTargetOf`) with 8–15 or 10–20 as the usual.
 *   A rep more on each set under the top, unless it was all-out (RIR 0). Every set at the top: "top", time to add
 *   weight or a harder version. A lighter workout takes 3 off, at least 1.
 * - Seconds: 5 s more on each set, up to 90 s (or the plan's hold, if longer). Every set there: "top".
 * Null with nothing to go on, a set number of reps (a circuit's 20 wall balls), a circuit, or a lighter workout's hold.
 */
export function suggestMore(
  last: readonly CountedSet[],
  target: { repMin: number | null; repMax: number | null; seconds: number | null; circuit?: boolean; lighter?: boolean } | null | undefined,
  measure: string,
  mechanic: string | null | undefined,
  planned?: { repMin: number | null; repMax: number | null } | null,
): MoreSuggestion | null {
  if (target?.circuit) return null;
  const sets = last.filter((set) => set.type === "working");
  if (measure === "time") {
    const held = sets.flatMap((set) => (set.seconds != null && set.seconds > 0 ? [set.seconds] : []));
    if (!held.length || target?.lighter) return null;
    const top = Math.max(HOLD_TOP, target?.seconds ?? 0);
    if (held.every((value) => value >= top)) return { kind: "top", seconds: held, last: held, top };
    return { kind: "more", seconds: held.map((value) => (value >= top ? value : Math.min(top, value + HOLD_STEP))), last: held, top };
  }
  if (measure !== "reps" && measure !== "weight_reps") return null;
  const rows = sets.flatMap((set) => (set.reps != null && set.reps > 0 ? [{ reps: set.reps, rir: set.rir }] : []));
  if (!rows.length) return null;
  if (target?.repMin != null && target.repMin === target.repMax) return null;
  const range = target?.repMin != null && target.repMax != null
    ? { repMin: target.repMin, repMax: target.repMax }
    : planned?.repMin != null && planned.repMax != null && planned.repMin < planned.repMax
      ? { repMin: planned.repMin, repMax: planned.repMax }
      : rangeFor([...rows].map((row) => row.reps).sort((a, b) => a - b)[Math.floor((rows.length - 1) / 2)], bodyRange(mechanic));
  const top = range.repMax;
  const did = rows.map((row) => row.reps);
  if (target?.lighter) return { kind: "lighter", reps: did.map((value) => Math.max(1, value - 3)), last: did, top };
  if (did.every((value) => value >= top)) return { kind: "top", reps: did, last: did, top };
  const reps = rows.map((row) => (row.reps >= top || row.rir === 0 ? row.reps : row.reps + 1));
  return { kind: reps.some((value, index) => value > did[index]) ? "more" : "hold", reps, last: did, top };
}

/** "50 s a set" when they're all the same, else "50, 45, 45 s". */
function secondsText(seconds: readonly number[]): string {
  return seconds.every((value) => value === seconds[0]) ? `${seconds[0]} s a set` : `${seconds.join(", ")} s`;
}

/** The line in an exercise's menu for a body-weight move or a hold, for its `sets` working sets today. */
export function moreLine(suggestion: MoreSuggestion, sets = 0): string {
  const aims = forSets(suggestion.seconds ?? suggestion.reps ?? [], sets);
  // With fewer sets today, the ones left can be the ones that had nothing to add.
  const added = Math.max(...aims.map((value, index) => value - perSet(suggestion.last, index)!));
  if (suggestion.seconds) {
    return suggestion.kind === "top"
      ? `Every set held ${suggestion.top} s: try a harder version`
      : `Hold ${secondsText(aims)}, ${added > 0 ? `${added} s more than` : "as"} ${doneWhen(suggestion)}`;
  }
  const reps = repsText(aims);
  switch (suggestion.kind) {
    case "top":
      return `Every set reached ${suggestion.top}: add weight or try a harder version`;
    case "lighter":
      return `Lighter today: ${reps}`;
    case "more":
      return `Aim for ${reps}, ${added > 0 ? "a rep more than" : "as"} ${doneWhen(suggestion)}`;
    case "hold":
      return `Same reps until every set reaches ${suggestion.top}`;
  }
}

/** Said the first time an exercise is done, when there is nothing to suggest from. */
export const FIRST_TIME_LINE = "First time: pick a weight that leaves about 3 reps";
