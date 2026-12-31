// A written Cardio plan's weeks (docs/training.md → The plan library → Weeks, step C1b), or an imported one's (step
// C3c). The server keeps where the plan is (`Training/RunWeeks.cs`): a week moves on once as many sessions are done as
// the plan has days, so skipped or missed ones wait. This words it: "6 × (3 min run, 1½ min walk) · ~32 min",
// "Run 3 · walk 1½ · run 5 min", "Week 3 of 9 · 2nd of 3".
import { NUMBERS } from "./trainingNumbers";
import { ownIds, type PlanTurns } from "./turns";

/** One piece of a mixed run: minutes running, then walking (none after the last). */
export interface RunPart {
  run: number;
  walk?: number | null;
}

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
  /** Pieces in turn, `reps` times when given (an imported plan's "run 3, walk 1½, run 5"). */
  parts?: RunPart[] | null;
  /** The plan's own words, when they say more than time or distance ("10 min easy, 25 min at half-marathon pace"). */
  words?: string | null;
  /** Not in the plan that week: an easy session so the week has its days. */
  added?: boolean;
  /** The race the plan ends with. */
  race?: boolean;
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
  /** The workouts counted, by id. A copy kept for offline from before the server sent them has none. */
  counted?: string[];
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

const wholeOrHalf = (minutes: number) => Number.isInteger(minutes * 2);

/** A repeat's length in whole and half minutes, else in seconds: "3 min", "1½ min", "20 s". */
export const repeatLength = (minutes: number): string => (wholeOrHalf(minutes) ? `${frac(minutes)} min` : `${Math.round(minutes * 60)} s`);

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

/** "Run 3 · walk 1½": the first letter up, for a line that starts with it. */
export const cap = (words: string) => (words ? `${words[0].toUpperCase()}${words.slice(1)}` : words);

/** "45 min", and past 90 in hours: "1 h 56", "2 h 05". */
export function timeWords(minutes: number): string {
  if (minutes < 90) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Pieces in turn: "run 3 · walk 1½ · run 5 min", "2 × (run 1½ · walk 1½ · run 3 · walk 3 min)", "run 20 s · walk 1½ min"
 * with one in seconds; hard and easy on the bike.
 */
function partsWords(parts: readonly RunPart[], reps: number, bike: boolean): string {
  const [on, off] = bike ? ["hard", "easy"] : ["run", "walk"];
  const inMinutes = parts.every((part) => wholeOrHalf(part.run) && wholeOrHalf(part.walk ?? 0));
  const length = inMinutes ? frac : repeatLength;
  const list = parts.flatMap((part) => [`${on} ${length(part.run)}`, ...(part.walk ? [`${off} ${length(part.walk)}`] : [])]).join(" · ");
  const words = inMinutes ? `${list} min` : list;
  return reps > 1 ? `${reps} × (${words})` : words;
}

/**
 * What a week's session is: "6 × (3 min run, 1½ min walk)", "run 3 · walk 1½ · run 5 min", "20 min run", "10 km", the
 * race's "21.1 km race", or the plan's own words; on the bike hard/easy and minutes.
 */
export function runWords(target: RunTarget, bike = false): string {
  if (target.words) return target.words;
  if (target.parts?.length) return partsWords(target.parts, target.reps ?? 1, bike);
  if (target.reps && target.on != null && target.off != null) {
    return bike
      ? `${target.reps} × (${repeatLength(target.on)} hard, ${repeatLength(target.off)} easy)`
      : `${target.reps} × (${repeatLength(target.on)} run, ${repeatLength(target.off)} walk)`;
  }
  if (target.km && !bike) return `${target.km} km${target.race ? " race" : ""}`;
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
 * your pace", "~25 min · easy pace, you can talk" for an easy run, the plan's words with the time ("10 min easy, 25 min
 * at half-marathon pace, 10 min easy · ~45 min"), and a session added to the week "· added this week".
 */
export function targetLine(target: RunTarget, name: string, bike = false): string {
  if (target.added) return `~${target.minutes} min · easy pace, you can talk · added this week`;
  if (target.words) return `${target.words} · ~${timeWords(target.minutes)}`;
  if (target.km && !bike) return `${runWords(target)} · about ${timeWords(target.minutes)} at your pace`;
  if (target.reps || target.warmUp || target.parts?.length) return `${runWords(target, bike)} · ~${target.minutes} min`;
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
  const from = first?.parts?.length ? first.parts[0].run : first?.reps ? first.on : null;
  if (from != null && last && steady(last)) {
    return `From ${wholeOrHalf(from) ? `${frac(from)}-minute` : `${Math.round(from * 60)}-second`} ${bike ? "efforts" : "runs"} to ${mainMinutes(last)} minutes without a stop. What next?`;
  }
  return "What next?";
}

/** A run of minutes alone: no repeats, pieces, distance or words of its own. */
const steady = (target: RunTarget) => !target.reps && !target.parts?.length && !target.km && !target.words;

/** Keep it up's line: "Week 9 repeats: a 30-minute run, 3 times a week". */
export function keepLine(weeks: Pick<RunWeeks, "of" | "per">, lasts: readonly RunTarget[], bike = false): string {
  const times = plural(weeks.per, "time");
  const only = lasts.length === 1 ? lasts[0] : null;
  if (only && steady(only)) return `Week ${weeks.of} repeats: a ${mainMinutes(only)}-minute ${bike ? "ride" : "run"}, ${times} a week`;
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

/** A plan's weeks now: the server's, with its workouts done on the phone counted in, but the ones it has counted. */
export function weeksNow(
  plan: { weeks?: RunWeeks | null; workouts: readonly { id: string }[]; turns?: Pick<PlanTurns, "order"> },
  pending: readonly { id: string; plan?: { workoutId: string } | null; skipped?: boolean }[],
): RunWeeks | null {
  if (!plan.weeks) return null;
  const ids = ownIds(plan);
  const counted = new Set(plan.weeks.counted);
  return withPending(plan.weeks, pending.filter((draft) =>
    draft.plan && ids.has(draft.plan.workoutId) && !draft.skipped && !counted.has(draft.id)).length);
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
 * Week by week: one workout's run each week ("6 × (3 min run, 1½ min walk)", ~32), or several workouts' times in a
 * line ("Easy 25 · Steady 20 · Long 40 min", the first word of each name; "Easy 25′ · Long 10 km" with a distance).
 * Workouts the same that week read once; names all with the same first word ("Run 1", "Run 2") read "Each run different".
 */
export function weekRows(workouts: readonly { name: string; weeks?: RunTarget[] | null }[], bike = false): WeekRow[] {
  const withWeeks = distinct(workouts.filter((item) => item.weeks?.length));
  const count = Math.max(0, ...withWeeks.map((item) => item.weeks!.length));
  return Array.from({ length: count }, (_, index) => {
    const targets = withWeeks.map((item) => ({ name: item.name, target: item.weeks![Math.min(index, item.weeks!.length - 1)] }));
    const easier = targets.some((item) => item.target.easier);
    const lead = easier ? "Easier: " : "";
    const first = targets[0].target;
    const alike = targets.every((item) => !item.target.added && runWords(item.target, bike) === runWords(first, bike));
    if (alike) return { week: index + 1, words: `${lead}${easier ? runWords(first, bike) : cap(runWords(first, bike))}`, minutes: first.minutes, easier };
    const labels = targets.map((item) => item.name.split(" ")[0]);
    if (new Set(labels.map((label) => label.toLowerCase())).size === 1) {
      const what = targets.every((item) => isRunName(item.name)) ? "run" : "session";
      return { week: index + 1, words: `${lead}Each ${what} different`, minutes: 0, easier };
    }
    const km = (target: RunTarget) => !!target.km && !bike;
    const mixed = targets.some((item) => km(item.target)) && targets.some((item) => !km(item.target));
    // A label stays with its time, and a distance with its unit, when the line wraps.
    const parts = targets.map((item, at) => `${labels[at]}\u00a0${km(item.target) ? `${item.target.km}\u00a0km` : `${item.target.minutes}${mixed ? "′" : ""}`}`);
    const end = targets.every((item) => !km(item.target)) ? " min" : "";
    return { week: index + 1, words: `${lead}${parts.join(" · ")}${end}`, minutes: 0, easier };
  });
}

/** One session in a week, as the check page lists it under the week. */
export interface WeekSession {
  name: string;
  /** "5 min brisk walk, then run 3 · walk 1½ · run 5 min", "10 km", the plan's words. */
  words: string;
  /** "About 65 min at your pace", "The race: about 2 h 17 at your pace", "Added: the plan has 3 runs this week". */
  note: string;
  minutes: number;
}

/** A week as the check page lists it: the row, its time ("~25", "20–45") and its sessions, opened on a tap. */
export interface CheckWeek extends WeekRow {
  time: string;
  sessions: WeekSession[];
}

/** Week by week on an imported plan's check page: every week's row, its time, and each workout's session in it. */
export function checkWeeks(workouts: readonly { name: string; weeks?: RunTarget[] | null }[], bike = false): CheckWeek[] {
  const rows = weekRows(workouts, bike);
  const withWeeks = distinct(workouts.filter((item) => item.weeks?.length));
  const runs = withWeeks.every((item) => isRunName(item.name)) ? "runs" : "sessions";
  return rows.map((row, index) => {
    const targets = withWeeks.map((item) => ({ name: item.name, target: item.weeks![Math.min(index, item.weeks!.length - 1)] }));
    const planned = targets.filter((item) => !item.target.added).length;
    const sessions = targets.map(({ name, target }) => {
      const what = runWords(target, bike);
      const words = target.warmUp ? `${target.warmUp} min brisk walk, then ${what}` : cap(what);
      const main = timeWords(mainMinutes(target));
      const note = target.added
        ? `Added: the plan has ${planned} ${planned === 1 ? runs.slice(0, -1) : runs} this week`
        : target.race ? `The race: about ${main} at your pace`
        : target.km && !bike && !target.words ? `About ${main} at your pace`
        : "";
      return { name, words, note, minutes: target.minutes };
    });
    const times = sessions.map((item) => item.minutes);
    const low = Math.min(...times);
    const high = Math.max(...times);
    return { ...row, time: low === high ? `~${low}` : `${low}–${high}`, sessions };
  });
}

/** The check page's Each: "~20–45 min", "~20 min–1 h 56" past 90, over every week's sessions but the race. */
export function eachRange(workouts: readonly { weeks?: RunTarget[] | null }[]): string {
  const all = workouts.flatMap((item) => item.weeks ?? []).filter((item) => !item.race).map((item) => item.minutes);
  if (!all.length) return "";
  const low = Math.min(...all);
  const high = Math.max(...all);
  if (low === high) return `~${timeWords(low)}`;
  return high < 90 ? `~${low}–${high} min` : `~${low} min–${timeWords(high)}`;
}

/** The race a plan ends with: its week and distance, or null. */
export function endsWithRace(workouts: readonly { weeks?: RunTarget[] | null }[]): { week: number; km: number | null; workout: number } | null {
  for (const [at, item] of workouts.entries()) {
    const weeks = item.weeks ?? [];
    const index = weeks.findIndex((target) => target.race);
    if (index >= 0) return { week: index + 1, km: weeks[index].km ?? null, workout: at };
  }
  return null;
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

/** The furthest a plan's weeks run: its top distance, or 0 without one. */
export const topKm = (workouts: readonly { weeks?: RunTarget[] | null }[]): number =>
  Math.max(0, ...workouts.flatMap((item) => (item.weeks ?? []).map((target) => target.km ?? 0)));

/**
 * What next for a plan with no next of its own (an import, or the library's last): the library's Cardio plan past the
 * first-timer's that runs further than this one did; null when none does.
 */
export function buildsOn<T extends { kind: string; level: string; fit: { workouts: readonly { weeks?: RunTarget[] | null }[] } }>(
  workouts: readonly { weeks?: RunTarget[] | null }[],
  library: readonly T[],
): T | null {
  const top = topKm(workouts);
  return library.find((item) => item.kind === "cardio" && item.level !== "new" && (top === 0 || topKm(item.fit.workouts) > top)) ?? null;
}

/** Pick a plan's line: "10K base builds on it, or one you imported"; "Ours, or one you imported" with none. */
export const pickLine = (next: { name: string } | null): string => (next ? `${next.name} builds on it, or one you imported` : "Ours, or one you imported");

/**
 * Fitted to you, when a session grows past your usual time: "Long runs reach 65 min by week 7, past your usual 45.
 * They aren't cut: the long run is what builds to 10 km." Empty when none does.
 */
export function longNote(workouts: readonly { name: string; weeks?: RunTarget[] | null }[], usual: number): string {
  const all = workouts.flatMap((item) => (item.weeks ?? []).map((target, index) => ({ name: item.name, target, week: index + 1 })));
  if (!all.length) return "";
  const runs = all.filter((item) => !item.target.race);
  if (!runs.length) return "";
  const top = runs.reduce((best, item) => (item.target.minutes > best.target.minutes ? item : best));
  if (top.target.minutes <= usual) return "";
  const kms = all.flatMap((item) => (item.target.km ? [item.target.km] : []));
  const km = kms.length ? Math.max(...kms) : null;
  const last = top.name.split(" ").at(-1)!.toLowerCase();
  const many = last === "run" || last === "ride" ? `${top.name}s` : `${top.name} sessions`;
  const why = km ? `the ${top.name.toLowerCase()} is what builds to ${km} km` : "the time is what the plan builds";
  return `${many} reach ${timeWords(top.target.minutes)} by week ${top.week}, past your usual ${usual}. They aren't cut: ${why}.`;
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
