// The workout's exercise picker (README *Logging a workout* → *Picker*): what it lists for the kind of day the
// workout looks like, and its Day, Muscle, Kit and From filters. Pure, so the sheet only draws it.
import { COMMON_EXERCISES, searchExercises, type ExerciseItem } from "./exercises";

export type PickerDay = "push" | "pull" | "legs" | "upper" | "lower" | "full";
export const PICKER_DAYS: readonly { id: PickerDay; label: string }[] = [
  { id: "push", label: "Push" }, { id: "pull", label: "Pull" }, { id: "legs", label: "Legs" },
  { id: "upper", label: "Upper" }, { id: "lower", label: "Lower" }, { id: "full", label: "Full body" },
];
/** Finer than the library's areas: a push day is chest, shoulders and triceps, not "arms". */
export const PICKER_MUSCLES: readonly { id: string; label: string; muscles: readonly string[] }[] = [
  { id: "chest", label: "Chest", muscles: ["chest"] },
  { id: "back", label: "Back", muscles: ["lats", "middle-back", "lower-back", "traps"] },
  { id: "shoulders", label: "Shoulders", muscles: ["shoulders"] },
  { id: "biceps", label: "Biceps", muscles: ["biceps"] },
  { id: "triceps", label: "Triceps", muscles: ["triceps"] },
  { id: "quads", label: "Quads", muscles: ["quadriceps"] },
  { id: "hamstrings", label: "Hamstrings", muscles: ["hamstrings"] },
  { id: "glutes", label: "Glutes", muscles: ["glutes", "abductors", "adductors"] },
  { id: "calves", label: "Calves", muscles: ["calves"] },
  { id: "core", label: "Core", muscles: ["abdominals"] },
];
export const PICKER_KIT: readonly { id: string; label: string; match: readonly string[] }[] = [
  { id: "barbell", label: "Barbell", match: ["barbell", "ez-bar"] },
  { id: "dumbbell", label: "Dumbbell", match: ["dumbbell"] },
  { id: "cable", label: "Cable", match: ["cable"] },
  { id: "machine", label: "Machine", match: ["machine"] },
  { id: "body", label: "Bodyweight", match: ["bodyweight", "none"] },
  { id: "kettlebell", label: "Kettlebell", match: ["kettlebell"] },
  { id: "bands", label: "Bands", match: ["bands"] },
];
/** The muscle chips each kind of day is made of, in the order its pages and lists go. */
export const DAY_MUSCLES: Record<PickerDay, readonly string[]> = {
  push: ["chest", "shoulders", "triceps"],
  pull: ["back", "biceps"],
  legs: ["quads", "hamstrings", "glutes", "calves"],
  upper: ["chest", "back", "shoulders", "biceps", "triceps"],
  lower: ["quads", "hamstrings", "glutes", "calves"],
  full: ["quads", "chest", "back", "shoulders"],
};

const PUSH = ["chest", "triceps", "shoulders"];
const PULL = ["lats", "middle-back", "biceps", "lower-back", "traps"];
const LEGS = ["quadriceps", "hamstrings", "glutes", "calves"];

/** The kind of day, from the main muscles of what the workout has so far: legs with an upper lift is full body. */
export function inferDay(items: readonly (ExerciseItem | null | undefined)[]): PickerDay {
  let push = 0;
  let pull = 0;
  let legs = 0;
  for (const item of items) {
    const muscles = item?.primaryMuscles ?? [];
    if (muscles.some((m) => PUSH.includes(m))) push++;
    if (muscles.some((m) => PULL.includes(m))) pull++;
    if (muscles.some((m) => LEGS.includes(m))) legs++;
  }
  if (legs && (push || pull)) return "full";
  if (legs) return "legs";
  if (push && pull) return "upper";
  if (pull) return "pull";
  if (push) return "push";
  return "full";
}

const muscleSpec = (id: string) => PICKER_MUSCLES.find((each) => each.id === id);
const musclesOf = (ids: readonly string[]) => ids.flatMap((id) => muscleSpec(id)?.muscles ?? []);
const hits = (item: ExerciseItem, muscles: readonly string[]) => item.primaryMuscles.some((m) => muscles.includes(m));
/** Lifts, not stretches or cardio: what a muscle or a day lists before anything is searched. */
const LIFTS = new Set(["strength", "powerlifting", "olympic weightlifting", "strongman", "plyometrics"]);
const common = new Map(COMMON_EXERCISES.map((id, at) => [id, at]));

/**
 * Done before first (the latest first), then the common lifts, then those with a photo, then by name.
 * `done` is the person's exercises, newest first.
 */
export function rankPicks(items: readonly ExerciseItem[], done: readonly string[]): ExerciseItem[] {
  const recency = new Map(done.map((id, at) => [id, at]));
  const score = (item: ExerciseItem) => (recency.get(item.id) ?? 100_000 + (common.get(item.id) ?? 500)) + (item.images ? 0 : 2_000);
  return [...items].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

export interface PickerFilter {
  query: string;
  day: PickerDay;
  /** A PICKER_MUSCLES id, or "" for the day's muscles. */
  muscle: string;
  /** A PICKER_KIT id, or "". */
  kit: string;
  from: "" | "done" | "new";
}

export const PICKER_FILTER: PickerFilter = { query: "", day: "full", muscle: "", kit: "", from: "" };

/** Where the picker opens: on these filters and, coming back to it (lib/screenTrail.ts), as many shown and as far down as it was left. */
export interface PickerStart {
  filter: Partial<PickerFilter>;
  limit?: number;
  scroll?: number;
}

/** How many of each of the day's muscles the plain list shows after what you've done for them. */
const PER_MUSCLE = 8;

/**
 * What the picker lists. With nothing typed or picked: what you've done for the day's muscles, then a few of the
 * common lifts for each. A search covers the whole library (kept to a muscle once one is picked); the filters narrow
 * it. What the workout already has (`have`) is left out, except from a search.
 */
export function pickerResults(items: readonly ExerciseItem[], filter: PickerFilter, done: readonly string[], have: ReadonlySet<string>): ExerciseItem[] {
  const query = filter.query.trim();
  const dayMuscles = musclesOf(DAY_MUSCLES[filter.day]);
  const plain = !query && !filter.muscle && !filter.kit && !filter.from;
  const lifts = items.filter((item) => LIFTS.has(item.category));
  if (plain) {
    const doneSet = new Set(done);
    const yours = rankPicks(lifts.filter((item) => doneSet.has(item.id) && hits(item, dayMuscles)), done);
    const each = DAY_MUSCLES[filter.day].flatMap((id) => rankPicks(lifts.filter((item) => hits(item, musclesOf([id]))), done).slice(0, PER_MUSCLE));
    const seen = new Set<string>();
    return [...yours, ...each].filter((item) => !have.has(item.id) && !seen.has(item.id) && !!seen.add(item.id));
  }
  const muscles = filter.muscle ? musclesOf([filter.muscle]) : dayMuscles;
  const kit = PICKER_KIT.find((each) => each.id === filter.kit)?.match;
  const doneSet = new Set(done);
  const base = query ? searchExercises(items, query) : rankPicks(lifts, done);
  return base
    .filter((item) => (query && !filter.muscle) || hits(item, muscles))
    .filter((item) => !kit || kit.includes(item.equipment))
    .filter((item) => (filter.from === "done" ? doneSet.has(item.id) : filter.from === "new" ? !doneSet.has(item.id) : true))
    // A search finds what the workout has too: the same lift again later on is yours to add.
    .filter((item) => !!query || !have.has(item.id));
}

/** The line over the list: "Before Shoulder Press", "For your push day", "Chest · Barbell · 12", "4 found". */
export function pickerTitle(filter: PickerFilter, count: number, before: string | null): string {
  const parts = [
    filter.muscle ? muscleSpec(filter.muscle)?.label ?? "" : "",
    PICKER_KIT.find((each) => each.id === filter.kit)?.label ?? "",
    filter.from === "done" ? "done before" : filter.from === "new" ? "new to you" : "",
  ].filter(Boolean);
  // While typing the filters are folded away, so the line names those the search keeps to.
  if (filter.query.trim()) return [count === 1 ? "1 found" : `${count} found`, ...parts].join(" · ");
  if (parts.length) return `${parts.join(" · ")} · ${count}`;
  if (before) return `Before ${before}`;
  const day = PICKER_DAYS.find((each) => each.id === filter.day)!.label.toLowerCase();
  return `For your ${day} day`;
}

/** A name short enough for a 4-across grid: "Barbell Bench Press - Medium Grip" → "Bench Press". */
export function shortName(name: string): string {
  return name.replace(/ - .*$/, "").replace(/\s*\(.*\)$/, "").replace(/^(Barbell|Dumbbell|Cable|Seated|Standing|Lying|Machine) /, "");
}

/** A page of the tools' tray on a free workout (README *Tools* → *Tray*): a few exercises to tap or drag in. */
export interface TrayPage {
  /** "day", a PICKER_MUSCLES id, "recent" or "new": the same page keeps its id as the workout changes. */
  id: string;
  label: string;
  picks: ExerciseItem[];
}
/** As many as fit across the tray's card. */
export const TRAY_PICKS = 5;

/**
 * The tray's suggestion pages for the kind of day: yours for it (what you've done for its muscles, then the common
 * lifts), one for each of its muscles, what you did last, and common lifts for it you've never done. What the
 * workout has is left out; a page with nothing on it isn't shown.
 */
export function trayPages(items: readonly ExerciseItem[], day: PickerDay, done: readonly string[], have: ReadonlySet<string>): TrayPage[] {
  const lifts = items.filter((item) => LIFTS.has(item.category));
  const doneSet = new Set(done);
  const free = (list: readonly ExerciseItem[]) => {
    const seen = new Set<string>();
    return list.filter((item) => !have.has(item.id) && !seen.has(item.id) && !!seen.add(item.id)).slice(0, TRAY_PICKS);
  };
  const dayMuscles = musclesOf(DAY_MUSCLES[day]);
  const forDay = rankPicks(lifts.filter((item) => hits(item, dayMuscles)), done);
  const yours = forDay.filter((item) => doneSet.has(item.id));
  const byId = new Map(items.map((item) => [item.id, item]));
  const dayLabel = PICKER_DAYS.find((each) => each.id === day)!.label;
  const pages: TrayPage[] = [
    { id: "day", label: day === "full" ? dayLabel : `${dayLabel} day`, picks: free([...yours, ...forDay]) },
    ...DAY_MUSCLES[day].map((id) => ({
      id, label: muscleSpec(id)!.label, picks: free(rankPicks(lifts.filter((item) => hits(item, musclesOf([id]))), done)),
    })),
    { id: "recent", label: "Recent", picks: free(done.flatMap((id) => byId.get(id) ?? [])) },
    {
      id: "new", label: "New to you",
      picks: free(forDay.filter((item) => !doneSet.has(item.id) && common.has(item.id) && !!item.images && item.category !== "plyometrics")),
    },
  ];
  return pages.filter((page) => page.picks.length > 0);
}

/**
 * What the picker opens on from a tray page's ⌕: the page's own list, as filters ("Chest" picks the chest, "New to
 * you" the day's lifts you've never done). The tools' page, or one it doesn't know, opens it as it is.
 */
export function trayFilter(pageId: string, day: PickerDay): Partial<PickerFilter> {
  if (pageId === "day") return { day };
  if (pageId === "recent") return { day, from: "done" };
  if (pageId === "new") return { day, from: "new" };
  if (PICKER_MUSCLES.some((each) => each.id === pageId)) return { day, muscle: pageId };
  return {};
}
