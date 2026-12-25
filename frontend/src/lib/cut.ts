import type { CutNow, CutTarget, DietNow } from "../api";
import { dayMonth } from "./dates";
import { int } from "./format";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

// How the cut going now is said (docs/training.md → Steep cuts). The API reads it from the food log and the burn.

const tens = (kcal: number) => Math.round(kcal / 10) * 10;

/** "31%". */
export const pct = (share: number) => `${Math.round(Math.abs(share) * 100)}%`;

/** "825 kcal a day under your burn", from how far under it is. */
export const fromBurn = (under: number) => `${int(Math.abs(under))} kcal a day ${under < 0 ? "over" : "under"} your burn`;

/** Whether a target is steep even if the burn is at the low end of what it could be. */
export function surelySteep(kcal: number, burn: number, sd: number, numbers: TrainingNumbers = NUMBERS): boolean {
  return kcal <= Math.max(1, burn - sd) * (1 - numbers.card.cut.steepShare);
}

/** Home's diet row, under "Cutting since 2 Nov": how far under, and whether to say it's steep. */
export function cutRow({ trains }: Pick<DietNow, "trains">, cut: CutNow, today: string): { text: string; steep: boolean } {
  if (!cut.under) {
    const from = (cut.changedOn ?? cut.since) === today ? ", from today" : "";
    return { text: `${int(tens(cut.target.under))} kcal a day under planned${from}`, steep: false };
  }
  return { text: fromBurn(tens(cut.under.kcal)), steep: trains && cut.state === "steep" && !cut.kept };
}

/** A line of what makes the number. `tag`: what's off about it; "" is a ✓, null neither. */
export interface CutLine {
  name: string;
  text: string;
  tag: string | null;
}

/** What the sheet offers: another rate, eating to the target, only leaving it be, or a weigh-in. */
export type CutFix = "rate" | "eat" | "leave" | "weigh";

export interface CutWords {
  since: string;
  title: string;
  lead: string;
  say: string;
  /** On the scale: what's eaten, or the plan while that's all there is. Shares of the burn. */
  scale: { name: "You" | "Plan"; share: number; range: [low: number, high: number] | null };
  lines: CutLine[];
  fix: CutFix | null;
  /** Eaten under the target a day, when that's what makes it steep. */
  short: number;
}

/**
 * Your cut in words. `rate` writes a rate ("0.75 kg") and `strength` is how it went since the cut began ("Steady", "+4%",
 * "–" for nothing yet).
 */
export function cutWords(diet: DietNow, cut: CutNow, strength: string, rate: (kg: number) => string, numbers: TrainingNumbers = NUMBERS): CutWords {
  const { steepShare, days, minDays, near } = numbers.card.cut;
  const { trains, burn } = diet;
  const { target, eaten, under, state } = cut;
  const byTarget = target.share >= steepShare;
  const fix = !trains ? null : state === "steep" ? (!byTarget ? "eat" : cut.slower.length ? "rate" : "leave") : state === "unsure" ? "weigh" : null;
  const gap = eaten ? tens(target.kcal - eaten.kcal) : 0;
  const short = fix === "eat" ? gap : 0;

  const targetSteep = state === "steep" ? byTarget : surelySteep(target.kcal, burn.kcal, burn.sd, numbers);
  const lines: CutLine[] = [
    {
      name: "Target",
      text: `${int(target.kcal)}${target.rateKg ? ` at ${rate(target.rateKg)} a week` : ""}, ${pct(target.share)} under`,
      tag: !trains ? null : targetSteep ? "steep" : byTarget ? null : "",
    },
    {
      name: "Eaten",
      text: eaten ? `${int(eaten.kcal)} a day, ${cut.counted} of ${cut.of} days` : `${cut.counted} of the ${minDays} days it needs`,
      tag: !eaten ? null : short || eaten.kcal < target.kcal * near ? `${int(gap)} short` : "",
    },
    {
      name: "Burn",
      text: `${int(burn.kcal)} ± ${int(burn.sd)}, ${burn.measured ? `measured ${dayMonth(burn.setOn)}` : "not measured yet"}`,
      tag: fix === "weigh" ? "not sure" : burn.measured ? "" : null,
    },
  ];
  if (eaten) lines.push({ name: "Protein", text: `${int(eaten.protein)} g of ${int(target.protein)} a day`, tag: eaten.protein < target.protein * near ? "low" : "" });
  if (strength && strength !== "–") {
    lines.push({ name: "Strength", text: `${strength[0].toUpperCase()}${strength.slice(1)} since ${dayMonth(cut.since)}`, tag: strength.startsWith("−") ? "down" : "" });
  }

  const since = `Since ${dayMonth(cut.since)}`;
  if (!under) {
    return {
      since,
      title: cut.changedOn && target.rateKg ? `Now ${rate(target.rateKg)} a week` : `${pct(target.share)} under your burn, planned`,
      lead: `Your target is ${int(tens(target.under))} kcal a day under your burn`,
      say: `What you eat takes over once ${minDays} days are logged${cut.changedOn ? " at this rate" : ""}.`,
      scale: { name: "Plan", share: target.share, range: null },
      lines, fix, short,
    };
  }

  const wide = under.low < 0 ? `give or take ${int(burn.sd)}` : `likely ${int(tens(under.low))}–${int(tens(under.high))}`;
  const words = !trains
    ? {
        title: under.kcal > 0 ? `${pct(under.share)} under your burn` : "Not under your burn",
        say: `The bigger the cut, the slower muscle comes. Whether it's steep is said while you train ${times(numbers)} a week or more.`,
      }
    : state === "steep"
      ? { title: "Steep for building muscle", say: `Past about ${pct(steepShare)}, muscle mostly stops growing, even with good training and protein. Strength usually holds.` }
      : state === "fine"
        ? { title: "Not steep", say: "The bigger the cut, the slower muscle comes. At this size there's still room for some." }
        : burn.measured
          ? { title: "Maybe steep, too close to say", say: "It's near the line, and your burn could be a little higher or lower than measured. More weigh-ins narrow it down." }
          : { title: "Maybe steep, too early to say", say: "Your burn is still an estimate, so the range is wide. A few weigh-ins narrow it down." };
  return {
    since: `${since} · last ${cut.of === days ? `${days / 7} weeks` : `${cut.of} days`}`,
    ...words,
    lead: `About ${fromBurn(tens(under.kcal))}, ${wide}`,
    scale: { name: "You", share: under.share, range: [under.lowShare, under.highShare] },
    lines, fix, short,
  };
}

/** The slower rate to start from: the quickest that isn't steep, else the slowest. */
export function suggestedRate(slower: readonly CutTarget[], numbers: TrainingNumbers = NUMBERS): number | null {
  return (slower.find((item) => item.share < numbers.card.cut.steepShare) ?? slower.at(-1))?.rateKg ?? null;
}

const times = (numbers: TrainingNumbers) => (numbers.card.cut.workouts === 2 ? "twice" : `${numbers.card.cut.workouts} times`);

/** The ⓘ on the sheet. */
export function cutInfo(numbers: TrainingNumbers = NUMBERS): string {
  const { days, minDays } = numbers.card.cut;
  return `Your burn less what you logged, over the last ${days / 7} weeks or since your rate changed, from ${minDays} days. A day counts once it's over and has at least ${numbers.card.protein.enoughKcal === 0.5 ? "half" : pct(numbers.card.protein.enoughKcal)} its target logged. The range is how sure your burn is, and it's only called steep when the whole range is past the line. The line is from studies: people eating about 19% less still built muscle, about 30% less didn't. It's gradual, not a switch.`;
}

/** The ⓘ under Profile's Rate. */
export const rateInfo = (numbers: TrainingNumbers = NUMBERS) =>
  `Past about ${pct(numbers.card.cut.steepShare)} under your burn, muscle mostly stops growing, even with good training and protein. Strength usually holds. Said while you train ${times(numbers)} a week or more.`;
