// The plan library (docs/training.md → The plan library): plans written by us, always fitted to Your training. The
// server fits them (kit and Go easy on swap, a workout over your time loses exercises from the end); this words it.
import { JOINTS, PLAN_KINDS, WEEKDAYS, kindOfPlan, planName, scratchKind, type Experience, type Plan, type PlanGoal, type PlanKind, type PlanKindId, type PlanWorkout } from "./plan";
import { usingLine, type TrainingSettings } from "./training";
import { NUMBERS } from "./trainingNumbers";

/** Why a library plan changed for you: kit or Go easy on swapped it, time left it out or cut rounds, or runs went on the bike. */
export type LibraryWhy = "kit" | "easy" | "time" | "rounds" | "bike";

/** One thing fitting changed in a workout: `from` the written exercise, `to` what takes its place (null: left out). */
export interface LibraryChange {
  workout: string;
  from: string | null;
  to: string | null;
  why: LibraryWhy;
  /** The kit it needs that you don't have, any one of them (kit). */
  need?: string[] | null;
  /** The joint it loads that you go easy on (easy, bike). */
  joint?: string | null;
  /** The rounds a circuit is cut to (rounds). */
  rounds?: number | null;
}

/** A library plan fitted to you: its workouts as you'd do them, what changed, its longest workout, and the poor fits. */
export interface LibraryFit {
  workouts: PlanWorkout[];
  changes: LibraryChange[];
  minutes: number;
  /** Workouts that lost more than half of what's written: not a good fit. */
  poor: string[];
}

/** A written plan as the server sends it: as written, then fitted to Your training. */
export interface LibraryPlan {
  id: string;
  kind: PlanKindId;
  name: string;
  goal: PlanGoal;
  /** The experience it's written for. */
  level: Experience;
  /** The days a week it's made for, and a week of them (0 = Monday). */
  days: number;
  sample: number[];
  /** The minutes it's written for. */
  minutes: number;
  for: string;
  how: string;
  priorities: string[];
  log: "sets" | "session";
  /** How many weeks a Cardio plan has (each workout's are on `fit.workouts`, lib/runWeeks.ts). */
  weeks?: number | null;
  /** The library plan to go on to once its weeks are done. */
  next?: string | null;
  fit: LibraryFit;
}

const DAY = (day: number) => WEEKDAYS[day].slice(0, 3);

/** The kit a swap was for, as the well says it: "no machines". */
export const KIT_WORDS: Record<string, string> = {
  machine: "no machines",
  cable: "no cables",
  barbell: "no barbell",
  bar: "no bar",
  dumbbell: "no dumbbells",
  kettlebell: "no kettlebell",
  stations: "no stations",
};

/** "easy on knees", "easy on lower back". */
export function easyWords(joint: string | null | undefined): string {
  const label = JOINTS.find((item) => item.id === joint)?.label;
  return label ? `easy on ${label.toLowerCase()}` : "easy on a sore spot";
}

/** "no machines or no cables" → "no machines or cables": what a swap's kit was missing. */
export function kitWords(need: readonly string[] | null | undefined): string {
  const words = (need ?? []).map((id) => KIT_WORDS[id]).filter(Boolean);
  if (!words.length) return "not in your kit";
  return [words[0], ...words.slice(1).map((word) => word.replace(/^no /, ""))].join(" or ");
}

/** An exercise's name as the library shows it: "Barbell Bench Press - Medium Grip" → "Barbell Bench Press". */
export function libraryName(name: string): string {
  return name.replace(/\s+-\s+.*$/, "").replace(/\s*\([^)]*\)/g, "").trim();
}

/** What fitting changed, as the well lists it: a line per swap, the bike, rounds; and what time left out. */
export interface FittedWords {
  lines: string[];
  /** "Left out to fit 45 min: Face Pull · Plank", or "". */
  dropped: string;
  swaps: number;
  out: number;
}

/** The minutes a Gym or Hybrid plan is fitted to: the written time, or yours when it's shorter (server `Limit`). */
export function fitLimit(plan: Pick<LibraryPlan, "minutes">, training: Pick<TrainingSettings, "minutes">): number {
  return Math.min(plan.minutes, training.minutes);
}

export function fittedWords(plan: LibraryPlan, limit: number, nameOf: (id: string) => string): FittedWords {
  const name = (id: string | null) => libraryName(nameOf(id ?? ""));
  const lines: string[] = [];
  const dropped: string[] = [];
  let swaps = 0;
  let out = 0;
  const add = (line: string) => { if (!lines.includes(line)) lines.push(line); };
  for (const change of plan.fit.changes) {
    if (change.why === "bike") {
      swaps++;
      add(`Runs go on the bike for the same minutes · ${easyWords(change.joint)}`);
    } else if (change.why === "time") {
      out++;
      const gone = name(change.from);
      if (!dropped.includes(gone)) dropped.push(gone);
    } else if (change.why === "rounds") {
      out++;
      add(`${change.workout}: ${change.rounds} ${change.rounds === 1 ? "round" : "rounds"} to fit ${limit} min`);
    } else {
      const why = change.why === "easy" ? easyWords(change.joint) : kitWords(change.need);
      if (change.to) {
        swaps++;
        add(`${name(change.from)} → ${name(change.to)} · ${why}`);
      } else {
        out++;
        add(`${name(change.from)} left out · ${why}`);
      }
    }
  }
  return { lines, dropped: dropped.length ? `Left out to fit ${limit} min: ${dropped.join(" · ")}` : "", swaps, out };
}

/** The list row's fit, at a glance: "Fits your kit and time", "2 swaps · 1 left out for you", "Most of it needs other kit". */
export function fitLine(plan: LibraryPlan): string {
  if (plan.kind === "mobility") return "Fits: no kit needed";
  if (plan.fit.poor.length) return "Most of it needs other kit";
  const words = fittedWords(plan, 0, (id) => id);
  if (plan.kind === "cardio") return words.swaps ? "On the bike for you" : "Fits as written";
  if (!words.swaps && !words.out) return "Fits your kit and time";
  const parts = [words.swaps ? `${words.swaps} ${words.swaps === 1 ? "swap" : "swaps"}` : "", words.out ? `${words.out} left out` : ""];
  return `${parts.filter(Boolean).join(" · ")} for you`;
}

/** The well's heading: "Not a good fit", "Fitted to you" or "Nothing to change". */
export function fitTitle(plan: LibraryPlan): string {
  if (plan.fit.poor.length) return "Not a good fit";
  return plan.fit.changes.length ? "Fitted to you" : "Nothing to change";
}

export const LEVEL_WORDS: Record<Experience, string> = {
  new: "New to lifting",
  some: "Some experience",
  experienced: "A year or more",
};

/** The list row's last line: "~50 min · New to lifting · Fits your kit and time"; a Cardio plan's weeks; Mobility's no level. */
export function rowLine(plan: LibraryPlan): string {
  const middle = plan.kind === "cardio" ? (plan.weeks ? `${plan.weeks} weeks` : "") : plan.kind === "mobility" ? "" : LEVEL_WORDS[plan.level];
  return [`~${plan.fit.minutes} min`, middle, fitLine(plan)].filter(Boolean).join(" · ");
}

/** A plan for a year or more, looked at by someone new to lifting: say so, and where to start instead. */
export function levelNote(plan: Pick<LibraryPlan, "kind" | "level">, experience: Experience): string {
  if (plan.kind !== "gym" || plan.level !== "experienced" || experience !== "new") return "";
  return "Made for a year or more of lifting. New to it? First steps, or Build it for me, starts gentler.";
}

/** n of these days, as far apart as they go, the first and last kept (server `PlanLibrary.Spread`). */
export function spread<T>(items: readonly T[], count: number): T[] {
  if (count >= items.length) return [...items];
  return Array.from({ length: count }, (_, at) => items[Math.round((at * (items.length - 1)) / Math.max(1, count - 1))]);
}

/**
 * The days a written plan opens on: its kind's plan's days when they're as many; else its own week when no other
 * plan has those days; else free days, spread, when there are enough; else its own week.
 */
export function defaultDays(plan: Pick<LibraryPlan, "kind" | "days" | "sample">, plans: readonly Plan[]): number[] {
  const same = plans.find((item) => kindOfPlan(item) === plan.kind);
  if (same && same.weekdays.length === plan.days) return [...same.weekdays].sort((a, b) => a - b);
  const taken = new Set(plans.filter((item) => kindOfPlan(item) !== plan.kind).flatMap((item) => item.weekdays));
  if (!plan.sample.some((day) => taken.has(day))) return [...plan.sample];
  const free = [0, 1, 2, 3, 4, 5, 6].filter((day) => !taken.has(day));
  return free.length >= plan.days ? spread(free, plan.days) : [...plan.sample];
}

const TIMES = ["", "once", "twice"];
const timesAWeek = (count: number) => `${TIMES[count] ?? `${count} times`} a week`;
const listWords = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * Under the days: what a different count does. Gym and Hybrid workouts take turns, so they come round more or less
 * often; Cardio and Mobility have a workout a day, so one comes more often or is left out. Then the days another
 * plan has too. A shared plan was made for the days it was shared with (`sharedWith`); an imported one says its own
 * `lead` ("The plan says Mon, Wed and Fri.").
 */
export function dayNote(plan: LibraryPlan, picked: readonly number[], beside: readonly Plan[], sharedWith = false, lead?: string): string {
  const made = plan.days;
  const have = picked.length;
  const shared = [...picked].sort((a, b) => a - b).filter((day) => beside.some((item) => item.weekdays.includes(day)));
  const both = shared.length ? ` ${shared.map(DAY).join(", ")} would have both: fine, if you have the time.` : "";
  lead ??= `Made for ${made} ${made === 1 ? "day" : "days"}${sharedWith ? ", the days it was shared with" : ""}.`;
  if (have === made || !have) return `${lead}${both}`;
  if (!scratchKind(plan.kind)) {
    const what = have > made ? "the workouts keep taking turns, so each comes round more often" : "each comes round less often";
    return `${lead} With ${have}, ${what}.${both}`;
  }
  const names = plan.fit.workouts.map((item) => item.name);
  if (names.length === 1) return `${lead} With ${have}, ${names[0]} comes ${timesAWeek(have)}.${both}`;
  if (have > names.length) {
    const again = [...new Set(Array.from({ length: have - names.length }, (_, at) => names[at % names.length]))];
    return `${lead} With ${have}, ${listWords(again)} ${again.length === 1 ? "comes" : "come"} twice a week.${both}`;
  }
  const kept = new Set(spread(names.map((_, at) => at), have));
  const gone = names.filter((_, at) => !kept.has(at));
  return `${lead} With ${have}, ${listWords(gone)} ${gone.length === 1 ? "is" : "are"} left out.${both}`;
}

/** The first of the days from today: "today", or "Thu". */
export function startDay(picked: readonly number[], today: number): string {
  const sorted = [...picked].sort((a, b) => a - b);
  const next = sorted.find((day) => day >= today) ?? sorted[0];
  return next === today ? "today" : DAY(next);
}

/** Use this plan's toast: "First steps starts Thu · Upper / Lower is under Past plans". */
export function startText(name: string, day: string, replaced: string | null): string {
  return `${name} starts ${day}${replaced ? ` · ${replaced} is under Past plans` : ""}`;
}

/** The plan a new one of this kind replaces, by name, or null. */
export function replacedName(kind: PlanKindId, plans: readonly Plan[]): string | null {
  const same = plans.find((item) => kindOfPlan(item) === kind);
  return same ? planName(same) : null;
}

/** Explore's splits, built from your answers, under the written plans: Gym's splits, Hybrid's Hyrox. */
export function builtSplits(kind: PlanKindId): PlanKind[] {
  if (kind === "gym") return PLAN_KINDS.filter((item) => item.split !== "hyrox" && item.split !== "custom");
  if (kind === "hybrid") return PLAN_KINDS.filter((item) => item.split === "hyrox");
  return [];
}

/** Your training as the library fits to it: the using line, with Go easy on. */
export function youLine(training: TrainingSettings): string {
  const easy = JOINTS.filter((item) => training.goEasy.includes(item.id)).map((item) => item.label.toLowerCase());
  return [usingLine(training), easy.length ? `easy on ${listWords(easy)}` : ""].filter(Boolean).join(" · ");
}

/** Add a plan's Pick a plan line: "5 written plans, fitted to your kit and time"; before the library loads, no count. */
export function pickLine(kind: PlanKindId, count: number | null): string {
  const what = count ? `${count} written ${count === 1 ? "plan" : "plans"}` : "Written plans";
  return `${what}, fitted to your ${kind === "mobility" ? "days and time" : "kit and time"}`;
}

/** A new plan's block, in weeks (server `PlanRules.BlockWeeks`). */
export const BLOCK_WEEKS = 6;

/** The detail's third number: a Gym or Hybrid plan's block, Cardio's weeks, Mobility's review. */
export function thirdStat(plan: Pick<LibraryPlan, "kind" | "weeks">): { label: string; value: string } {
  if (plan.kind === "cardio" && plan.weeks) return { label: "Weeks", value: `${plan.weeks}` };
  if (scratchKind(plan.kind)) return { label: "Review", value: `Every ${NUMBERS.review.periodWeeks} weeks` };
  return { label: "Block", value: `${BLOCK_WEEKS} weeks` };
}
