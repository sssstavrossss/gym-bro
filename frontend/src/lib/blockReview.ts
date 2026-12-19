// A block's review (docs/training.md → Block review): what the server judged, worded for the review sheet, Up next,
// Workout done and the plan's History. The server holds the rules; this only says them.
import { paceText, paceUnit } from "./cardio";
import { addDays, dayMonth, spanLabel } from "./dates";
import { muscleLabel } from "./exercises";
import { blockAt, type Plan } from "./plan";
import { ordinal } from "./runWeeks";
import type { ReviewSwaps } from "./swaps";
import { NUMBERS } from "./trainingNumbers";
import { clock, shortDay } from "./workout";

/** A block's verdicts; a Cardio or Mobility plan's 6 weeks without paces to compare get kept, onoff or missed. */
export type ReviewVerdict = "worked" | "mixed" | "flat" | "little" | "kept" | "onoff" | "missed";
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
  /**
   * Blocks running it's been under its aim by `review.underBy` or more, this one included (0 when it isn't). Two or
   * more is left behind (docs/training.md → Muscles left behind). Absent from a review cached before it was sent.
   */
  blocks?: number;
}

/** Under its aim block after block: two blocks running or more. The review's rows ring it. */
export const leftBehind = (muscle: ReviewMuscle) => (muscle.blocks ?? 0) >= 2;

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
  /** The plan workout it's about: a Hybrid circuit or runs, or a Cardio or Mobility workout. */
  workout?: string | null;
}

/**
 * A Hybrid block's circuit or runs, first weeks against the last working ones: a circuit's time a round (seconds)
 * and its rounds, runs' pace (seconds a km). `change` is faster as more.
 */
export interface ReviewConditioning {
  workoutId: string;
  name: string;
  kind: "circuit" | "runs" | string;
  exerciseId: string | null;
  fromRounds: number | null;
  toRounds: number | null;
  from: number | null;
  to: number | null;
  change: number | null;
  tone: ReviewTone | string;
  days: number;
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
  /** gym or hybrid. Absent from an older server: gym. */
  kind?: string;
  /** A Hybrid block's circuits and runs, in the plan's order; empty otherwise. */
  conditioning?: ReviewConditioning[];
  /** Accessory swaps offered for the next block (lib/swaps.ts); null or absent with none to offer or answer. */
  swaps?: ReviewSwaps | null;
  /** The other plans whose done sets count in sets a week (lib/across.ts), by id; null or absent with none. */
  with?: string[] | null;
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
  kept: { label: "Kept it up", short: "kept it up", icon: "climb" },
  onoff: { label: "On and off", short: "on and off", icon: "gauge" },
  missed: { label: "Mostly missed", short: "mostly missed", icon: "info" },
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
export const answerNote = (answer: number | null, period = false) => {
  const what = period ? "these weeks" : "the block";
  return answer ? `Kept with ${what}. Change it any time here.` : `Optional. It's kept with ${what} for later plans.`;
};

export const VERDICT_RULE =
  "Each main lift's best estimated max in the first two weeks against the last two before the lighter week: up is 2.5% "
  + "or more, down 2.5% or less. It worked when half the lifts or more went up and at most one dropped; on a cut, "
  + "holding counts as up. Didn't move when none went up. Under half the workouts done is too little to tell.";

export const HYBRID_RULE =
  "Each main lift's best estimated max, and each circuit's and run's time, in the first two weeks against the last two "
  + "before the lighter week: 2.5% better or more is up, 2.5% worse down. A circuit done with more or fewer rounds is "
  + "compared a round at a time. It worked when half or more went up and at most one dropped. Under half the workouts "
  + "done is too little to tell.";

/** A Cardio or Mobility plan's weeks, by its period: "1–6", "7–12". */
export function periodWeeks(period: number): string {
  const weeks = NUMBERS.review.periodWeeks;
  return `${(period - 1) * weeks + 1}–${period * weeks}`;
}

/** A plan without blocks (Cardio, Mobility): reviewed every 6 weeks rather than by the block. */
export const isPeriodKind = (kind: string | null | undefined) => kind === "cardio" || kind === "mobility";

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
const listed = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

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
  // A Hybrid block counts its circuits and runs with its main lifts.
  const hybrid = (review.conditioning?.length ?? 0) > 0;
  const lifts = hybrid ? "" : judged === 1 ? " main lift" : " main lifts";
  if (review.verdict === "flat") {
    const further = review.rir != null && review.planRir != null && review.rir - review.planRir >= NUMBERS.review.rirGap;
    const head = hybrid ? (judged === 1 ? "It didn't go up" : `None of the ${judged} went up`) : judged === 1 ? "Your main lift didn't go up" : `None of your ${judged}${lifts} went up`;
    if (further) return `${head}, and you stopped further from failure than planned.`;
    return phase ? `${head}, ${phase}.` : `${head}.`;
  }
  const head = up === judged && judged > 1 ? `All ${judged}${lifts} went up` : `${up} of ${judged}${lifts} went up`;
  const tail: string[] = [];
  if (held) tail.push(`${held} held`);
  if (down === 1) {
    const slowed = review.conditioning?.find((item) => item.tone === "down");
    const dropped = review.lifts.find((lift) => lift.main && lift.tone === "down");
    if (slowed?.change != null) tail.push(`${slowed.name} slowed ${Math.abs(Math.round(slowed.change * 100))}%`);
    else tail.push(dropped?.change != null ? `${nameOf(dropped.exerciseId)} dropped ${Math.abs(Math.round(dropped.change * 100))}%` : "1 dropped");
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

/** "weeks 1–2 → 4–5", over a Hybrid block's Stations and runs. */
export function conditioningHeader(review: Pick<BlockReview, "lastWorking">): string {
  const windows = liftWindows(review);
  return windows ? `weeks ${windows.first} → ${windows.last}` : "";
}

/** "7% faster", "3% slower", "held". */
const speedTag = (tone: string, change: number | null) =>
  tone === "held" || change == null ? "held" : `${Math.abs(Math.round(change * 100))}% ${change < 0 ? "slower" : "faster"}`;

/**
 * A Hybrid circuit's or runs' row. A circuit with the same rounds shows its whole time ("24:10 → 22:35"), with more or
 * fewer a round's ("8:53 → 8:31 a round"); runs their pace in their sport's unit ("4:58 → 4:49 /km").
 */
export function conditioningRow(item: ReviewConditioning): { span: string; tag: string; tone: string } {
  if (item.from == null || item.to == null || item.tone === "few") {
    return { span: "", tag: item.days <= 1 ? "1 day only" : "too few", tone: "few" };
  }
  const tag = speedTag(item.tone, item.change);
  if (item.kind === "circuit") {
    const same = item.fromRounds != null && item.fromRounds === item.toRounds;
    const span = same ? `${clock(item.from * item.fromRounds!)} → ${clock(item.to * item.toRounds!)}` : `${clock(item.from)} → ${clock(item.to)} a round`;
    return { span, tag, tone: item.tone };
  }
  return { span: paceSpan(item.from, item.to, item.exerciseId), tag, tone: item.tone };
}

/** "6:12 → 5:58 /km" from paces in seconds a km, in the sport's own unit ("/500 m", "km/h"). */
export function paceSpan(from: number, to: number, exerciseId: string | null): string {
  const unit = (exerciseId ? paceUnit(exerciseId) : null) ?? "km";
  const a = paceText(1000, from, unit);
  const b = paceText(1000, to, unit);
  const suffix = b.slice(b.indexOf(" "));
  return a.endsWith(suffix) ? `${a.slice(0, a.length - suffix.length)} → ${b}` : `${a} → ${b}`;
}

/** "weeks 1–5, aim 10–14". */
export const setsHeader = (review: Pick<BlockReview, "lastWorking" | "aim">) =>
  `weeks ${weeksSpan(1, Math.max(1, review.lastWorking))}, aim ${review.aim.low}–${review.aim.high}`;

/** Under Sets a week, with other plans' sets in it: "Counts Hyrox's sets too, over the same weeks." */
export function withLine(names: readonly string[]): string {
  if (!names.length) return "";
  const whose = names.length === 1 ? `${names[0]}'s sets` : `the sets of ${listed(names)}`;
  return `Counts ${whose} too, over the same weeks.`;
}

/** Each muscle's sets a week on a bar, with the aim as a band over it: where it starts and how wide, in shares. */
export function muscleBars(review: Pick<BlockReview, "muscles" | "aim">): { muscle: string; label: string; value: string; under: boolean; pct: number; hit: boolean; behind: boolean }[] {
  return review.muscles.map((item) => ({
    muscle: item.muscle,
    label: muscleLabel(item.muscle),
    behind: leftBehind(item),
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
      if (tip.workout) return { line: `${tip.workout} slowed while you missed ${plural(count, "day")} of it. It usually comes back once the days do.`, edit: false };
      return { line: `${name || "A lift"} dropped while you missed ${plural(count, "workout")} with it. It usually comes back once the days do.`, edit: false };
    case "underAim": {
      const muscle = tip.muscle ? muscleLabel(tip.muscle) : "A muscle";
      const need = Math.max(1, Math.ceil(review.aim.low - value));
      const fix = name ? ` ${need === 1 ? "A set" : `${need} sets`} more of ${name} a week would close it.` : "";
      // Under block after block: how many blocks running (the server prefers such a muscle for the tip).
      const running = tip.count != null && tip.count >= 2 ? `, for the ${ordinal(tip.count)} block running` : "";
      return { line: `${muscle} got ${UPTO1.format(value)} sets a week, under the ${review.aim.low}–${review.aim.high} aim${running}.${fix}`, edit: true };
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

/** "Block 1", or "Weeks 1–6" for a plan without blocks. */
export const blockTitle = (block: number, kind?: string | null) => (isPeriodKind(kind) ? `Weeks ${periodWeeks(block)}` : `Block ${block}`);

/** Up next's line until the review is opened: "Block 1 done · it worked" ("Weeks 1–6 done") over "See how the 6 weeks went". */
export function dueLine(due: ReviewDue, kind?: string | null): { title: string; sub: string } {
  return { title: `${blockTitle(due.block, kind)} done · ${verdictShort(due.verdict)}`, sub: `See how the ${plural(due.weeks, "week")} went` };
}

/** Workout done's card, the block's last workout: its title, the verdict, and when the next block starts. */
export function doneCard(due: ReviewDue, planName: string, nextDay: string | null, kind?: string | null): { title: string; verdict: string; sub: string } {
  const period = isPeriodKind(kind);
  return {
    title: period ? `Weeks ${periodWeeks(due.block)} of ${planName} are done` : `Block ${due.block} of ${planName} is done`,
    verdict: due.verdict ? verdictLabel(due.verdict) : "",
    sub: `See how the ${plural(due.weeks, "week")} went${nextDay ? ` · ${blockTitle(due.block + 1, kind)} start${period ? "" : "s"} ${nextDay}` : ""}`,
  };
}

/**
 * The 6 weeks of a Cardio or Mobility plan a workout on `date` ends, or null: it's on or after the period's last
 * planned day (one of the plan's weekdays, 0 = Monday) and by its Sunday. The server's rule (PeriodReview.Facts).
 */
export function endsPeriod(date: string, plan: { startDate: string; weekdays: readonly number[] }): number | null {
  const days = 7 * NUMBERS.review.periodWeeks;
  const origin = weekStartOf(plan.startDate);
  const offset = daysBetween(origin, date);
  if (offset < 0 || !plan.weekdays.length) return null;
  const period = Math.floor(offset / days) + 1;
  const sunday = addDays(origin, period * days - 1);
  for (let day = sunday; day >= plan.startDate && day > addDays(sunday, -7); day = addDays(day, -1)) {
    if (plan.weekdays.includes(weekdayIndex(day))) return date >= day ? period : null;
  }
  return null;
}
/** The day after a period ends: the next one's first day. */
export const periodAfter = (period: number, startDate: string) => addDays(weekStartOf(startDate), period * 7 * NUMBERS.review.periodWeeks);
const weekdayIndex = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const weekStartOf = (date: string) => addDays(date, -weekdayIndex(date));
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** History's block, once over with a verdict: "Block 1 · it worked" over its dates, done and skipped. */
export function historyWell(block: { block: number; from: string; to: string; done: number; skipped: number; verdict: string }, kind?: string | null): { title: string; sub: string } {
  return {
    title: `${blockTitle(block.block, kind)} · ${verdictShort(block.verdict)}`,
    sub: `${dateSpan(block.from, block.to)} · ${block.done} done, ${block.skipped} skipped · see how it went`,
  };
}
