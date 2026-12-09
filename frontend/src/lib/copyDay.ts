// Copy a day (README, *Logging a workout*): the days a workout can be copied from, in an empty Quick start and in
// the + menu's Next. What's listed and how each day reads is worked out here; components/CopyDay.vue draws it and
// state/workout.ts `copyDay` / `copyPlanDay` copy it in. Every count is in COPY_DAY, so a change is a value, not code.

export const COPY_DAY = {
  /** Days on the card; the rest are under More days…, up to `more`. */
  shown: 3,
  more: 12,
  /** Exercise photos on a day's row. */
  faces: 3,
} as const;

/** A day that can be copied: a workout done, or a day of the plan. */
export interface CopyDayRow {
  /** The saved workout's id, or the plan workout's. */
  id: string;
  kind: "done" | "plan";
  name: string;
  /** "Fri 5 Dec" for a workout done; "Up next" for the plan's next day, else "". */
  when: string;
  /** Exercise ids in order, each once. */
  exercises: string[];
  /** A workout done with no name: it reads "Workout", and the toast names it by its day. */
  unnamed?: true;
}

/**
 * The workouts done, newest first: one per name (its latest time), since the same day done again copies the same
 * exercises. One without a name reads "Workout", one per set of exercises (most quick workouts have no name). One
 * without exercises isn't listed, nor one skipped.
 */
export function doneDays(
  rows: readonly { id: string; name: string | null; date: string; status: string; exercises: readonly string[] }[],
  dayLabel: (date: string) => string,
  limit: number = COPY_DAY.shown + COPY_DAY.more,
): CopyDayRow[] {
  const seen = new Set<string>();
  const out: CopyDayRow[] = [];
  for (const row of rows) {
    if (row.status !== "done" || !row.exercises.length) continue;
    const name = row.name?.trim();
    const exercises = [...new Set(row.exercises)];
    const key = name ? `name:${name.toLowerCase()}` : `exercises:${[...exercises].sort().join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: row.id, kind: "done", name: name || "Workout", when: dayLabel(row.date), exercises, ...(name ? {} : { unnamed: true as const }) });
    if (out.length >= limit) break;
  }
  return out;
}

/** The plan's days in its order, the next one first and marked "Up next". */
export function planDays(
  workouts: readonly { id: string; name: string; exercises: readonly { exerciseId: string }[] }[],
  nextId: string | null,
): CopyDayRow[] {
  const at = Math.max(0, workouts.findIndex((each) => each.id === nextId));
  return [...workouts.slice(at), ...workouts.slice(0, at)]
    .filter((each) => each.exercises.length)
    .map((each) => ({
      id: each.id,
      kind: "plan" as const,
      name: each.name,
      when: each.id === nextId ? "Up next" : "",
      exercises: [...new Set(each.exercises.map((exercise) => exercise.exerciseId))],
    }));
}

/**
 * An exercise's name as short as it can go on a day's line: the library's grip or variant after " - " dropped, and
 * Dumbbell as DB ("Barbell Bench Press - Medium Grip" → "Barbell Bench Press", "Dumbbell Flyes" → "DB Flyes").
 */
export function shortExercise(name: string): string {
  return name.replace(/\s+-\s+.*$/, "").replace(/\bDumbbells?\b/g, "DB").trim();
}

/** "Bench Press, Squat, Row": the day's exercises on one line (cut short by the row, not here). */
export function dayLine(exercises: readonly string[], nameOf: (id: string) => string): string {
  return exercises.map((id) => shortExercise(nameOf(id))).join(", ");
}

/** What a day is called in the toast: its name, or "Tue 8 Dec's workout" for one without. */
export function copiedName(day: CopyDayRow): string {
  return day.unnamed ? `${day.when}'s workout` : day.name;
}

/** What the toast says once a day is copied in: "Copied Push day · 5 exercises", with the ones already there left out. */
export function copiedLine(name: string, added: number, skipped: number): string {
  if (!added) return skipped ? `${name}'s exercises are in the workout already` : `${name} has nothing to copy`;
  const what = `${added} ${added === 1 ? "exercise" : "exercises"}`;
  return skipped ? `Copied ${name} · ${what} (${skipped} already in)` : `Copied ${name} · ${what}`;
}
