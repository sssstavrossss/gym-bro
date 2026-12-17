// Sharing a plan (docs/training.md → Sharing a plan): a link that opens the plan fitted to whoever opens it, the plan
// as plain text for any chat, and a library page's own link. The server keeps the links; this words them.
import { asSent } from "./growth";
import { BLOCK_WEEKS, libraryName, type LibraryFit, type LibraryPlan } from "./library";
import { kindName, planName, PLAN_KINDS, scratchKind, type PlanExercise, type PlanGoal, type PlanKindId, type PlanWorkout, type Split } from "./plan";
import { picksText } from "./priorities";
import { weekRows } from "./runWeeks";

/** A plan's live link, as its sheet has it (server `PlanShareView`). */
export interface PlanShare {
  token: string;
  createdAt: string;
  /** How many people started a plan from it. */
  started: number;
}

/** The plan you started from a link, and the day it began. */
export interface SharedStart {
  planId: string;
  on: string;
}

/** A shared plan as its link opens it (server `SharedPlanView`): the plan, fitted to you; never the sharer's own things. */
export interface SharedPlan {
  token: string;
  kind: PlanKindId;
  /** Its own name; null names it by its split (`sharedName`). */
  name: string | null;
  split: Split;
  goal: PlanGoal;
  log: "sets" | "session";
  /** The days it was shared with (0 = Monday). */
  weekdays: number[];
  minutes: number;
  blockWeeks: number;
  lighterWeek: boolean;
  priorities: string[];
  /** The library plan it shares as written, or null. */
  library: string | null;
  weeks: number | null;
  fit: LibraryFit;
  /** Your own plan, when the link is yours. */
  mine?: string | null;
  /** The plan you already started from it. */
  started?: SharedStart | null;
  /** The plan you kept under Imported from it (Save for later). */
  saved?: string | null;
}

// ---------- Links ----------

/** A plan's link: `/p/` and its code. */
export const shareLink = (token: string, origin: string) => `${origin}/p/${token}`;
/** A library page's link: it opens that page, fitted to whoever opens it. Nothing is kept for it. */
export const libraryLink = (id: string, origin: string) => `${origin}/library/${id}`;

/** What a link opened the app on: a shared plan by its code, or a library page. */
export type OpenedLink = { kind: "share"; token: string } | { kind: "library"; id: string };

const SHARE_PATH = /^\/p\/([A-Za-z0-9]{12})\/?$/;
const LIBRARY_PATH = /^\/library\/([a-z0-9-]{1,60})\/?$/;

/** The link a path is, or null: `/p/k7Gm2xQ9aBc4`, `/library/start-running`. */
export function parseLink(path: string): OpenedLink | null {
  const share = SHARE_PATH.exec(path);
  if (share) return { kind: "share", token: share[1] };
  const library = LIBRARY_PATH.exec(path);
  return library ? { kind: "library", id: library[1] } : null;
}

// ---------- The share menu ----------

/** The menu's heading line: what goes, and what stays. A library page's link just opens the page. */
export function shareWhat(library: boolean): string {
  return library ? "Opens this page for them, fitted to them." : "Its workouts, days and rules, fitted to whoever opens it. Your weights, history and notes stay yours.";
}

/** "Link made 3 Dec · 2 started from it", with the day the link was made where you are. */
export function linkLine(share: PlanShare, madeOn: string, dayMonth: (iso: string) => string): string {
  return `Link made ${dayMonth(madeOn)}${share.started ? ` · ${share.started} started from it` : ""}`;
}

// ---------- The plan as text ----------

/** What Copy as text needs of a plan: the running one, a past one's last version, or a library page fitted to you. */
export interface TextPlan {
  name: string;
  kind: string;
  goal: PlanGoal;
  weekdays: readonly number[];
  minutes: number;
  blockWeeks?: number;
  lighterWeek?: boolean;
  priorities?: readonly string[];
  workouts: readonly PlanWorkout[];
}

const GOAL_WORDS: Record<string, string> = { muscle: "build muscle", strength: "get stronger", fitness: "fitness", hyrox: "Hyrox" };
const FORMAT_WORDS: Record<string, string> = { for_time: "for time", emom: "EMOM", amrap: "AMRAP" };

/** "grows legs first", "leans toward upper body", both; "" for Balanced. */
export function growsWords(priorities: readonly string[] | null | undefined): string {
  const small = picksText(priorities, ["group", "muscle"]);
  const area = picksText(priorities, ["area"]);
  return [small ? `grows ${small} first` : "", area ? `leans toward ${area}` : ""].filter(Boolean).join(" and ");
}

/** "45 s", "20 min", "5 km": a hold's or a run's target. */
function timeWords(seconds: number): string {
  return seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/** One exercise in a line: "Barbell Squat 3 × 5–8", "Plank 3 × 45 s", "Run 5 km". */
export function exerciseText(exercise: PlanExercise, name: string): string {
  const reps = exercise.repMin != null ? (exercise.repMax != null && exercise.repMax !== exercise.repMin ? `${exercise.repMin}–${exercise.repMax}` : `${exercise.repMin}`) : "";
  const what = exercise.seconds ? timeWords(exercise.seconds) : exercise.metres ? (exercise.metres >= 1000 ? `${exercise.metres / 1000} km` : `${exercise.metres} m`) : reps;
  if (!what) return `${name} ${exercise.sets} ${exercise.sets === 1 ? "set" : "sets"}`;
  return exercise.sets === 1 && !reps ? `${name} ${what}` : `${name} ${exercise.sets} × ${what}`;
}

/** An ordinary week's: the sets as made, before growth, and nothing a priority brought in. */
function ordinary(workout: PlanWorkout): PlanExercise[] {
  return workout.exercises.filter((item) => !item.added).map(asSent);
}

/** A workout's exercises, a circuit on one line: "• Face Pull 2 × 12–20 + Lateral Raise 2 × 12–20 (superset)". */
function exerciseLines(workout: PlanWorkout, nameOf: (id: string) => string): string[] {
  const groups: PlanExercise[][] = [];
  for (const exercise of ordinary(workout)) {
    if (exercise.superset && groups.length) groups[groups.length - 1].push(exercise);
    else groups.push([exercise]);
  }
  return groups.map((group) => {
    const head = group[0];
    const words = group.map((item) => exerciseText(item, libraryName(nameOf(item.exerciseId)))).join(" + ");
    const clock = head.format ? `${FORMAT_WORDS[head.format] ?? head.format}${head.minutes ? ` ${head.minutes} min` : ""}` : "";
    const tag = clock || (group.length > 2 ? "circuit" : group.length === 2 ? "superset" : "");
    return `• ${words}${tag ? ` (${tag})` : ""}`;
  });
}

/**
 * Copy as text: the plan in plain lines for any chat, and the link last when it has one. No link is made for it, and
 * nothing is kept: it's only text.
 */
export function planText(plan: TextPlan, nameOf: (id: string) => string, link: string | null): string {
  const days = plan.weekdays.length;
  const blocks = !scratchKind(plan.kind);
  const out = [`${plan.name} · a ${kindName(plan.kind as PlanKindId)} plan`];
  out.push([`${days} ${days === 1 ? "day" : "days"} a week`, `~${plan.minutes} min`, ...(blocks ? [GOAL_WORDS[plan.goal] ?? plan.goal] : [])].join(" · "));
  if (blocks) {
    const weeks = plan.blockWeeks ?? BLOCK_WEEKS;
    const grows = growsWords(plan.priorities);
    out.push([`${weeks}-week blocks${plan.lighterWeek === false ? "" : ", the last one lighter"}`, ...(grows ? [grows] : [])].join(" · "));
  }
  out.push("");
  const weeks = weekRows(plan.workouts);
  if (weeks.length) {
    for (const row of weeks) out.push(`Week ${row.week} · ${row.words}${row.minutes ? ` · ~${row.minutes} min` : ""}`);
    out.push("");
  } else {
    for (const workout of plan.workouts) {
      out.push(`${workout.name} · ~${workout.minutes} min`, ...exerciseLines(workout, nameOf), "");
    }
  }
  if (link) out.push(`Open it in Gym Bro: ${link}`);
  else out.pop();
  return out.join("\n");
}

/** Copy as text's toast: "Copied · Upper / Lower as text, 4 workouts"; a plan by weeks counts its weeks. */
export function copiedText(plan: TextPlan): string {
  const weeks = weekRows(plan.workouts).length;
  const count = weeks || plan.workouts.length;
  const what = weeks ? (count === 1 ? "week" : "weeks") : count === 1 ? "workout" : "workouts";
  return `Copied · ${plan.name} as text, ${count} ${what}`;
}

// ---------- A shared plan, opened ----------

/** Its name: its own, or its split's ("Upper / Lower"), or its kind's. */
export function sharedName(shared: Pick<SharedPlan, "name" | "split" | "kind">): string {
  return planName(shared);
}

const listWords = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Its line under the name: "Build muscle · two upper days and two lower days"; "Cardio · 3 workouts". */
export function sharedFor(shared: SharedPlan): string {
  const count = new Set(shared.fit.workouts.map((item) => item.name)).size;
  const workouts = `${count} ${count === 1 ? "workout" : "workouts"}`;
  if (scratchKind(shared.kind)) return `${kindName(shared.kind)} · ${workouts}`;
  const split = shared.split !== "custom" ? PLAN_KINDS.find((item) => item.split === shared.split)?.line : null;
  return `${capital(GOAL_WORDS[shared.goal] ?? shared.goal)} · ${split ? split.charAt(0).toLowerCase() + split.slice(1) : workouts}`;
}

/** How it works: its workouts taking turns, its blocks, what it grows first. */
export function sharedHow(shared: SharedPlan): string {
  const names = [...new Set(shared.fit.workouts.map((item) => item.name))];
  const out: string[] = [];
  if (scratchKind(shared.kind)) out.push(names.length === 1 ? `${names[0]} on each of its days.` : `A workout for each of its days: ${listWords(names)}.`);
  else {
    out.push(names.length === 1 ? `${names[0]} each time.` : `${listWords(names)} take turns.`);
    out.push(`${BLOCK_WEEKS}-week blocks${shared.lighterWeek ? ", the last one lighter" : ""}.`);
    const grows = growsWords(shared.priorities);
    if (grows) out.push(`It ${grows}: more sets there in each step week.`);
  }
  if (shared.log === "session" && !scratchKind(shared.kind)) out.push("Its workouts log just the session.");
  return out.join(" ");
}

/** The page's note under its line: a shared plan, fitted to you, theirs staying theirs. */
export const SHARED_NOTE = "A plan shared with you: its workouts, days and rules, fitted to your kit and time. Their weights and history stay with them.";

/**
 * The shared plan as the library's page shows one (PlansSheet): a library plan shared as written keeps its own words
 * (`written`), any other is worded from the plan.
 */
export function sharedAsLibrary(shared: SharedPlan, written: LibraryPlan | null): LibraryPlan {
  return {
    id: shared.library ?? `shared:${shared.token}`,
    kind: shared.kind,
    name: written?.name ?? sharedName(shared),
    goal: shared.goal,
    level: written?.level ?? "some",
    days: shared.weekdays.length,
    sample: [...shared.weekdays].sort((a, b) => a - b),
    minutes: shared.minutes,
    for: written?.for ?? sharedFor(shared),
    how: written?.how ?? sharedHow(shared),
    priorities: shared.priorities,
    log: shared.log,
    weeks: shared.weeks,
    next: null,
    fit: shared.fit,
  };
}

/** The footer, once you started it: "You started it on 3 Dec. It's your plan now, and it doesn't change when theirs does." */
export function startedLine(on: string, dayMonth: (iso: string) => string): string {
  return `You started it on ${dayMonth(on)}. It's your plan now, and it doesn't change when theirs does.`;
}

// ---------- What the toasts say ----------

/** Send a link on a computer, or a phone without a share sheet. */
export const LINK_COPIED = "Link copied · anyone signed in to Gym Bro can open it";
export const LINK_STOPPED = "Link stopped · it no longer opens";
export const COPY_FAILED = "Couldn't copy it: the browser wouldn't let it";
/** Your own plan's link, opened: here's the plan. */
export const OWN_LINK = "That's your own plan's link: here it is";
