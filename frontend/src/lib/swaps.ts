// Plans that grow, between blocks (docs/training.md → Plans that grow, Swaps; README → Training plans → Swaps): a
// block's review offers one accessory a workout swapped for the next block, and a muscle under its aim to grow first.
// The server works out what's offered (Training/AccessorySwaps.cs); this words it and says what Apply would pick.
import { coveredBy, isPicked, listed, pickLabel, picksOf, togglePick, valueOf, type PriorityPick } from "./priorities";
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

/** One accessory offered: in a workout, `from` goes to `to`, the next one for the same movement. */
export interface SwapItem {
  workoutId: string;
  workout: string;
  from: string;
  to: string;
  /** The movement, as the server's slots are named: "verticalPull", "sideDelts". */
  slot: string;
  /** What each is done with on the plan's kit: "cable", "dumbbell". */
  fromKit: string;
  kit: string;
  /** The plan has it now. */
  swapped: boolean;
}

/** The swaps a block's review offers for the next block, and how they were answered. */
export interface ReviewSwaps {
  block: number;
  state: "swapped" | "kept" | null;
  /** How many the plan has, or had when the next block began: none once they're all put back by hand. */
  count: number;
  /** Until the next block's first workout: after it, the answer stands. */
  open: boolean;
  items: SwapItem[];
  /** The main lifts, which never swap. */
  kept: string[];
  /** The plan's go-easy areas, for the sheet's words. */
  goEasy: string[];
}

/** A swap asked for: the accessory in its workout. */
export interface SwapPick {
  workoutId: string;
  exerciseId: string;
}

const MOVES: Record<string, string> = {
  squat: "squat", hinge: "hinge", lunge: "lunge", horizontalPush: "press", verticalPush: "overhead press", horizontalPull: "row",
  verticalPull: "pull", glutes: "hip lift", quadIsolation: "quad move", hamstringIsolation: "leg curl", calves: "calf raise",
  chestIsolation: "fly", sideDelts: "side raise", rearDelts: "rear delt move", biceps: "curl", triceps: "triceps move", core: "core move",
  traps: "shrug", forearms: "wrist curl", lowerBack: "back raise",
};

const KITS: Record<string, string> = {
  barbell: "barbell", dumbbell: "dumbbells", cable: "cable", machine: "machine", bar: "on the bar", kettlebell: "kettlebell", bodyweight: "body weight",
};

const accessories = (count: number) => `${count} ${count === 1 ? "accessory" : "accessories"}`;

/** Why a swap: "same pull, on the bar"; the same kit is "a new angle". */
export function swapWhy(item: Pick<SwapItem, "slot" | "fromKit" | "kit">): string {
  const move = MOVES[item.slot] ?? "movement";
  return `same ${move}, ${item.kit === item.fromKit ? "a new angle" : KITS[item.kit] ?? item.kit}`;
}

/** The review's row: "Swap 4 accessories for block 2?", then how it was answered. */
export function swapsTitle(swaps: ReviewSwaps): string {
  if (swaps.state === "swapped" && !swaps.count) return `No swaps left for block ${swaps.block}`;
  if (swaps.state === "swapped") return `${accessories(swaps.count)} swapped for block ${swaps.block}`;
  if (swaps.state === "kept") return `Block ${swaps.block} keeps every exercise`;
  return `Swap ${accessories(swaps.items.length)} for block ${swaps.block}?`;
}

export function swapsSub(swaps: ReviewSwaps): string {
  if (!swaps.open) return `Block ${swaps.block} has started`;
  if (swaps.state) return `Change it until block ${swaps.block}'s first workout`;
  return "Main lifts stay. A new angle every block helps a muscle grow evenly.";
}

/** The swaps sheet's first line, with the go-easy areas when there are some. */
export function swapsIntro(goEasy: readonly string[]): string {
  const away = goEasy.length ? ` and away from your ${listed(goEasy.map((area) => area.replace(/-/g, " ")))}` : "";
  return `Each workout keeps its main lifts. An accessory swaps for the next one for the same movement, on your equipment${away}.`;
}

/** "Kept: Bench Press, Barbell Row, …, and the rest." Six names at most. */
export function keptLine(ids: readonly string[], nameOf: (id: string) => string): string {
  return ids.length ? `Kept: ${ids.slice(0, 6).map(nameOf).join(", ")}, and the rest.` : "";
}

/** What the sheet starts with: every offer when not answered yet, else the ones swapped. Keyed by `${workoutId}:${from}`. */
export function startingPicks(swaps: ReviewSwaps): Set<string> {
  return new Set(swaps.items.filter((item) => !swaps.state || item.swapped).map(swapKey));
}

export const swapKey = (item: Pick<SwapItem, "workoutId" | "from">) => `${item.workoutId}:${item.from}`;

export function picksFor(swaps: ReviewSwaps, keys: ReadonlySet<string>): SwapPick[] {
  return swaps.items.filter((item) => keys.has(swapKey(item))).map((item) => ({ workoutId: item.workoutId, exerciseId: item.from }));
}

/** The toast after Swap or Keep all. */
export function swapsToast(count: number, block: number): string {
  return count ? `${count} ${count === 1 ? "swap" : "swaps"} for block ${block}` : `Block ${block} keeps every exercise`;
}

/**
 * Apply on a muscle under its aim: the priorities with the muscle as a pick, or null when it's already growing (picked,
 * or inside a bigger pick) or can't be (not on the lists). Past the muscles' limit, it takes the last one's place.
 */
export function growPick(
  libraryMuscle: string,
  priorities: readonly string[],
  numbers: TrainingNumbers = NUMBERS,
): { values: string[]; pick: PriorityPick; replaced: PriorityPick | null } | null {
  const id = numbers.priorities.muscles.find((item) => item.muscles.includes(libraryMuscle))?.id;
  if (!id) return null;
  const pick: PriorityPick = { kind: "muscle", id };
  if (isPicked(priorities, pick) || coveredBy(priorities, pick, numbers)) return null;
  const added = togglePick(priorities, pick, numbers);
  if ("values" in added) return { values: added.values, pick, replaced: null };
  const muscles = picksOf(priorities, numbers).filter((item) => item.kind === "muscle");
  const last = muscles[muscles.length - 1];
  if (!last || muscles.length < (numbers.priorities.limits.muscle ?? 0)) return null;
  const swapped = togglePick(priorities.filter((value) => value !== valueOf(last)), pick, numbers);
  return "values" in swapped ? { values: swapped.values, pick, replaced: last } : null;
}

const grows = (label: string) => (label.endsWith("s") ? "grow" : "grows");

/** The tip with Apply: "…under the 10–14 aim. Grow hamstrings first in block 2?" */
export function growAsk(line: string, pick: PriorityPick, block: number): string {
  return `${line.replace(/(aim\.).*$/, "$1")} Grow ${pickLabel(pick).toLowerCase()} first in block ${block}?`;
}

/** After Apply: "Hamstrings grow first in block 2, in place of biceps." */
export function growDone(pick: PriorityPick, block: number, replaced: PriorityPick | null): string {
  const label = pickLabel(pick);
  return `${label} ${grows(label)} first in block ${block}${replaced ? `, in place of ${pickLabel(replaced).toLowerCase()}` : ""}.`;
}
