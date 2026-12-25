/**
 * Logging and links (docs/training.md, Logging and links; step A, PR 4): what a plan workout logs, how a workout felt,
 * and counting a workout done outside every plan for a plan. Pure: the state and the sheets call these.
 */
import { kindOfPlan, planName, type Plan, type PlanKindId, type PlanWorkout, type UpNext } from "./plan";

/** What a plan, or one of its workouts, logs: every set, or just the session (the time, how it felt, a note). */
export type PlanLog = "sets" | "session";

export const PLAN_LOGS: { value: PlanLog; label: string }[] = [
  { value: "sets", label: "Every set" },
  { value: "session", label: "Just the session" },
];

/** How a workout felt, kept as 1, 5 and 10 so a finer scale fits later without a migration. */
export type Effort = 1 | 5 | 10;

export const EFFORTS: { value: Effort; label: string }[] = [
  { value: 1, label: "Easy" },
  { value: 5, label: "Steady" },
  { value: 10, label: "Hard" },
];

/** The same, for a picker (Segmented takes text): "" is none picked. */
export type EffortPick = "" | "1" | "5" | "10";
export const EFFORT_OPTIONS: { value: EffortPick; label: string }[] = EFFORTS.map((item) => ({ value: String(item.value) as EffortPick, label: item.label }));
export const effortPick = (effort: number | null | undefined): EffortPick => (EFFORTS.some((item) => item.value === effort) ? (String(effort) as EffortPick) : "");
export const effortOf = (pick: EffortPick): Effort | null => (pick ? (Number(pick) as Effort) : null);

export function effortName(effort: number | null | undefined): string {
  return EFFORTS.find((item) => item.value === effort)?.label ?? "";
}

const asLog = (value: string | null | undefined): PlanLog => (value === "session" ? "session" : "sets");

/** The plan's own way to log; a plan from an older server logs every set. */
export function planLog(plan: { log?: string | null }): PlanLog {
  return asLog(plan.log);
}

/** What a plan workout logs: its own way when it has one, else the plan's. */
export function logOf(plan: { log?: string | null }, workout: Pick<PlanWorkout, "log">): PlanLog {
  return workout.log ? asLog(workout.log) : planLog(plan);
}

/** A just-the-session workout's usual time, in minutes: its own, else the plan's estimate. */
export function sessionMinutes(workout: Pick<PlanWorkout, "minutes" | "sessionMinutes">): number {
  return workout.sessionMinutes ?? workout.minutes;
}

/** Up next's and the plan sheet's line for a just-the-session workout: "~55 min · just the session". */
export function sessionLine(workout: Pick<PlanWorkout, "minutes" | "sessionMinutes">): string {
  return `~${sessionMinutes(workout)} min · just the session`;
}

/** Under a plan's workout: "Just the session · its own", "Every set · as the plan". */
export function logTag(plan: { log?: string | null }, workout: Pick<PlanWorkout, "log">): string {
  return `${PLAN_LOGS.find((item) => item.value === logOf(plan, workout))!.label} · ${workout.log ? "its own" : "as the plan"}`;
}

const logWords = (log: PlanLog) => (log === "sets" ? "every set" : "just the session");

/** The editor's line under What to log, for the way picked: the plan's own follows the plan; another is its own. */
export function logNote(name: string, plan: PlanLog, picked: PlanLog): string {
  return picked === plan
    ? `As the plan: ${name} logs ${logWords(plan)}. It follows the plan if that changes.`
    : `Its own: ${logWords(picked)}, whatever ${name} logs.`;
}

/** The toast after the plan's way changes: "Hyrox logs just the session". */
export function planLogToast(name: string, log: PlanLog): string {
  return `${name} logs ${logWords(log)}`;
}

/** Up next's Log it is for a just-the-session workout; Start for the rest. */
export function logsSession(plan: { log?: string | null }, next: Pick<UpNext, "workout">): boolean {
  return logOf(plan, next.workout) === "session";
}

/**
 * The Log it sheet's times: an end and a start `minutes` before it. Today it ended now; an earlier day, at noon
 * there plus the minutes (the time of day isn't asked; the length is what counts).
 */
export function sessionTimes(date: string, today: string, minutes: number, now: Date): { startedAt: string; endedAt: string } {
  const end = date === today ? now : new Date(new Date(`${date}T12:00:00`).getTime() + minutes * 60_000);
  return { startedAt: new Date(end.getTime() - minutes * 60_000).toISOString(), endedAt: end.toISOString() };
}

/**
 * Which workouts a plan of each kind is offered (`Count it for a plan?`), by the workout's kind as it's saved
 * (strength, cardio, hybrid, mobility). A setting, not a rule: change the lists, not the code (parameterize-rules).
 */
export const LINK_KINDS: Record<PlanKindId, readonly string[]> = {
  gym: ["strength"],
  hybrid: ["hybrid", "cardio"],
  cardio: ["cardio", "sport"],
  mobility: ["mobility"],
};

/** How a free workout was counted: as the plan's next workout, as an extra, or for none (`planLink`). */
export type PlanLink = "instead" | "extra" | "none";

/** A workout as the offer needs it: History's row or Workout done's draft. */
export interface Linkable {
  kind: string;
  date: string;
  status?: string;
  /** Started from a plan (or counted as its workout). */
  planWorkoutId?: string | null;
  planLink?: PlanLink | null;
  /** The plan it was counted for. */
  planId?: string | null;
}

/**
 * The plan a workout is offered to: for one done outside every plan, the first active plan whose kind takes it and that
 * had started by the workout's day. One counted for a plan is offered to that plan only, so the answer can change while
 * it runs. Null: no offer.
 */
export function linkPlan<P extends Pick<Plan, "id" | "split" | "startDate"> & { kind?: string }>(workout: Linkable, plans: readonly P[]): P | null {
  if (workout.status === "skipped") return null;
  if (workout.planLink === "instead" || workout.planLink === "extra") return plans.find((plan) => plan.id === workout.planId) ?? null;
  if (workout.planWorkoutId) return null;
  return plans.find((plan) => LINK_KINDS[kindOfPlan(plan)].includes(workout.kind) && plan.startDate <= workout.date) ?? null;
}

/** History's subtle tag: offered and not answered yet. */
export function asksLink(workout: Linkable, plans: Parameters<typeof linkPlan>[1]): boolean {
  return !workout.planLink && !workout.planWorkoutId && linkPlan(workout, plans) !== null;
}

export interface LinkChoice {
  value: PlanLink;
  title: string;
  line: string;
}

/**
 * The offer's three choices. `next` is the plan's next workout (null when it has none to count as). `counted` is set
 * for one counted as a plan workout already, so its row names that one rather than the one after: null when the plan
 * has dropped it since.
 */
export function linkChoices(plan: Pick<Plan, "split"> & { name?: string | null; kind?: string }, next: Pick<UpNext, "workout"> | null, after: string | null, counted: { name: string | null } | null): LinkChoice[] {
  const name = planName(plan);
  const as = counted ? counted.name : next?.workout.name;
  const choices: LinkChoice[] = [];
  if (as) {
    choices.push({ value: "instead", title: `As ${as}`, line: `Counts as ${name}'s next workout.${after && !counted ? ` ${after} is next after it.` : ""}` });
  } else if (counted) {
    choices.push({ value: "instead", title: "As one of its workouts", line: `${name} has dropped that workout since.` });
  }
  choices.push({ value: "extra", title: "As an extra", line: `Counts in ${name}'s totals.${next && !counted ? ` ${next.workout.name} stays next.` : ""}` });
  choices.push({ value: "none", title: "Not part of a plan", line: "Just a workout. It isn't offered again." });
  return choices;
}

/** The toast after a choice: "Counted as Lower B", "Counted as an extra for Upper / Lower", "Kept out of plans". */
export function linkToast(link: PlanLink, plan: Pick<Plan, "split"> & { name?: string | null; kind?: string }, as: string | null): string {
  if (link === "instead") return `Counted as ${as ?? planName(plan)}`;
  return link === "extra" ? `Counted as an extra for ${planName(plan)}` : "Kept out of plans";
}

/** A workout's kind from its exercises' categories, as the server saves it (`WorkoutKinds.Of`). */
export function workoutKindOf(categories: readonly (string | null | undefined)[]): string {
  const set = new Set(categories.filter((item): item is string => !!item));
  if (!set.size) return "strength";
  if (set.has("cardio")) return set.size === 1 ? "cardio" : "hybrid";
  return [...set].every((item) => item === "stretching") ? "mobility" : "strength";
}

/** How far back Log it's day can go. */
export const SESSION_BACK_DAYS = 30;

/** Log it's day: "Today, Sat 12 Dec", "Yesterday, Fri 11 Dec", "Thu 10 Dec". */
export function sessionDayLabel(day: string, today: string, shortDay: (date: string) => string, yesterday: string): string {
  if (day === today) return `Today, ${shortDay(day)}`;
  return day === yesterday ? `Yesterday, ${shortDay(day)}` : shortDay(day);
}

/** A saved workout with no sets (just the session): "55 min · just the session", from its times. */
export function sessionText(row: { startedAt: string | null; endedAt: string | null }): string {
  if (!row.startedAt || !row.endedAt) return "Just the session";
  const minutes = Math.round((Date.parse(row.endedAt) - Date.parse(row.startedAt)) / 60_000);
  return minutes > 0 ? `${minutes} min · just the session` : "Just the session";
}

/**
 * History's second line: the sets line as before (`setsLine`), or just the session's time, then how it felt:
 * "Bench Press, Squat +2 · 12 sets · 4,560 kg · Hard", "55 min · just the session · Steady".
 */
export function historyRowLine(
  row: { sets: number; status?: string; startedAt: string | null; endedAt: string | null; effort?: number | null },
  setsLine: string,
): string {
  const main = row.sets || row.status === "skipped" ? setsLine : sessionText(row);
  return [main, effortName(row.effort)].filter(Boolean).join(" · ");
}
