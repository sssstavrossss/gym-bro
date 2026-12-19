import type { PlanWeekLine } from "../api";
import { formatDecimal } from "./format";
import { planName, type Split } from "./plan";

/**
 * Your plans this week (docs/training.md → Your plans this week): a line per plan under This week's tiles on Home and
 * under Up next's week on Train. The name, a dot a planned day, then what got done against what it planned.
 */
export const PLAN_LINES = {
  /** Small dots for workouts past the plan's days and extras, at most; more still count in the amount. */
  extraDots: 3,
} as const;

/** A dot: a planned day done, passed without it, today, to come; or a workout past the plan's days (an extra). */
export type PipState = "done" | "passed" | "today" | "coming" | "extra";

export interface PlanLineView {
  id: string;
  name: string;
  pips: PipState[];
  /** "34 of 48 sets", "142 of 140 min": the real number, over the plan or not. */
  amount: string;
  /** Every planned day done: the check. */
  finished: boolean;
  /** The line in words, for a screen reader. */
  label: string;
}

/**
 * The dots: one a planned day, filled for each workout done (the earliest days first, as the count is what matters),
 * the rest by their own day; then a small dot for each workout done past the plan's days and each extra.
 */
export function pipsOf(line: Pick<PlanWeekLine, "days" | "done" | "extra">, today: string): PipState[] {
  const filled = Math.min(line.done, line.days.length);
  const days = line.days.map((date, at): PipState => (at < filled ? "done" : date < today ? "passed" : date === today ? "today" : "coming"));
  const more = Math.min(PLAN_LINES.extraDots, Math.max(0, line.done - line.days.length) + line.extra);
  return [...days, ...Array.from({ length: more }, (): PipState => "extra")];
}

/** Hard sets to the nearest half, as the Hard sets tile has them; minutes whole. */
const count = (value: number) => formatDecimal(Math.round(value * 2) / 2, 1).replace(/\.0$/, "");

/** "34 of 48 sets", "95 of 135 min"; with nothing planned (life took the days), just what got done. */
export function amountText(line: Pick<PlanWeekLine, "amount" | "planned" | "unit">): string {
  const unit = line.unit === "sets" ? "sets" : "min";
  return line.planned > 0 ? `${count(line.amount)} of ${line.planned} ${unit}` : `${count(line.amount)} ${unit}`;
}

/** "Upper / Lower: 3 of 4 workouts, 34 of 48 sets"; "10K base: 1 of 3 workouts and 1 extra, 65 of 145 minutes". */
export function lineLabel(name: string, line: PlanWeekLine): string {
  const amount = amountText(line).replace(/ min$/, " minutes");
  const extra = line.extra ? ` and ${line.extra} extra` : "";
  const workouts = line.days.length
    ? `${line.done} of ${line.days.length} workouts`
    : `${line.done} ${line.done === 1 ? "workout" : "workouts"}, none planned`;
  return `${name}: ${workouts}${extra}, ${amount}`;
}

/** The week's lines as shown, in the server's order (the main plan first, then by kind). */
export function planLines(lines: readonly PlanWeekLine[], today: string): PlanLineView[] {
  return lines.map((line) => {
    const name = planName({ name: line.name, kind: line.kind, split: line.split as Split });
    return {
      id: line.planId,
      name,
      pips: pipsOf(line, today),
      amount: amountText(line),
      finished: line.days.length > 0 && line.done >= line.days.length,
      label: lineLabel(name, line),
    };
  });
}

/** The most lines any week has: the room kept under the tiles, so moving through the weeks moves nothing below. */
export function linesRoom(weeks: readonly { plans?: readonly unknown[] | null }[]): number {
  return weeks.reduce((most, week) => Math.max(most, week.plans?.length ?? 0), 0);
}
