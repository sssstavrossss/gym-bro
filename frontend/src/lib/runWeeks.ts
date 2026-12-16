// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks, step C1b). The server keeps where the
// plan is (`Training/RunWeeks.cs`): a week moves on once as many sessions are done as the plan has days, so skipped or
// missed ones wait. This words it: "6 × (3 min run, 1½ min walk) · ~32 min", "Week 3 of 9 · 2nd of 3".
import { NUMBERS } from "./trainingNumbers";

/** One session in one week (server `RunTarget`): its minutes with the warm-up, and what it is. */
export interface RunTarget {
  minutes: number;
  /** Reps of `on` minutes running then `off` walking (hard then easy, on the bike). */
  reps?: number | null;
  on?: number | null;
  off?: number | null;
  /** A distance, with `minutes` about the time it takes. */
  km?: number | null;
  /** Minutes of brisk walking first, counted in `minutes`. */
  warmUp?: number;
  easier?: boolean;
}

/** Where a plan with weeks is (server `RunWeeksView`). */
export interface RunWeeks {
  week: number;
  of: number;
  /** Sessions done of this week, of `per`. */
  done: number;
  per: number;
  /** This week is a repeat (or the last week, once they're all done). */
  again: boolean;
  /** The week just done felt Hard: Repeat it is offered, until the next session. */
  hard: number | null;
  /** The day the last week was first done. */
  finished: string | null;
  /** Keep it up was picked since. */
  kept: boolean;
  /** The library plan to go on to. */
  next: string | null;
}

/** A week done, in Plan history. */
export interface RunWeekDone {
  week: number;
  on: string;
  sessions: number;
  hard: number;
  again: boolean;
}

/** "1½", "½", "3". */
export function frac(value: number): string {
  const whole = Math.floor(value);
  if (value - whole === 0.5) return `${whole || ""}½`;
  return String(value);
}

/** "1st", "2nd", "3rd", "4th", "11th". */
export function ordinal(value: number): string {
  const teen = value % 100 >= 11 && value % 100 <= 13;
  const end = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[value % 10] ?? "th";
  return `${value}${end}`;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A run done on the bike: life made it one, or its name says so (server `LifeWorkouts.IsRunName`). */
export function isBike(name: string, life?: { bike?: boolean } | null): boolean {
  return !!life?.bike || /bike/i.test(name);
}

/** A run by its name: one of the run words, and not on the bike (server `LifeWorkouts.IsRunName`). */
export function isRunName(name: string): boolean {
  const words = name.toLowerCase().split(/[\s\-/,·]+/).filter(Boolean);
  return words.some((word) => NUMBERS.life.runWords.includes(word)) && !words.includes("bike");
}

/** The minutes past the warm-up. */
export const mainMinutes = (target: RunTarget) => target.minutes - (target.warmUp ?? 0);

/** What a week's session is: "6 × (3 min run, 1½ min walk)", "20 min run", "10 km"; on the bike hard/easy and minutes. */
export function runWords(target: RunTarget, bike = false): string {
  if (target.reps && target.on != null && target.off != null) {
    return bike
      ? `${target.reps} × (${frac(target.on)} min hard, ${frac(target.off)} min easy)`
      : `${target.reps} × (${frac(target.on)} min run, ${frac(target.off)} min walk)`;
  }
  if (target.km && !bike) return `${target.km} km`;
  return `${mainMinutes(target)} min ${bike ? "steady" : "run"}`;
}

/** The session a workout is in this week, null for one without weeks. */
export function targetOf(workout: { weeks?: RunTarget[] | null }, weeks: Pick<RunWeeks, "week"> | null | undefined): RunTarget | null {
  const all = workout.weeks;
  if (!all?.length || !weeks) return null;
  return all[Math.min(Math.max(weeks.week, 1), all.length) - 1];
}

/**
 * Up next's first line for a session with weeks: "6 × (3 min run, 1½ min walk) · ~32 min", "10 km · about 65 min at
 * your pace", or "~25 min · easy pace, you can talk" for an easy run.
 */
export function targetLine(target: RunTarget, name: string, bike = false): string {
  if (target.km && !bike) return `${target.km} km · about ${target.minutes} min at your pace`;
  if (target.reps || target.warmUp) return `${runWords(target, bike)} · ~${target.minutes} min`;
  return `~${target.minutes} min${/^easy\b/i.test(name) ? " · easy pace, you can talk" : ""}`;
}

/** Log it's well: "5 min brisk walk, then 6 × (3 min run, 1½ min walk)"; else the session as Up next has it. */
export function logWell(target: RunTarget, name: string, bike = false): string {
  return target.warmUp ? `${target.warmUp} min brisk walk, then ${runWords(target, bike)}` : targetLine(target, name, bike);
}

/**
 * Up next's place line: "Week 3 of 9 · 2nd of 3", with "again", "easier week" and the joint a bike is for; once
 * they're all done, "Week 9 again · keep it up".
 */
export function placeLine(weeks: RunWeeks, target: RunTarget | null, joint: string | null = null): string {
  if (weeks.finished) return `Week ${weeks.of} again · keep it up`;
  const per = Math.max(1, weeks.per);
  return [
    `Week ${weeks.week} of ${weeks.of}`,
    `${ordinal(Math.min(weeks.done + 1, per))} of ${per}`,
    weeks.again ? "again" : "",
    target?.easier ? "easier week" : "",
    joint ? `easy on ${joint}` : "",
  ].filter(Boolean).join(" · ");
}

/** Your plans: "Week 3 of 9 · Run / walk next", "All 9 weeks done · Run / walk next". */
export function whereLine(weeks: RunWeeks, nextName: string): string {
  return `${weeks.finished ? `All ${weeks.of} weeks done` : `Week ${weeks.week} of ${weeks.of}`} · ${nextName} next`;
}

/** A Repeat week asked and not begun yet: Undo puts it back (a repeat starts its week with none done). */
export function repeatPending(weeks: RunWeeks): boolean {
  return weeks.again && weeks.done === 0 && !weeks.finished;
}

export const hardLine = (week: number) => `Week ${week} felt hard. Doing it again is fine: there's no rush.`;
export const againLine = (week: number) => `Week ${week} again, from this session. There's no rush.`;

/** Log it's line under How did it feel?, once Hard is picked. */
export const hardNote = (weeks: RunWeeks) => (weeks.finished ? "" : `Hard: when week ${weeks.week} is done, you can do it again.`);

/** What next, after the last week: once, until Keep it up or a new plan, for `runWeeks.finishedDays` days. */
export function showsWhatNext(weeks: RunWeeks | null | undefined, today: string): boolean {
  if (!weeks?.finished || weeks.kept) return false;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${weeks.finished}T00:00:00Z`)) / 86_400_000);
  return days < NUMBERS.runWeeks.finishedDays;
}

/** What next's line: "From 1-minute runs to 30 minutes without a stop. What next?" or "Up to 10 km. What next?". */
export function doneLine(first: RunTarget | null, last: RunTarget | null, bike = false): string {
  if (last?.km && !bike) return `Up to ${last.km} km. What next?`;
  if (first?.reps && first.on != null && last && !last.reps) {
    return `From ${frac(first.on)}-minute ${bike ? "efforts" : "runs"} to ${mainMinutes(last)} minutes without a stop. What next?`;
  }
  return "What next?";
}

/** Keep it up's line: "Week 9 repeats: a 30-minute run, 3 times a week". */
export function keepLine(weeks: Pick<RunWeeks, "of" | "per">, lasts: readonly RunTarget[], bike = false): string {
  const times = plural(weeks.per, "time");
  const only = lasts.length === 1 ? lasts[0] : null;
  if (only && !only.reps && !only.km) return `Week ${weeks.of} repeats: a ${mainMinutes(only)}-minute ${bike ? "ride" : "run"}, ${times} a week`;
  return `Week ${weeks.of} repeats, ${times} a week`;
}

/**
 * The weeks with workouts logged on the phone and not sent yet counted in: each one done moves the week on as the
 * server will (a repeat's or Hard offer's line goes once one is done).
 */
export function withPending(weeks: RunWeeks, done: number): RunWeeks {
  if (done <= 0) return weeks;
  let { week, done: count, again, finished } = weeks;
  const per = Math.max(1, weeks.per);
  for (let index = 0; index < done; index++) {
    count++;
    if (count < per) continue;
    count = 0;
    if (week < weeks.of) {
      week++;
      again = false;
    } else {
      again = true;
      finished ??= "";
    }
  }
  return { ...weeks, week, done: count, again, finished: finished || weeks.finished, hard: null };
}

/** A plan's weeks now: the server's, with its workouts done on the phone and not sent yet counted in. */
export function weeksNow(
  plan: { weeks?: RunWeeks | null; workouts: readonly { id: string }[] },
  pending: readonly { plan?: { workoutId: string } | null; skipped?: boolean }[],
): RunWeeks | null {
  if (!plan.weeks) return null;
  const ids = new Set(plan.workouts.map((item) => item.id));
  return withPending(plan.weeks, pending.filter((draft) => draft.plan && ids.has(draft.plan.workoutId) && !draft.skipped).length);
}

/** A workout's weeks, as a library plan's page or the plan sheet lists them. */
export interface WeekRow {
  week: number;
  words: string;
  /** One workout a week: its time; several: 0. */
  minutes: number;
  easier: boolean;
}

/**
 * Week by week: one workout's run each week ("6 × (3 min run, 1½ min walk)", ~32), or several workouts' times in
 * a line ("Easy 25 · Steady 20 · Long 40 min", the first word of each name).
 */
export function weekRows(workouts: readonly { name: string; weeks?: RunTarget[] | null }[], bike = false): WeekRow[] {
  const withWeeks = distinct(workouts.filter((item) => item.weeks?.length));
  const count = Math.max(0, ...withWeeks.map((item) => item.weeks!.length));
  return Array.from({ length: count }, (_, index) => {
    const targets = withWeeks.map((item) => ({ name: item.name, target: item.weeks![Math.min(index, item.weeks!.length - 1)] }));
    const easier = targets.some((item) => item.target.easier);
    if (targets.length === 1) {
      const { target } = targets[0];
      return { week: index + 1, words: `${easier ? "Easier: " : ""}${runWords(target, bike)}`, minutes: target.minutes, easier };
    }
    const parts = targets.map((item) => `${item.name.split(" ")[0]} ${item.target.km && !bike ? `${item.target.km} km` : item.target.minutes}`);
    const lastKm = !!targets.at(-1)!.target.km && !bike;
    return { week: index + 1, words: `${easier ? "Easier: " : ""}${parts.join(" · ")}${lastKm ? "" : " min"}`, minutes: 0, easier };
  });
}

/** A plan's workouts once each, by name and weeks: a Cardio plan from the library repeats them over its days. */
function distinct<T extends { name: string; weeks?: RunTarget[] | null }>(workouts: readonly T[]): T[] {
  const seen = new Set<string>();
  return workouts.filter((item) => {
    const key = `${item.name}|${JSON.stringify(item.weeks)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** "25–65 min" over every week's session; "" without weeks. */
export function minutesRange(workouts: readonly { weeks?: RunTarget[] | null }[]): string {
  const all = workouts.flatMap((item) => item.weeks ?? []).map((item) => item.minutes);
  if (!all.length) return "";
  const low = Math.min(...all);
  const high = Math.max(...all);
  return low === high ? `${low} min` : `${low}–${high} min`;
}

/**
 * Fitted to you, when a session grows past your usual time: "Long runs reach 65 min by week 7, past your usual 45.
 * They aren't cut: the long run is what builds to 10 km." Empty when none does.
 */
export function longNote(workouts: readonly { name: string; weeks?: RunTarget[] | null }[], usual: number): string {
  const all = workouts.flatMap((item) => (item.weeks ?? []).map((target, index) => ({ name: item.name, target, week: index + 1 })));
  if (!all.length) return "";
  const top = all.reduce((best, item) => (item.target.minutes > best.target.minutes ? item : best));
  if (top.target.minutes <= usual) return "";
  const km = all.find((item) => item.target.km)?.target.km ?? null;
  const last = top.name.split(" ").at(-1)!.toLowerCase();
  const many = last === "run" || last === "ride" ? `${top.name}s` : `${top.name} sessions`;
  const why = km ? `the ${top.name.toLowerCase()} is what builds to ${km} km` : "the time is what the plan builds";
  return `${many} reach ${top.target.minutes} min by week ${top.week}, past your usual ${usual}. They aren't cut: ${why}.`;
}

/**
 * The exercise a session's distance is saved on (optional in Log it, so the six-week review can compare pace): a run's,
 * or a ride's on the bike; null for anything else.
 */
export function distanceExercise(name: string, life?: { bike?: boolean } | null): string | null {
  if (life?.bike || /bike/i.test(name)) return NUMBERS.life.bike;
  if (isRunName(name)) return NUMBERS.life.runs[0];
  if (/\b(ride|cycl\w*)\b/i.test(name)) return "bicycling";
  return null;
}
