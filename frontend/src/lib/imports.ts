// Importing a plan (docs/training.md → Importing a plan): a plan read from your words, photos or a PDF, or made from
// the workouts you repeat, checked, then kept under Imported in Plans. The server reads, fits and keeps it; this words it.
import { addDays } from "./dates";
import { libraryName, type LibraryChange, type LibraryFit, type LibraryPlan } from "./library";
import { kindName, kindOfPlan, planName, prescription, scratchKind, WEEKDAYS, weekdayOf, type Plan, type PlanExercise, type PlanGoal, type PlanKindId, type PlanWorkout } from "./plan";
import type { RaceType } from "./race";
import { eachRange, endsWithRace, isRunName, type RunPart, type RunTarget } from "./runWeeks";
import { parseLink, type OpenedLink } from "./share";
import { NUMBERS } from "./trainingNumbers";
import { clock } from "./workout";

/** Where an imported plan came from: read from text, photos or a PDF, made from your workouts, or saved from a link. */
export type ImportSource = "text" | "photos" | "pdf" | "workouts" | "link";

/** What the plan says that isn't kept (server `NotKeptKinds`): `later` weeks past the most kept, a week's `extra` session. */
export type NotKeptKind = "load" | "progression" | "deload" | "tempo" | "weeks" | "notes" | "later" | "extra";

/**
 * One exercise as the plan writes it (`written`) and the library exercise it is (null: none yet). Sets, reps, a hold's
 * seconds or a distance, and the rest when the plan gives one. `out`: left out by you.
 */
export interface ImportedExercise {
  written: string;
  exerciseId: string | null;
  sets: number;
  repMin?: number | null;
  repMax?: number | null;
  seconds?: number | null;
  metres?: number | null;
  rest?: number | null;
  superset?: boolean;
  out?: boolean;
  format?: string | null;
  minutes?: number | null;
}

export interface ImportedWorkout {
  name: string;
  /** None for a Cardio session. */
  exercises: ImportedExercise[];
  minutes?: number | null;
}

export interface NotKept {
  kind: NotKeptKind;
  /** In the plan's words: "RPE 8 and 75%". */
  words: string;
}

/** One session of an imported Cardio plan's week (server `WrittenRun`): minutes, repeats, pieces, a distance or words. */
export interface WrittenRun {
  minutes?: number | null;
  reps?: number | null;
  on?: number | null;
  off?: number | null;
  km?: number | null;
  parts?: RunPart[] | null;
  words?: string | null;
  added?: boolean;
  race?: boolean;
}

/** A week of an imported Cardio plan: a session for each workout, in order. */
export interface WrittenWeek {
  runs: WrittenRun[];
  easier?: boolean;
}

/**
 * A plan as the check page shows it and as it's saved. `weekdays` are the days it names (0 = Monday), or none. A Cardio
 * plan keeps its `weeks` (step C3c) and the brisk walk before every run (`warmUp` minutes).
 */
export interface ImportDraft {
  kind: PlanKindId;
  name: string;
  weekdays: number[];
  workouts: ImportedWorkout[];
  notKept?: NotKept[] | null;
  weeks?: WrittenWeek[] | null;
  warmUp?: number | null;
}

/** The draft fitted to you: its goal, longest workout, the days it starts on, and its workouts as you'd do them. */
export interface ImportFit {
  goal: PlanGoal;
  minutes: number;
  days: number[];
  fit: LibraryFit;
}

/** `POST /plans/import/read`: what was read, fitted, and the reads left today. */
export interface PlanRead {
  draft: ImportDraft;
  fit: ImportFit;
  source: "text" | "photos" | "pdf";
  photos: number | null;
  left: number;
}

/** What a plan from your workouts left out: workouts done once, exercises done now and then, and workouts of another kind. */
export interface LeftOut {
  once: { name: string | null; on: string }[];
  rare: { exerciseId: string; done: number; of: number; workout: string }[];
  other: { kind: PlanKindId; count: number } | null;
}

/** `GET /plans/import/workouts`: a plan from the workouts you repeat, when there's enough to go on. */
export interface FromWorkouts {
  enough: boolean;
  /** Workouts of the kind in the weeks read, the weeks, and how many workouts repeat. */
  workouts: number;
  weeks: number;
  repeats: number;
  draft: ImportDraft | null;
  fit: ImportFit | null;
  leftOut: LeftOut;
}

/** A plan kept under Imported, fitted again to Your training, and the plan started from it while that's running. */
export interface ImportedPlan {
  id: string;
  kind: PlanKindId;
  name: string;
  source: ImportSource;
  photos: number | null;
  createdAt: string;
  updatedAt: string;
  draft: ImportDraft;
  fit: ImportFit;
  /** Cut to your time, as a link's plan was. */
  cutToTime: boolean;
  /** The library plan a link shared as written. */
  library: string | null;
  /** Its weeks: a library plan's, or an imported Cardio plan's. */
  weeks: number | null;
  inUse: { planId: string; since: string } | null;
}

/** Where the check page's plan comes from: a read, your workouts, or one kept under Imported. */
export type CheckOrigin = "read" | "workouts" | "saved";

const listWords = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const short = (day: number) => WEEKDAYS[day].slice(0, 3);

// ---------- Add a plan, and Plans ----------

/** Add a plan's Import a plan line. */
export function importWayLine(kind: PlanKindId): string {
  return `Paste it, or photos or a PDF of it. Or make it from your ${kind === "cardio" ? "runs and rides" : "workouts"}`;
}

/** Plans' filter: every plan, the library's, or yours. */
export type PlansFilter = "all" | "ours" | "imported";
export const PLANS_FILTERS: { value: PlansFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ours", label: "Written by us" },
  { value: "imported", label: "Imported" },
];
export const IMPORTED_LINE = "Yours: kept as you checked them, fitted to your kit and what you go easy on, not cut to your time.";
export const OURS_LINE = "Fitted to you: your days, kit, time and what you go easy on.";

/** "Imported 17 Dec · from your text", "Made 3 Dec from your workouts", "Saved 12 Dec · from a link". `on` is the local date. */
export function fromLine(plan: Pick<ImportedPlan, "source" | "photos">, on: string, dayMonth: (iso: string) => string): string {
  const date = dayMonth(on);
  if (plan.source === "workouts") return `Made ${date} from your workouts`;
  if (plan.source === "link") return `Saved ${date} · from a link`;
  return `Imported ${date} · ${sourceWords(plan.source, plan.photos)}`;
}

/** "from your text", "from 2 photos", "from a PDF". */
export function sourceWords(source: ImportSource, photos: number | null): string {
  if (source === "photos") return photos && photos > 1 ? `from ${photos} photos` : "from a photo";
  if (source === "pdf") return "from a PDF";
  if (source === "workouts") return "from your workouts";
  if (source === "link") return "from a link";
  return "from your text";
}

/** What fitting changed, counted: swaps, and exercises left out for kit or a joint (time never cuts an import). */
function fitCounts(changes: readonly LibraryChange[]): { swaps: number; out: number } {
  let swaps = 0;
  let out = 0;
  for (const change of changes) {
    if (change.why === "bike" || change.to) swaps++;
    else out++;
  }
  return { swaps, out };
}

/**
 * The Imported row's last line: "~65 min · 4 swaps · 1 left out for you", "~55 min · as you did it"; a plan with weeks
 * "12 weeks · ~20 min–1 h 56 · Fits as written".
 */
export function importedRowLine(plan: Pick<ImportedPlan, "kind" | "source" | "fit" | "cutToTime"> & { weeks?: number | null }): string {
  const range = plan.weeks ? eachRange(plan.fit.fit.workouts) : "";
  const minutes = range ? `${plural(plan.weeks!, "week")} · ${range}` : `~${plan.fit.minutes} min`;
  if (plan.source === "workouts") return `${minutes} · as you did it`;
  const { swaps, out } = fitCounts(plan.fit.fit.changes);
  if (!swaps && !out) {
    const fits = plan.kind === "mobility" ? "Fits: no kit needed" : plan.kind === "cardio" ? "Fits as written" : plan.cutToTime ? "Fits your kit and time" : "Fits your kit";
    return `${minutes} · ${fits}`;
  }
  const parts = [swaps ? plural(swaps, "swap") : "", out ? `${out} left out` : ""].filter(Boolean);
  return `${minutes} · ${parts.join(" · ")} for you`;
}

/** The days a plan's row says: "3 days". */
export function daysTag(plan: Pick<ImportedPlan, "draft" | "fit">): string {
  const days = (plan.draft.weekdays.length || plan.fit.days.length);
  return plural(days, "day");
}

/** Imported, empty: what to say, and the way in. */
export function emptyImported(kind: PlanKindId): { title: string; line: string } {
  return { title: `No imported ${kindName(kind)} plans yet`, line: "Paste one, add photos or a PDF of it, or make one from your workouts." };
}

/** Add a plan's Pick a plan line with imports: "5 written by us and 2 you imported, fitted to you". */
export function pickWithImports(count: number | null, imported: number): string {
  const ours = count === null ? "Written plans" : `${count} written by us`;
  return `${ours} and ${imported} you imported, fitted to you`;
}

/** Save for later's toast. */
export const savedText = (name: string) => `${name} saved under Imported`;

// ---------- Import a plan ----------

/** From your workouts, on the import sheet: what there is, or why there isn't enough yet. */
export function fromWorkoutsRow(found: Pick<FromWorkouts, "enough" | "workouts" | "weeks" | "repeats" | "draft">, kind: PlanKindId): { title: string; line: string } {
  const weeks = found.weeks || NUMBERS.imports.weeks;
  const what = kind === "cardio" ? (found.workouts === 1 ? "run or ride" : "runs and rides") : found.workouts === 1 ? "workout" : "workouts";
  if (!found.enough || !found.draft) {
    const none = found.workouts ? `${found.workouts} ${what} in your latest ${weeks} weeks, ${found.repeats ? `${found.repeats} done twice` : "none done twice"}.` : `No ${kind === "cardio" ? "runs or rides" : `${kindName(kind)} workouts`} in your latest ${weeks} weeks.`;
    const instead = scratchKind(kind) ? "Log a few more weeks, or start one from scratch." : "Log a few more weeks, or let Build it for me make one.";
    return { title: "Not enough to go on yet", line: `${none} ${instead}` };
  }
  const names = found.draft.workouts.map((item) => item.name);
  const repeat = names.length === 1 ? `${names[0]} repeats` : `${listWords(names)} repeat`;
  return { title: "Make it from what you do", line: `${found.workouts} ${what} in your latest ${weeks} weeks: ${repeat}` };
}

/** What's wrong with these files before anything is sent, or "". */
export function filesProblem(photos: number, pdfs: number, pdfBytes: number): string {
  const limits = NUMBERS.imports;
  if (photos && pdfs) return "Add photos or a PDF, not both.";
  if (pdfs > 1) return "One PDF at a time.";
  if (photos > limits.maxPhotos) return `Up to ${limits.maxPhotos} photos at a time.`;
  if (pdfBytes > limits.maxPdfBytes) return `That PDF is over ${Math.floor(limits.maxPdfBytes / 1_000_000)} MB. Add photos of its pages instead.`;
  return "";
}

/** Too many words to send, or "". */
export function textProblem(text: string): string {
  const max = NUMBERS.imports.maxText;
  return text.trim().length > max ? `That's a lot of words. Keep it under ${max.toLocaleString("en-GB")} characters, or add photos of the plan.` : "";
}

/** A Gym Bro link pasted alone, to open instead of reading: a shared plan or a library page on this site. */
export function pastedLink(text: string, host: string): OpenedLink | null {
  const words = text.trim();
  if (!words || /\s/.test(words)) return null;
  try {
    const url = new URL(words);
    return url.host === host ? parseLink(url.pathname) : null;
  } catch {
    return null;
  }
}

export const LINK_OPENED = "That's a Gym Bro link: here's the plan";

/** What a plan to paste looks like, for the kind. */
export function exampleLine(kind: PlanKindId): string {
  if (kind === "cardio") return "Like: “Tue: 5 × 3 min run, 2 min walk. Thu: 30 min easy. Sat: 45 min long run”";
  if (kind === "mobility") return "Like: “Mon Wed Fri: hip flexor stretch 2 × 45 s, cat-cow 2 × 10, thread the needle 2 × 8…”";
  if (kind === "hybrid") return "Like: “Mon Strength: squat 4×5, row 3×8… Thu Stations: 1 km run, 50 wall balls, 1 km run…”";
  return "Like: “Mon Push: bench 4×6–8, incline DB press 3×10… Wed Pull: pull-ups 4×8…”";
}

// ---------- The check page ----------

/** The page's plan as the library's helpers take one (days, fitting, the third number). */
export function asLibrary(draft: ImportDraft, fit: ImportFit, id = "import"): LibraryPlan {
  const sample = draft.weekdays.length ? [...draft.weekdays] : [...fit.days];
  return {
    id,
    kind: draft.kind,
    name: draft.name,
    goal: fit.goal,
    level: "some",
    days: sample.length,
    sample,
    minutes: fit.minutes,
    for: "",
    how: "",
    priorities: [],
    log: draft.kind === "cardio" ? "session" : "sets",
    weeks: weeksOf(draft) || null,
    next: null,
    fit: fit.fit,
  };
}

/** An imported Cardio plan's weeks, 0 for any other. */
export const weeksOf = (draft: Pick<ImportDraft, "kind" | "weeks">) => (draft.kind === "cardio" ? draft.weeks?.length ?? 0 : 0);

/** "runs" when every workout is a run by its name, else "sessions". */
const runsWord = (names: readonly string[]) => (names.every(isRunName) ? "runs" : "sessions");

/** "3 a week", "4 sessions a week", "3 a week, then 4 from week 4", "3 to 4 a week": the sessions the plan writes. */
function perWeek(draft: ImportDraft): string {
  const counts = (draft.weeks ?? []).map((week) => week.runs.filter((run) => !run.added).length);
  const top = Math.max(...counts);
  const low = Math.min(...counts);
  const what = runsWord(draft.workouts.map((item) => item.name)) === "runs" ? "" : " sessions";
  if (top === low) return `${top}${what} a week`;
  const from = counts.indexOf(top);
  if (counts.every((count, at) => (at < from ? count === counts[0] : count === top))) return `${counts[0]}${what} a week, then ${top} from week ${from + 1}`;
  return `${low} to ${top}${what} a week`;
}

/** Exercises that are in the plan's words (not counting what's left out). */
const countExercises = (draft: ImportDraft) => draft.workouts.reduce((sum, item) => sum + item.exercises.length, 0);

/** "3 workouts, 15 exercises"; a Cardio plan's sessions alone; with weeks "9 weeks of runs, 3 a week". */
function sizeWords(draft: ImportDraft): string {
  const weeks = weeksOf(draft);
  if (weeks) return `${plural(weeks, "week")} of runs, ${perWeek(draft)}`;
  const exercises = countExercises(draft);
  return [plural(draft.workouts.length, "workout"), exercises ? plural(exercises, "exercise") : ""].filter(Boolean).join(", ");
}

/** The page's first line: "Read from your text: 3 workouts, 15 exercises", "Imported 17 Dec from your text: …". */
export function leadLine(draft: ImportDraft, origin: CheckOrigin, source: ImportSource, photos: number | null, made: { on: string; dayMonth: (iso: string) => string } | null, found?: Pick<FromWorkouts, "workouts" | "weeks" | "repeats">): string {
  if (origin === "workouts" && found) return `From your latest ${found.weeks} weeks: ${plural(found.workouts, "workout")}, ${found.repeats} that ${found.repeats === 1 ? "repeats" : "repeat"}`;
  const size = sizeWords(draft);
  if (origin === "saved" && made) {
    const date = made.dayMonth(made.on);
    if (source === "workouts") return `Made ${date} from your workouts: ${size}`;
    if (source === "link") return `Saved ${date} from a link: ${size}`;
    return `Imported ${date} ${sourceWords(source, photos)}: ${size}`;
  }
  const from = source === "pdf" ? "your PDF" : source === "photos" ? (photos && photos > 1 ? `${photos} photos` : "your photo") : "your text";
  return `Read from ${from}: ${size}`;
}

/** Under the lead: what to do on this page; a plan with weeks says how it follows them. */
export function leadNote(origin: CheckOrigin, source: ImportSource, draft?: Pick<ImportDraft, "kind" | "weeks" | "workouts">): string {
  if (draft && weeksOf(draft)) {
    const runs = runsWord(draft.workouts.map((item) => item.name));
    const follows = `It follows its weeks, as Start running does: a week moves on once its ${runs} are done, so a missed one waits.`;
    return origin === "read" ? `${follows} Something read wrong? ‹ takes you back to your words.` : follows;
  }
  if (origin === "read") return "Check it against yours. Tap an exercise to change it. Something read wrong? ‹ takes you back to your words.";
  if (origin === "workouts") return "Your names, your usual exercises, sets, reps and rests. Tap an exercise to change it.";
  if (source === "workouts") return "As you did it. Tap an exercise to change it: changes are kept.";
  return "Fitted again each time you open it, so a change to Your training shows. Tap an exercise to change it: changes are kept.";
}

/** Exercises read with nothing in the library yet. */
export function missing(draft: ImportDraft): number {
  return draft.workouts.reduce((sum, workout) => sum + workout.exercises.filter((item) => !item.exerciseId && !item.out).length, 0);
}

/** "1 isn't in the library: pick one for it, or it's left out." — or a kept blank line, so nothing moves. */
export function missingLine(count: number): string {
  if (!count) return " ";
  return count === 1 ? "1 isn't in the library: pick one for it, or it's left out." : `${count} aren't in the library: pick one for each, or they're left out.`;
}

/** How the page's exercise row looks: in the plan, swapped or left out by fitting, not found yet, or left out by you. */
export type RowState = "kept" | "swapped" | "fitted-out" | "missing" | "out";

export interface CheckRow {
  state: RowState;
  /** The library's name (the swap's when fitting swapped it), or the plan's words in quotes when none. */
  name: string;
  /** "4 × 6–8 · 2:30", "Not in the library: pick one, or it's left out", "Left out", "Left out for you · no machines". */
  line: string;
  /** The plan's own words, when they aren't the library's name. */
  written: string | null;
}

const plain = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** A fitted exercise's numbers: "4 × 6–8 · 2:30"; a superset's "· with the one before". */
export function numbersLine(exercise: PlanExercise): string {
  const parts = [prescription(exercise)];
  if (exercise.restSeconds) parts.push(clock(exercise.restSeconds));
  if (exercise.superset) parts.push("with the one before");
  return parts.join(" · ");
}

/** The draft's numbers, when fitting gives none for it (it has no rest of its own until it's made). */
function draftNumbers(item: ImportedExercise): string {
  return prescription({
    exerciseId: item.exerciseId ?? "",
    sets: item.sets,
    repMin: item.repMin ?? null,
    repMax: item.repMax ?? null,
    seconds: item.seconds ?? null,
    metres: item.metres ?? null,
    restSeconds: item.rest ?? 0,
  });
}

/**
 * One exercise as the check page lists it: the plan's exercise, as fitting left it in `workout` (the fitted workout of
 * the same name, if any), with `why` wording a change ("no machines").
 */
export function checkRow(item: ImportedExercise, workout: string, fit: LibraryFit, nameOf: (id: string) => string, why: (change: LibraryChange) => string): CheckRow {
  const named = (id: string) => libraryName(nameOf(id));
  const quoted = `“${item.written}”`;
  if (item.out) return { state: "out", name: item.exerciseId ? named(item.exerciseId) : quoted, line: "Left out", written: item.exerciseId ? item.written : null };
  if (!item.exerciseId) return { state: "missing", name: quoted, line: "Not in the library: pick one, or it's left out", written: null };
  const id = item.exerciseId;
  const written = plain(item.written) && plain(item.written) !== plain(named(id)) && plain(item.written) !== plain(nameOf(id)) ? item.written : null;
  const change = fit.changes.find((each) => each.workout === workout && each.from === id && each.why !== "time" && each.why !== "rounds");
  if (change && !change.to && change.why !== "bike") return { state: "fitted-out", name: named(id), line: `Left out for you · ${why(change)}`, written };
  const shown = change?.to ?? id;
  const fitted = fit.workouts.find((each) => each.name === workout)?.exercises.find((each) => each.exerciseId === shown);
  const numbers = fitted ? numbersLine(fitted) : draftNumbers(item);
  if (change?.to) return { state: "swapped", name: named(change.to), line: numbers, written: item.written };
  return { state: "kept", name: named(id), line: numbers, written };
}

/** A workout's heading on the check page: "5 exercises · ~65 min"; a session's minutes alone. */
export function workoutHead(workout: ImportedWorkout, fitted: PlanWorkout | undefined, kind: PlanKindId): string {
  const kept = workout.exercises.filter((item) => item.exerciseId && !item.out).length;
  const minutes = fitted?.minutes ?? workout.minutes ?? null;
  const time = minutes ? `~${minutes} min` : "";
  if (!workout.exercises.length) return time;
  const what = kind === "mobility" ? (kept === 1 ? "hold" : "holds") : kept === 1 ? "exercise" : "exercises";
  return [`${kept} ${what}`, time].filter(Boolean).join(" · ");
}

/** How it works, as the library's page says it: how the workouts come round, and its time against yours. */
export function howLine(draft: ImportDraft, fit: ImportFit, origin: CheckOrigin, source: ImportSource, usualMinutes: number): string {
  const names = draft.workouts.map((item) => item.name);
  if (scratchKind(draft.kind)) {
    const what = names.length === 1 ? `${names[0]} on each day you pick.` : `${listWords(names)}, one a day on the days you pick.`;
    return `${what} Every ${NUMBERS.review.periodWeeks} weeks it looks back on how it went.`;
  }
  const turns = names.length === 1 ? `${names[0]} every time.` : `${listWords(names)} take turns${source === "workouts" ? ", in the order you do them" : ""}.`;
  const blocks = "6-week blocks, the last one lighter.";
  if (source === "workouts") return `${turns} ${blocks} Your weights carry on from your log.`;
  const time = fit.minutes > usualMinutes && origin !== "workouts" && source !== "link"
    ? ` Each is about ${fit.minutes} minutes, more than your usual ${usualMinutes}: it isn't cut to fit, since you chose it.`
    : ` Each is about ${fit.minutes} minutes.`;
  return `${turns} ${blocks}${time}`;
}

/** Not kept, a line each: "RPE 8 and 75%: your weights come from your log, and the first time from you." */
export function notKeptLines(notKept: readonly NotKept[] | null | undefined): string[] {
  const why: Record<NotKeptKind, string> = {
    load: "your weights come from your log, and the first time from you.",
    progression: "it grows by Gym Bro's rules instead.",
    deload: "Gym Bro's blocks end with their own lighter week.",
    tempo: "tempo isn't kept.",
    weeks: "its first ordinary week is kept.",
    notes: "notes aren't kept.",
    later: `a plan keeps up to ${NUMBERS.imports.maxWeeks} weeks. Import them as their own plan when you get there.`,
    extra: "that week has more sessions than the plan has days, so its shortest is left out.",
  };
  return (notKept ?? []).map((item) => `${item.words}: ${why[item.kind] ?? "it isn't kept."}`);
}

export const NOT_KEPT_AFTER = "After it starts it's your own plan: Edit plan opens every workout, and it grows and gets reviewed as every plan does.";
export const WEEKS_AFTER = "A week that felt Hard can be done again. After the last week it repeats, or you pick what's next.";
export const NOT_FITTED = "Not fitted: you already do these. After it starts it's your own plan, like any other.";

/** From your workouts' Left out well: workouts done once, exercises done now and then. */
export function leftOutLines(leftOut: LeftOut, nameOf: (id: string) => string, dayMonth: (iso: string) => string): string[] {
  const lines: string[] = [];
  if (leftOut.once.length) lines.push(`Done once: ${leftOut.once.map((item) => `${item.name ?? "A workout"} (${dayMonth(item.on)})`).join(", ")}`);
  if (leftOut.rare.length) lines.push(`Not often enough to keep: ${leftOut.rare.map((item) => `${libraryName(nameOf(item.exerciseId))} (${item.done} of ${item.of} in ${item.workout})`).join(", ")}`);
  return lines;
}

/** Workouts of another kind, left out: "Runs and rides: 9 in these weeks. Make a Cardio plan from them". */
export function otherLine(other: LeftOut["other"]): string {
  if (!other || other.count < 1) return "";
  const what = other.kind === "cardio" ? "Runs and rides" : other.kind === "mobility" ? "Mobility" : "Lifting";
  return `${what}: ${other.count} in these weeks. Make a ${kindName(other.kind)} plan from them`;
}

/** The days' note: what the plan says, a different count, and days another plan has too. A kept plan keeps its days. */
export function daysLead(draft: ImportDraft, source: ImportSource, fit: ImportFit, origin: CheckOrigin = "read"): string {
  const days = draft.weekdays.length ? draft.weekdays : fit.days;
  const named = listWords([...days].sort((a, b) => a - b).map(short));
  if (source === "workouts") return `You usually train ${named}.`;
  if (source === "link") return "Made for the days it was shared with.";
  if (origin === "saved" && draft.weekdays.length) return `Kept on ${named}.`;
  if (draft.weekdays.length) return `The plan says ${named}.`;
  if (draft.weeks?.some((week) => week.runs.some((run) => run.added))) return `It doesn't name days: ${plural(days.length, "day")}, the most it has in a week.`;
  return `It doesn't name days: ${plural(days.length, "day")} to start.`;
}

/** Above the buttons on a fresh check page: what Use it now does, and that it's kept either way. */
export function choiceNote(kind: PlanKindId, plans: readonly Plan[]): string {
  const same = plans.find((item) => kindOfPlan(item) === kind);
  const use = same ? `takes over from ${planName(same)}` : plans.length ? `runs beside ${listWords(plans.map(planName))}` : `is your ${kindName(kind)} plan`;
  return `Use it now and it ${use}. Either way it's kept under Imported.`;
}

/** Above Use this plan on a saved one: what it does to the plans running. */
export function keptNote(kind: PlanKindId, plans: readonly Plan[]): string {
  const same = plans.find((item) => kindOfPlan(item) === kind);
  if (same) return `It takes over from ${planName(same)}, which moves to Past plans.`;
  if (plans.length) return `It runs beside ${listWords(plans.map(planName))}, on the same week.`;
  return `It becomes your ${kindName(kind)} plan.`;
}

/** A saved plan in use: "It's your Gym plan, since 17 Dec." */
export function inUseLine(kind: PlanKindId, since: string, dayMonth: (iso: string) => string): string {
  return `It's your ${kindName(kind)} plan, since ${dayMonth(since)}.`;
}

/** Delete plan's confirm. */
export function deleteWords(name: string): { title: string; line: string } {
  return { title: `Delete ${name}?`, line: "It goes from Imported. If you've used it, it stays in Past plans with its history." };
}

/** The draft with one exercise changed: a match picked (numbers kept, back in) or left out. */
export function withExercise(draft: ImportDraft, workout: number, index: number, change: { exerciseId: string } | { out: true }): ImportDraft {
  return {
    ...draft,
    workouts: draft.workouts.map((item, at) => (at !== workout ? item : {
      ...item,
      exercises: item.exercises.map((exercise, place) => {
        if (place !== index) return exercise;
        return "out" in change ? { ...exercise, out: true } : { ...exercise, exerciseId: change.exerciseId, out: false };
      }),
    })),
  };
}

/** The plan's words for the exercise being matched: "“Landmine row”, as written". */
export function matchingLine(item: ImportedExercise): string {
  return `“${item.written}”, as written`;
}

/** A draft whose name is blank is named for where it came from. */
export function draftName(name: string, source: ImportSource): string {
  return name.trim() || (source === "workouts" ? "From your workouts" : "Imported plan");
}

/** Imported plans of a kind, newest first, as Plans lists them. */
export function importedOf(plans: readonly ImportedPlan[], kind: PlanKindId): ImportedPlan[] {
  return plans.filter((item) => item.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---------- A Cardio plan's weeks (step C3c) ----------

/** "Week 2", "Weeks 1 and 2", "Weeks 1 to 3", "Weeks 1, 3 and 5". */
function weeksSpan(weeks: readonly number[]): string {
  if (weeks.length === 1) return `Week ${weeks[0]}`;
  const run = weeks.length > 2 && weeks.every((week, at) => at === 0 || week === weeks[at - 1] + 1);
  return run ? `Weeks ${weeks[0]} to ${weeks.at(-1)}` : `Weeks ${listWords(weeks.map(String))}`;
}

/**
 * As the plan says, for a plan with weeks: the brisk walk first, paces kept in the plan's words, and the sessions added
 * so a week has its days ("Weeks 1 to 3 have 3 runs: Easy run 2 is 15 min easy those weeks, marked added. …").
 */
export function weeksNotes(draft: ImportDraft, workouts: readonly { name: string; weeks?: RunTarget[] | null }[]): string[] {
  if (!weeksOf(draft)) return [];
  const runs = runsWord(workouts.map((item) => item.name));
  const one = runs.slice(0, -1);
  const lines: string[] = [];
  if (draft.warmUp) lines.push(`${draft.warmUp} min brisk walk first, every ${one}: kept, as Start running has it.`);
  const worded = (draft.weeks ?? []).flatMap((week) => week.runs).find((run) => run.words && !run.race)?.words;
  if (worded) lines.push(`Paces stay in the plan's words (“${worded}”): your watch has your pace, the app keeps the time.`);
  const added = (draft.weeks ?? []).flatMap((week, at) => week.runs.flatMap((run, w) => (run.added ? [{ week: at + 1, w, run, planned: week.runs.filter((item) => !item.added).length }] : [])));
  // A line for each workout added to short weeks, in the order they come; the last says a skipped one waits.
  const byWorkout = [...new Set(added.map((item) => item.w))].map((w) => added.filter((item) => item.w === w));
  byWorkout.forEach((group, at) => {
    const weeks = [...new Set(group.map((item) => item.week))];
    const name = draft.workouts[group[0].w]?.name ?? "";
    const minutes = [...new Set(group.map((item) => item.run.minutes ?? 0))];
    const planned = [...new Set(group.map((item) => item.planned))];
    const has = planned.length === 1 ? `${weeks.length === 1 ? "has" : "have"} ${plural(planned[0], one)}` : `${weeks.length === 1 ? "has" : "have"} fewer ${runs}`;
    const time = minutes.length === 1 ? `${minutes[0]} min` : `${Math.min(...minutes)}–${Math.max(...minutes)} min`;
    const skip = at === byWorkout.length - 1 ? " Skip it and the week waits for one more, as for any session." : "";
    lines.push(`${weeksSpan(weeks)} ${has}: ${name} is ${time} easy ${weeks.length === 1 ? "that week" : "those weeks"}, marked added.${skip}`);
  });
  return lines;
}

/** The race a distance is: 5K, 10K, Half, Marathon, or Other. */
export function raceTypeOf(km: number | null): RaceType {
  if (km == null) return "other";
  if (km <= 5.5) return "5k";
  if (km <= 10.5) return "10k";
  if (km <= 21.5) return "half";
  if (km <= 43) return "marathon";
  return "other";
}

const RACE_WORDS: Record<RaceType, string> = { "5k": "a 5K race", "10k": "a 10K race", half: "a half marathon", marathon: "a marathon", hyrox: "a Hyrox", other: "a race" };

/** The check page's race row, for a plan that ends with a race: what, the line, and the day it would come. */
export interface EndRace {
  type: RaceType;
  title: string;
  line: string;
  day: string;
}

/**
 * A plan that ends with a race: "It ends with a half marathon", "Add the race to Life happens, and race day keeps its
 * plan: weeks 11 and 12 are already its taper." Its day is the race session's place from the first of `days` from
 * `today`, a week's sessions at a time, as if no week waits.
 */
export function endRace(workouts: readonly { weeks?: RunTarget[] | null }[], days: readonly number[], today: string): EndRace | null {
  const race = endsWithRace(workouts);
  if (!race || !days.length) return null;
  const weeks = workouts.find((item) => item.weeks?.length)?.weeks ?? [];
  const easy: number[] = [];
  for (let week = race.week; week >= 1 && weeks[week - 1]?.easier; week--) easy.unshift(week);
  const taper = !easy.length ? "race day tapers the weeks before it, as for any plan."
    : easy.length === 1 ? `race day keeps its plan: week ${easy[0]} is already its taper.`
    : `race day keeps its plan: weeks ${listWords(easy.map(String))} are already its taper.`;
  const per = days.length;
  let left = (race.week - 1) * per + Math.min(race.workout, per - 1);
  let day = today;
  for (let guard = 0; guard < 400; guard++, day = addDays(day, 1)) {
    if (!days.includes(weekdayOf(day))) continue;
    if (left-- === 0) break;
  }
  const type = raceTypeOf(race.km);
  return { type, title: `It ends with ${RACE_WORDS[type]}`, line: `Add the race to Life happens, and ${taper}`, day };
}
