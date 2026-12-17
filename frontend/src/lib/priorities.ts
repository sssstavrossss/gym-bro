// Plans that grow (docs/training.md → Plans that grow; README → Training plans → Priorities): what can be picked in
// Your training → Priorities, the limits and the words the screen shows. The lists and limits come from
// shared/training-numbers.json, which the server reads too (Training/Priorities.cs), so both refuse the same picks.
import { NUMBERS, type TrainingNumbers } from "./trainingNumbers";

export type PriorityKind = "area" | "group" | "muscle";

/** One pick, as "group:chest" is stored. */
export interface PriorityPick {
  kind: PriorityKind;
  id: string;
}

/** Areas first, then groups, then muscles: a bigger pick takes in a smaller one inside it. */
export const PRIORITY_KINDS: { value: PriorityKind; label: string }[] = [
  { value: "area", label: "Areas" },
  { value: "group", label: "Groups" },
  { value: "muscle", label: "Muscles" },
];

const NAMES: Record<PriorityKind, Record<string, string>> = {
  area: { upper: "Upper body", lower: "Lower body", front: "Front of body", rear: "Back of body" },
  group: { chest: "Chest", back: "Back", shoulders: "Shoulders", arms: "Arms", legs: "Legs", core: "Core" },
  muscle: {
    chest: "Chest", back: "Back", traps: "Traps", shoulders: "Shoulders", biceps: "Biceps", triceps: "Triceps", forearms: "Forearms",
    abs: "Abs", quads: "Quads", hamstrings: "Hamstrings", glutes: "Glutes", calves: "Calves", "lower-back": "Lower back",
  },
};

/** Upper and lower body together, or front and back, is every muscle. */
const OPPOSITE: Record<string, string> = { upper: "lower", lower: "upper", front: "rear", rear: "front" };

/** Front and back of the body, for the Areas list. */
export const AREA_HINT = "Front: chest, shoulders, biceps, abs, quads. Back: the rest.";

type Settings = TrainingNumbers["priorities"];

function listOf(kind: PriorityKind, settings: Settings): { id: string; muscles: string[] }[] {
  return kind === "area" ? settings.areas : kind === "group" ? settings.groups : settings.muscles;
}

/** "group:chest" as a pick, or null for one the lists don't have. */
export function pickOf(value: string, numbers: TrainingNumbers = NUMBERS): PriorityPick | null {
  const [kind, id, ...rest] = value.split(":");
  if (rest.length || !PRIORITY_KINDS.some((item) => item.value === kind)) return null;
  return listOf(kind as PriorityKind, numbers.priorities).some((item) => item.id === id) ? { kind: kind as PriorityKind, id } : null;
}

export const valueOf = (pick: PriorityPick) => `${pick.kind}:${pick.id}`;

/** The picks, as the lists order them: areas, groups, then muscles. */
export function picksOf(values: readonly string[] | null | undefined, numbers: TrainingNumbers = NUMBERS): PriorityPick[] {
  const picks = (values ?? []).map((value) => pickOf(value, numbers)).filter((pick): pick is PriorityPick => pick != null);
  const rank = (pick: PriorityPick) => PRIORITY_KINDS.findIndex((item) => item.value === pick.kind) * 100
    + listOf(pick.kind, numbers.priorities).findIndex((item) => item.id === pick.id);
  return picks.sort((a, b) => rank(a) - rank(b));
}

/** The chips for one kind, in the list's order. */
export function choicesOf(kind: PriorityKind, numbers: TrainingNumbers = NUMBERS): PriorityPick[] {
  return listOf(kind, numbers.priorities).map((item) => ({ kind, id: item.id }));
}

/** "Upper body", "Arms", "Lower back". */
export function pickLabel(pick: PriorityPick): string {
  return NAMES[pick.kind][pick.id] ?? pick.id;
}

/** A pick's muscles, as the muscle list's ids ("back", "abs"). */
export function musclesOf(pick: PriorityPick, numbers: TrainingNumbers = NUMBERS): string[] {
  if (pick.kind === "muscle") return [pick.id];
  return listOf(pick.kind, numbers.priorities).find((item) => item.id === pick.id)?.muscles ?? [];
}

const rankOf = (kind: PriorityKind) => PRIORITY_KINDS.findIndex((item) => item.value === kind);
const same = (a: PriorityPick, b: PriorityPick) => a.kind === b.kind && a.id === b.id;

/** The bigger pick a chip is already inside (Chest with Upper body picked), shown on but not pickable; else null. */
export function coveredBy(values: readonly string[], pick: PriorityPick, numbers: TrainingNumbers = NUMBERS): PriorityPick | null {
  const mine = musclesOf(pick, numbers);
  return picksOf(values, numbers).find((other) => !same(other, pick) && rankOf(other.kind) < rankOf(pick.kind)
    && mine.every((muscle) => musclesOf(other, numbers).includes(muscle))) ?? null;
}

export function isPicked(values: readonly string[], pick: PriorityPick): boolean {
  return values.includes(valueOf(pick));
}

const plural = (label: string) => label.endsWith("s");

/**
 * Taps a chip: on comes off; off goes on, taking in the smaller picks inside it. Refused with the reason, as a
 * toast says it: already inside a bigger pick, past the kind's limit, or every muscle (that's Balanced).
 */
export function togglePick(values: readonly string[], pick: PriorityPick, numbers: TrainingNumbers = NUMBERS): { values: string[] } | { error: string } {
  const settings = numbers.priorities;
  const picks = picksOf(values, numbers);
  if (picks.some((item) => same(item, pick))) return { values: picks.filter((item) => !same(item, pick)).map(valueOf) };
  const cover = coveredBy(values, pick, numbers);
  if (cover) {
    const label = pickLabel(pick);
    const verb = plural(label) ? "are" : "is";
    return { error: label === pickLabel(cover) ? `${label} ${verb} already picked, as a ${cover.kind}.` : `${label} ${verb} already in ${pickLabel(cover)}.` };
  }
  if (pick.kind === "area") {
    const area = picks.find((item) => item.kind === "area");
    if (area && OPPOSITE[area.id] === pick.id) {
      return { error: `${pickLabel(area)} and ${pickLabel(pick).toLowerCase()} is every muscle: that's Balanced.` };
    }
  }
  const mine = musclesOf(pick, numbers);
  const inside = picks.filter((item) => rankOf(item.kind) > rankOf(pick.kind) && musclesOf(item, numbers).every((muscle) => mine.includes(muscle)));
  const next = [...picks.filter((item) => !inside.includes(item)), pick];
  const ofKind = next.filter((item) => item.kind === pick.kind);
  const limit = settings.limits[pick.kind] ?? 0;
  if (ofKind.length > limit) {
    return {
      error: limit === 1
        ? `One ${pick.kind} at a time. Tap ${pickLabel(ofKind[0])} off first.`
        : `Up to ${limit} ${pick.kind}s. Tap one off first.`,
    };
  }
  const covered = new Set(next.flatMap((item) => musclesOf(item, numbers)));
  if (settings.muscles.every((item) => covered.has(item.id))) return { error: "That's every muscle: that's Balanced." };
  return { values: picksOf(next.map(valueOf), numbers).map(valueOf) };
}

/** "Chest and biceps", "Chest, shoulders and arms". */
export function listed(items: readonly string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "Balanced", or the picks: "Upper body, Biceps". */
export function prioritiesSummary(values: readonly string[] | null | undefined): string {
  const picks = picksOf(values);
  return picks.length ? picks.map(pickLabel).join(", ") : "Balanced";
}

/** "chest and biceps": the picks in a sentence. */
export function picksText(values: readonly string[] | null | undefined, kinds?: readonly PriorityKind[]): string {
  return listed(picksOf(values).filter((pick) => !kinds || kinds.includes(pick.kind)).map((pick) => pickLabel(pick).toLowerCase()));
}

/** "1 of 2 groups", for the kind on screen. */
export function countLine(values: readonly string[], kind: PriorityKind, numbers: TrainingNumbers = NUMBERS): string {
  const limit = numbers.priorities.limits[kind] ?? 0;
  const count = picksOf(values, numbers).filter((pick) => pick.kind === kind).length;
  return `${count} of ${limit} ${limit === 1 ? kind : `${kind}s`}`;
}

/** "Growing chest and biceps", or before any pick "Pick up to 2 groups". */
export function headLine(values: readonly string[], kind: PriorityKind, numbers: TrainingNumbers = NUMBERS): string {
  if (picksOf(values, numbers).length) return `Growing ${picksText(values)}`;
  const limit = numbers.priorities.limits[kind] ?? 0;
  return `Pick up to ${limit} ${limit === 1 ? kind : `${kind}s`}`;
}

/**
 * The weekly sets a muscle aims for (server `MuscleVolume.TargetFor`, `volume.aims` in shared/training-numbers.json):
 * 8–10 new, 10–14 some, 14–18 experienced; some for anything else.
 */
export function volumeAim(experience: string | null | undefined, numbers: TrainingNumbers = NUMBERS): { low: number; high: number } {
  const aims = numbers.volume.aims;
  return aims[experience ?? ""] ?? aims.some;
}

/** "Quads", "Lower back": one of the muscles you can pick (This week's grid), by its id. */
export function muscleName(id: string): string {
  return NAMES.muscle[id] ?? id;
}

/** "weeks 3 and 5", "week 4", "" for none. */
export function weeksText(weeks: readonly number[]): string {
  if (!weeks.length) return "";
  return `${weeks.length === 1 ? "week" : "weeks"} ${listed(weeks.map(String))}`;
}

/**
 * What the picks do, in at most three lines: an area leans the plan toward it, a group or muscle goes up toward the
 * top of the range and steps up in the step weeks. Before any pick, what the kind on screen would do.
 */
export function effectLine(values: readonly string[], kind: PriorityKind, experience: string | null | undefined, numbers: TrainingNumbers = NUMBERS): string {
  const aim = volumeAim(experience);
  const steps = weeksText(numbers.priorities.stepWeeks);
  const picks = picksOf(values, numbers);
  if (!picks.length) {
    return kind === "area"
      ? `An area leans the plan toward it: its muscles go up toward ${aim.high} sets a week, the rest down toward ${aim.low}. Nothing is added.`
      : `A ${kind} goes up toward ${aim.high} sets a week, as your time allows, and steps up in ${steps}. Others give up sets first, then rests go ${numbers.priorities.restCut} s shorter, and a workout runs at most ${Math.round(numbers.priorities.overTime * 100)}% over.`;
  }
  const area = picks.find((pick) => pick.kind === "area");
  const small = picks.filter((pick) => pick.kind !== "area").map((pick) => pickLabel(pick).toLowerCase());
  const parts: string[] = [];
  if (area) parts.push(`${pickLabel(area)} up toward ${aim.high} sets a week, the rest down toward ${aim.low}`);
  if (small.length) parts.push(`${area ? listed(small) : capital(listed(small))} up toward ${aim.high}, a step more in ${steps}, ${small.length > 1 || plural(small[0]) ? "their" : "its"} exercises earlier`);
  return `${parts.join("; ")}.`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A pick is needed to save Pick priorities: none, and Done waits. */
export function canSave(mode: "balanced" | "pick", values: readonly string[]): boolean {
  return mode === "balanced" || values.length > 0;
}

/** The same picks, whatever the order. */
export function samePriorities(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const x = picksOf(a).map(valueOf);
  const y = picksOf(b).map(valueOf);
  return x.length === y.length && x.every((value, index) => value === y[index]);
}
