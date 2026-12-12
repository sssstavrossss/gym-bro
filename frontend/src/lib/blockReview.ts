// A block's review (docs/training.md → Block review): what the server judged, worded for the review sheet, Up next,
// Workout done and the plan's History. The server holds the rules; this only says them.
import { dayMonth, spanLabel } from "./dates";
import { muscleLabel } from "./exercises";
import { blockAt, type Plan } from "./plan";
import { NUMBERS } from "./trainingNumbers";
import { shortDay } from "./workout";

export type ReviewVerdict = "worked" | "mixed" | "flat" | "little";
export type ReviewTone = "up" | "held" | "down" | "few";

/** A lift over the block: its best est. max in the first weeks and the last working weeks, null when not in both. */
export interface ReviewLift {
  exerciseId: string;
  from: number | null;
  to: number | null;
  change: number | null;
  tone: ReviewTone | string;
  /** The days it was done in the block. */
  days: number;
  /** One of the heaviest (`NUMBERS.review.mainLifts`): the verdict counts these. */
  main: boolean;
}

export interface ReviewMuscle {
  muscle: string;
  /** Sets a week over the working weeks. */
  sets: number;
  under: boolean;
}

export interface ReviewBody {
  fromKg: number | null;
  toKg: number | null;
  rateKg: number | null;
  aimRateKg: number | null;
  phase: "cut" | "maintain" | "bulk" | string | null;
  phaseAll: boolean;
  kcal: number | null;
  targetKcal: number | null;
  proteinDays: number;
  loggedDays: number;
  days: number;
}

export interface ReviewTip {
  kind: "fewerDays" | "furtherFromFailure" | "closerToFailure" | "dropMissed" | "underAim" | "protein" | string;
  exerciseId?: string | null;
  muscle?: string | null;
  value?: number | null;
  count?: number | null;
}

/** GET /api/plans/{id}/blocks/{n}/review. */
export interface BlockReview {
  planId: string;
  name: string | null;
  split: string;
  block: number;
  from: string;
  to: string;
  weeks: number;
  verdict: ReviewVerdict | string;
  done: number;
  planned: number;
  skipped: number;
  setShare: number | null;
  rir: number | null;
  planRir: number | null;
  judged: number;
  up: number;
  held: number;
  down: number;
  averageChange: number | null;
  lifts: ReviewLift[];
  muscles: ReviewMuscle[];
  aim: { low: number; high: number };
  body: ReviewBody;
  /** The block after it, with its first day once begun; null when the plan ended with this one. */
  next: { block: number; starts: string | null } | null;
  tip: ReviewTip | null;
  /** How was this block?: 1 too easy, 5 about right, 10 too much. */
  answer: number | null;
  /** The last working week, before the lighter one: the lifts and sets a week count to it. */
  lastWorking: number;
}

/** A block whose review Up next offers (the plan's `review`): over, not opened yet, and ended lately. */
export interface ReviewDue {
  block: number;
  verdict: ReviewVerdict | string;
  weeks: number;
}

const VERDICTS: Record<ReviewVerdict, { label: string; short: string; icon: string }> = {
  worked: { label: "It worked", short: "it worked", icon: "climb" },
  mixed: { label: "Mixed", short: "mixed", icon: "gauge" },
  flat: { label: "Didn't move", short: "didn't move", icon: "gauge" },
  little: { label: "Too little to tell", short: "too little to tell", icon: "info" },
};
const verdictOf = (verdict: string) => VERDICTS[verdict as ReviewVerdict] ?? VERDICTS.little;

export const verdictLabel = (verdict: string) => verdictOf(verdict).label;
export const verdictShort = (verdict: string) => verdictOf(verdict).short;
export const verdictIcon = (verdict: string) => verdictOf(verdict).icon;

/** How was this block?, as Segmented's options. */
export const ANSWERS = [
  { value: "1", label: "Too easy" },
  { value: "5", label: "About right" },
  { value: "10", label: "Too much" },
] as const;
export type AnswerValue = "" | (typeof ANSWERS)[number]["value"];
export const answerValue = (answer: number | null): AnswerValue => (answer === 1 ? "1" : answer === 5 ? "5" : answer === 10 ? "10" : "");
export const answerNote = (answer: number | null) => (answer ? "Kept with the block. Change it any time here." : "Optional. It's kept with the block for later plans.");

export const VERDICT_RULE =
  "Each main lift's best estimated max in the first two weeks against the last two before the lighter week: up is 2.5% "
  + "or more, down 2.5% or less. It worked when half the lifts or more went up and at most one dropped; on a cut, "
  + "holding counts as up. Didn't move when none went up. Under half the workouts done is too little to tell.";

/** "3 Nov – 7 Dec", or one day. (lib/planHistory's dateSpan; not imported, as it imports this.) */
const dateSpan = (from: string, to: string) => (from === to ? dayMonth(from) : spanLabel(from, to));
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const ONE = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const UPTO1 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const WHOLE = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const MINUS = "−";
/** "+6%", "−4%": a share as a whole percent with its sign. */
export const signedPct = (share: number) => `${share < 0 ? MINUS : "+"}${Math.abs(Math.round(share * 100))}%`;
const signed1 = (value: number) => `${value < 0 ? MINUS : "+"}${ONE.format(Math.abs(value))}`;
const weeksSpan = (from: number, to: number) => (from >= to ? `${to}` : `${from}–${to}`);
const share = (value: number) => (value === 0.5 ? "half" : `${Math.round(value * 100)}%`);
const PHASES: Record<string, { label: string; tail: string }> = {
  cut: { label: "Cut", tail: "while you were on a cut" },
  maintain: { label: "Maintenance", tail: "at maintenance" },
  bulk: { label: "Gain", tail: "while you were gaining" },
};
/** "a, b and c". */
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The verdict's reason, under it: what went up, held and dropped, and the diet phase most of the block was on. */
export function reasonLine(review: BlockReview, nameOf: (id: string) => string): string {
  const { judged, up, held, down } = review;
  if (review.verdict === "little") {
    if (review.planned > 0 && review.done < review.planned * NUMBERS.review.minDone) {
      return `${review.done} of ${plural(review.planned, "workout")} ${review.done === 1 ? "was" : "were"} done. A block needs at least ${share(NUMBERS.review.minDone)} to say whether it worked.`;
    }
    return "No main lift was done in both the first and last weeks, so there's nothing to compare.";
  }
  const phase = review.body.phase ? PHASES[review.body.phase]?.tail : undefined;
  const lifts = judged === 1 ? "main lift" : "main lifts";
  if (review.verdict === "flat") {
    const further = review.rir != null && review.planRir != null && review.rir - review.planRir >= NUMBERS.review.rirGap;
    const head = judged === 1 ? "Your main lift didn't go up" : `None of your ${judged} ${lifts} went up`;
    if (further) return `${head}, and you stopped further from failure than planned.`;
    return phase ? `${head}, ${phase}.` : `${head}.`;
  }
  const head = up === judged && judged > 1 ? `All ${judged} main lifts went up` : `${up} of ${judged} ${lifts} went up`;
  const tail: string[] = [];
  if (held) tail.push(`${held} held`);
  if (down === 1) {
    const dropped = review.lifts.find((lift) => lift.main && lift.tone === "down");
    tail.push(dropped?.change != null ? `${nameOf(dropped.exerciseId)} dropped ${Math.abs(Math.round(dropped.change * 100))}%` : "1 dropped");
  } else if (down > 1) {
    tail.push(`${down} dropped`);
  }
  const average = review.averageChange != null && Math.round(review.averageChange * 100) > 0 ? `about ${Math.round(review.averageChange * 100)}% on average` : "";
  const parts = [tail.length === 1 ? `${head} and ${tail[0]}` : tail.length ? `${head}, ${listed(tail)}` : head, ...(review.verdict === "worked" && average ? [average] : []), ...(phase ? [phase] : [])];
  return `${parts.join(", ")}.`;
}

/** The three numbers of doing it: workouts done, planned sets done, reps in reserve against the plan's. */
export function statTiles(review: BlockReview): { value: string; label: string; key: string }[] {
  return [
    { key: "done", value: `${review.done} of ${review.planned}`, label: "workouts done" },
    { key: "sets", value: review.setShare != null ? `${Math.round(review.setShare * 100)}%` : "–", label: "of planned sets" },
    { key: "rir", value: review.rir != null ? ONE.format(review.rir) : "–", label: review.planRir != null ? `in reserve, plan ${ONE.format(review.planRir)}` : "in reserve" },
  ];
}

/** The weeks compared: the first and the last working ones, half the working weeks at most. */
export function liftWindows(review: Pick<BlockReview, "lastWorking">): { first: string; last: string } | null {
  const window = Math.min(NUMBERS.review.windowWeeks, Math.floor(review.lastWorking / 2));
  if (window <= 0) return null;
  return { first: weeksSpan(1, window), last: weeksSpan(review.lastWorking - window + 1, review.lastWorking) };
}

/** "best estimated max, weeks 1–2 → 4–5". */
export function liftsHeader(review: Pick<BlockReview, "lastWorking">): string {
  const windows = liftWindows(review);
  return windows ? `best estimated max, weeks ${windows.first} → ${windows.last}` : "best estimated max";
}

/** A lift's row: "100 → 106 kg" and its tag ("+6%", "held", "−4%", or "1 day only" when it can't be compared). */
export function liftRow(lift: ReviewLift): { span: string; tag: string; tone: string } {
  if (lift.from == null || lift.to == null || lift.tone === "few") {
    return { span: "", tag: lift.days <= 1 ? "1 day only" : "too few", tone: "few" };
  }
  return {
    span: `${UPTO1.format(lift.from)} → ${UPTO1.format(lift.to)} kg`,
    tag: lift.tone === "held" ? "held" : signedPct(lift.change ?? 0),
    tone: lift.tone,
  };
}

/** "weeks 1–5, aim 10–14". */
export const setsHeader = (review: Pick<BlockReview, "lastWorking" | "aim">) =>
  `weeks ${weeksSpan(1, Math.max(1, review.lastWorking))}, aim ${review.aim.low}–${review.aim.high}`;

/** Each muscle's sets a week on a bar, with the aim as a band over it: where it starts and how wide, in shares. */
export function muscleBars(review: Pick<BlockReview, "muscles" | "aim">): { muscle: string; label: string; value: string; under: boolean; pct: number; hit: boolean }[] {
  return review.muscles.map((item) => ({
    muscle: item.muscle,
    label: muscleLabel(item.muscle),
    value: item.under ? `${UPTO1.format(item.sets)} · under` : UPTO1.format(item.sets),
    under: item.under,
    pct: item.sets / aimScale(review),
    hit: item.sets >= review.aim.low && item.sets <= review.aim.high,
  }));
}
/** The bars' full length: past the aim's top and the most sets. */
export const aimScale = (review: Pick<BlockReview, "muscles" | "aim">) => Math.max(review.aim.high + 2, ...review.muscles.map((item) => item.sets));
export function aimBand(review: Pick<BlockReview, "muscles" | "aim">): { left: number; width: number } {
  const scale = aimScale(review);
  return { left: review.aim.low / scale, width: (review.aim.high - review.aim.low) / scale };
}

/** Body and food over the block's days: weight, diet, protein and how much food was logged. */
export function bodyRows(body: ReviewBody): { key: string; label: string; text: string }[] {
  const rows: { key: string; label: string; text: string }[] = [];
  if (body.fromKg != null && body.toKg != null) {
    const rate = body.rateKg == null ? "" : Math.abs(body.rateKg) < 0.05 ? "steady" : `${signed1(body.rateKg)} kg a week`;
    const aim = body.aimRateKg == null ? "" : body.aimRateKg === 0 ? (rate === "steady" ? "" : "aim to hold") : `aim ${signed1(body.aimRateKg)}`;
    const after = [rate, aim].filter(Boolean).join(", ");
    rows.push({ key: "weight", label: "Weight", text: `${ONE.format(body.fromKg)} → ${ONE.format(body.toKg)} kg${after ? ` · ${after}` : ""}` });
  } else {
    rows.push({ key: "weight", label: "Weight", text: "No weigh-ins in these weeks" });
  }
  const phase = body.phase ? PHASES[body.phase]?.label : undefined;
  const weeks = Math.round(body.days / 7);
  const diet = [
    ...(phase ? [body.phaseAll ? `${phase} all ${weeks >= 1 ? plural(weeks, "week") : plural(body.days, "day")}` : `Mostly ${phase.toLowerCase()}`] : []),
    ...(body.kcal != null ? [`${WHOLE.format(body.kcal)} kcal a day${body.targetKcal != null ? `, aim ${WHOLE.format(body.targetKcal)}` : ""}`] : []),
  ].join(" · ");
  if (diet) rows.push({ key: "diet", label: "Diet", text: diet });
  if (body.loggedDays > 0) rows.push({ key: "protein", label: "Protein", text: `Hit on ${body.proteinDays} of ${plural(body.days, "day")}` });
  rows.push({ key: "logged", label: "Logged", text: body.loggedDays > 0 ? `Food on ${body.loggedDays} of ${plural(body.days, "day")}` : "No food logged in these weeks" });
  return rows;
}

/** What the next block does: it began (or begins with the next workout) easier again, from the last weights. */
export function nextLine(review: Pick<BlockReview, "next">, today: string): string {
  const next = review.next;
  if (!next) return "The plan ended with this block.";
  const when = next.starts == null ? "starts with your next workout" : next.starts === today ? "started today" : `started ${shortDay(next.starts)}`;
  return `Block ${next.block} ${when}. Reps in reserve go back to 3, and each lift starts from your last weights.`;
}

/** The one tip, worded, and whether Edit plan goes with it (fewer days, a set more). */
export function tipLine(review: Pick<BlockReview, "tip" | "aim">, nameOf: (id: string) => string): { line: string; edit: boolean } | null {
  const tip = review.tip;
  if (!tip) return null;
  const name = tip.exerciseId ? nameOf(tip.exerciseId) : "";
  const value = tip.value ?? 0;
  const count = tip.count ?? 0;
  const reps = (n: number) => plural(Math.max(1, Math.round(n)), "rep");
  switch (tip.kind) {
    case "fewerDays":
      return { line: `About ${value} of your ${count} days a week happened. A ${value}-day plan would fit those weeks.`, edit: true };
    case "furtherFromFailure":
      return { line: `Sets ended about ${reps(value)} further from failure than planned. Next block, push the last set of each lift to its reps in reserve.`, edit: false };
    case "closerToFailure":
      return { line: `${name || "A lift"} dropped while sets ended about ${reps(value)} closer to failure than planned. Keeping to the planned reps in reserve gives it room to recover.`, edit: false };
    case "dropMissed":
      return { line: `${name || "A lift"} dropped while you missed ${plural(count, "workout")} with it. It usually comes back once the days do.`, edit: false };
    case "underAim": {
      const muscle = tip.muscle ? muscleLabel(tip.muscle) : "A muscle";
      const need = Math.max(1, Math.ceil(review.aim.low - value));
      const fix = name ? ` ${need === 1 ? "A set" : `${need} sets`} more of ${name} a week would close it.` : "";
      return { line: `${muscle} got ${UPTO1.format(value)} sets a week, under the ${review.aim.low}–${review.aim.high} aim.${fix}`, edit: true };
    }
    case "protein":
      return { line: `Protein was hit on ${count} of the ${plural(value, "day")} you logged food. Hitting it most days helps the lifts climb.`, edit: false };
    default:
      return null;
  }
}

/** The review sheet's subline: "Upper / Lower · 2 Nov – 13 Dec · 6 weeks". */
export const reviewSub = (planName: string, review: Pick<BlockReview, "from" | "to" | "weeks">) =>
  `${planName} · ${dateSpan(review.from, review.to)} · ${plural(review.weeks, "week")}`;

/** The block a place in the sequence ends (its last place: the next one starts a new block), or null. */
export function endsBlock(position: number, plan: Pick<Plan, "weekdays" | "blockWeeks"> & Partial<Pick<Plan, "lighterFrom">>): number | null {
  const here = blockAt(position, plan).block;
  return blockAt(position + 1, plan).block !== here ? here : null;
}

/** Up next's line until the review is opened: "Block 1 done · it worked" over "See how the 6 weeks went". */
export function dueLine(due: ReviewDue): { title: string; sub: string } {
  return { title: `Block ${due.block} done · ${verdictShort(due.verdict)}`, sub: `See how the ${plural(due.weeks, "week")} went` };
}

/** Workout done's card, the block's last workout: its title, the verdict, and when the next block starts. */
export function doneCard(due: ReviewDue, planName: string, nextDay: string | null): { title: string; verdict: string; sub: string } {
  return {
    title: `Block ${due.block} of ${planName} is done`,
    verdict: verdictLabel(due.verdict),
    sub: `See how the ${plural(due.weeks, "week")} went${nextDay ? ` · Block ${due.block + 1} starts ${nextDay}` : ""}`,
  };
}

/** History's block, once over with a verdict: "Block 1 · it worked" over its dates, done and skipped. */
export function historyWell(block: { block: number; from: string; to: string; done: number; skipped: number; verdict: string }): { title: string; sub: string } {
  return {
    title: `Block ${block.block} · ${verdictShort(block.verdict)}`,
    sub: `${dateSpan(block.from, block.to)} · ${block.done} done, ${block.skipped} skipped · see how it went`,
  };
}
