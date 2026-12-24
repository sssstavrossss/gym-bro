// "What your log says" on a stuck lift's sheet (docs/training.md → Stuck lifts): what the training numbers show for the
// weeks since its line stopped. A row only when there is something to say; `tag` is what stands out, "" when it's fine,
// null when there's nothing to hold it against.
import type { TrainingNumbersResponse } from "../api";
import type { Aim } from "./behind";
import { addDays, diffDays } from "./dates";
import { muscleLabel } from "./exercises";
import { formatDecimal } from "./format";
import { lightStarts, type Read } from "./plateau";
import { NUMBERS, weekStart, type TrainingNumbers } from "./trainingNumbers";

export interface Check { id: "trained" | "light" | "effort" | "sets" | "weight" | "food"; name: string; text: string; tag: string | null }

export interface CheckFacts {
  answer: TrainingNumbersResponse;
  id: string;
  read: Read;
  /** The weeks your usual is worked out over (state/behind.ts `behindCounted`), and the weekly aim. */
  counted: readonly string[];
  aim: Aim;
  /** The plan has lighter weeks switched off. */
  lighterOff: boolean;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const span = (values: readonly number[]) => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high ? `${low}` : `${low}–${high}`;
};
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const kgText = (kg: number) => `${Number(kg.toFixed(2))} kg`;
const pointsOf = (answer: TrainingNumbersResponse, id: string) => answer.lifts.find((lift) => lift.exerciseId === id)?.points ?? [];

/** Whole weeks since the last light week ended, or since the lift's first day with none at all; null until it's long enough to say. */
export function weeksWithoutLight(answer: TrainingNumbersResponse, id: string, numbers: TrainingNumbers = NUMBERS): number | null {
  const light = lightStarts(answer, numbers).at(-1);
  const from = light ? addDays(light, 7) : pointsOf(answer, id)[0]?.date;
  const weeks = from ? Math.floor(diffDays(answer.to, from) / 7) : 0;
  return weeks >= numbers.plateau.lightWeeks ? weeks : null;
}

function lightCheck(facts: CheckFacts, numbers: TrainingNumbers): Check | null {
  const { answer, read, id } = facts;
  const row = { id: "light" as const, name: "Light weeks" };
  const count = lightStarts(answer, numbers).filter((start) => start > read.since && start <= answer.to).length;
  if (count) return { ...row, text: `${count} in that time, not counted`, tag: "" };
  const without = weeksWithoutLight(answer, id, numbers);
  if (read.kind !== "slip" || without == null) return null;
  return { ...row, text: facts.lighterOff ? `Off in your plan, ${without} weeks without` : `None in ${without} weeks`, tag: "none" };
}

/** Each day's reps in reserve against what the plan asked for that day, as a block asks for fewer each week. */
function effortCheck({ answer, id, read }: CheckFacts): Check | null {
  const days = pointsOf(answer, id).flatMap(({ date, light, rir, planRir }) => (date >= read.since && !light && rir != null ? [{ rir, planRir }] : []));
  const planned = days.flatMap(({ rir, planRir }) => (planRir != null ? [{ rir, planRir }] : []));
  const shown = planned.length ? planned : days;
  if (!shown.length) return null;
  const average = Math.round(mean(shown.map((item) => item.rir)) * 10) / 10;
  const left = `${formatDecimal(average, average % 1 ? 1 : 0)} ${average === 1 ? "rep" : "reps"} left`;
  const row = { id: "effort" as const, name: "Effort" };
  if (!planned.length) return { ...row, text: `${left} on your sets`, tag: null };
  const off = mean(planned.map((item) => item.rir - item.planRir));
  if (Math.abs(off) < 1) return { ...row, text: `${left}, as planned`, tag: "" };
  return { ...row, text: `${left}, your plan said ${span(planned.map((item) => item.planRir))}`, tag: off < 0 ? "too hard" : "easy" };
}

function setsCheck({ answer, id, counted, aim }: CheckFacts): Check | null {
  const muscle = answer.muscles?.[id]?.main[0];
  if (!muscle || !counted.length) return null;
  const weeks = new Map(answer.weeks.map((week) => [week.start, week]));
  const average = counted.reduce((sum, start) => sum + (weeks.get(start)?.muscles?.[muscle]?.sets ?? 0), 0) / counted.length;
  return {
    id: "sets",
    name: `${muscleLabel(muscle)} sets`,
    text: `${formatDecimal(average, average % 1 ? 1 : 0)} a week, aim ${aim.low}–${aim.high}`,
    tag: average < aim.low ? "low" : "",
  };
}

/** Each day's best set since then: the same all along, or what fell. */
function weightCheck({ answer, id, read }: CheckFacts): Check | null {
  const lift = answer.lifts.find((item) => item.exerciseId === id);
  const points = lift?.points.filter((point) => point.date >= read.since && !point.light) ?? [];
  if (!lift || !points.length) return null;
  const first = points[0];
  const last = points.at(-1)!;
  const row = { id: "weight" as const, name: "Weight" };
  const reps = span(points.map((point) => point.reps));
  if (lift.bodyWeight) {
    const fewer = read.kind === "slip" && last.reps < first.reps;
    return { ...row, text: fewer ? "Fewer reps" : `${reps} ${reps === "1" ? "rep" : "reps"} all along`, tag: fewer ? "down" : "same" };
  }
  if (points.every((point) => point.kg === first.kg)) {
    if (read.kind === "slip" && last.reps < first.reps) return { ...row, text: `${kgText(first.kg)}, for fewer reps`, tag: "down" };
    return { ...row, text: `${kgText(first.kg)} × ${reps} all along`, tag: "same" };
  }
  if (last.kg < first.kg) return { ...row, text: `${kgText(last.kg)}, down from ${kgText(first.kg)}`, tag: "down" };
  return { ...row, text: `${Number(Math.min(...points.map((point) => point.kg)).toFixed(2))}–${kgText(Math.max(...points.map((point) => point.kg)))} × ${reps}`, tag: "" };
}

function foodCheck({ answer, read }: CheckFacts, numbers: TrainingNumbers): Check | null {
  const from = weekStart(read.since, numbers);
  const weeks = answer.weeks.flatMap((week) => (week.start >= from && week.protein?.grams != null ? [week.protein] : []));
  if (!weeks.length) return null;
  const grams = Math.round(mean(weeks.map((week) => week.grams!)));
  const days = Math.max(1, diffDays(answer.to, read.since) + 1);
  const cut = (answer.phases ?? [])
    .filter((phase) => phase.kind === "cut")
    .reduce((sum, phase) => sum + Math.max(0, diffDays(phase.to < answer.to ? phase.to : answer.to, addDays(phase.from > read.since ? phase.from : read.since, -1))), 0);
  const word = !cut ? "not on a cut" : cut > days / 2 ? "on a cut" : "part on a cut";
  return { id: "food", name: "Food", text: `${grams} g protein, ${word}`, tag: grams < Math.round(mean(weeks.map((week) => week.target))) ? "low" : "" };
}

export function liftChecks(facts: CheckFacts, numbers: TrainingNumbers = NUMBERS): Check[] {
  const { read } = facts;
  return [
    read.weeks ? { id: "trained" as const, name: "Trained it", text: `${plural(read.workouts, "workout")} in ${plural(read.weeks, "week")}`, tag: "" } : null,
    lightCheck(facts, numbers),
    effortCheck(facts),
    setsCheck(facts),
    weightCheck(facts),
    foodCheck(facts, numbers),
  ].filter((row): row is Check => row != null);
}
