import { computed, ref } from "vue";
import { copiedLine, copiedName, doneDays, planDays, type CopyDayRow } from "../lib/copyDay";
import { shortDay } from "../lib/workout";
import { planName, type Plan } from "../lib/plan";
import type { RepeatSource } from "../lib/train";
import type { MenuSection } from "../components/PopMenu.vue";
import { plan, planOfWorkout } from "./plan";
import { planNext } from "./sideBySide";
import { copyDay, copyPlanDay, loadHistory, workout, workoutHistory, type Copied } from "./workout";
import { toast, toastError } from "../ui";

// Copy a day (README, *Logging a workout*): the days a live workout can be copied from, for the card in an empty
// workout (components/CopyDay.vue) and the + menu's Copy a day… (components/WorkoutSheet.vue). Which days and how
// they read is lib/copyDay.ts; the copy itself is state/workout.ts `copyDay` / `copyPlanDay`.

/** Finished workouts still waiting to send, then the saved ones: the copy reads each from what it has. */
const sources = computed(() => {
  const map = new Map<string, RepeatSource>();
  for (const draft of workout.pending) map.set(draft.id, { name: draft.name, exercises: draft.exercises });
  for (const row of workoutHistory.rows) {
    if (!map.has(row.id)) map.set(row.id, { name: row.name, workoutId: row.id, exercises: [...new Set(row.exercises)].map((exerciseId) => ({ exerciseId })) });
  }
  return map;
});

/** The days done, newest first, one per name. */
export const doneCopyDays = computed(() => doneDays([
  ...[...workout.pending].reverse().map((draft) => ({
    id: draft.id, name: draft.name, date: draft.date, status: draft.skipped ? "skipped" : "done", exercises: draft.exercises.map((each) => each.exerciseId),
  })),
  ...workoutHistory.rows,
], shortDay));

const nextOf = (each: Plan) => planNext(each, workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : [])));
/** Each plan's days, its next one first (one plan per kind, Gym first). */
const byPlan = computed(() => plan.plans.map((each) => ({ name: planName(each), days: planDays(each.workouts, nextOf(each)?.workout.id ?? null) })).filter((each) => each.days.length));
/** Every plan's days: each plan's next one first, then the rest of each in turn. */
export const planCopyDays = computed(() => [...byPlan.value.map((each) => each.days[0]), ...byPlan.value.flatMap((each) => each.days.slice(1))]);
export const copyDaysLoading = computed(() => !doneCopyDays.value.length && workoutHistory.state === "loading");

export function loadCopyDays(): void {
  if (workoutHistory.state === "idle" || workoutHistory.state === "failed") void loadHistory();
}

export const copying = ref(false);
/** Copies a day into the live workout, and says so with Undo. */
export async function copyDayIn(day: CopyDayRow): Promise<void> {
  if (copying.value) return;
  copying.value = true;
  try {
    let copied: Copied | null = null;
    if (day.kind === "plan") {
      const from = planOfWorkout(day.id);
      const picked = from?.workouts.find((each) => each.id === day.id);
      const next = from ? nextOf(from) : null;
      if (next && picked) copied = copyPlanDay({ ...next, workout: picked });
    } else {
      const source = sources.value.get(day.id);
      if (source) copied = await copyDay(source);
    }
    if (!copied) {
      toastError("Couldn't copy that day.");
      return;
    }
    toast(copiedLine(copiedName(day), copied.added, copied.skipped), copied.added ? { label: "Undo", run: copied.undo } : undefined);
  } finally {
    copying.value = false;
  }
}

/** The days as menu rows (More days… from `from` on; the + menu's Copy a day… all of them). */
export function copyDaySections(from = 0): MenuSection[] {
  const row = (day: CopyDayRow) => ({
    id: `copy-${day.kind}-${day.id}`, label: day.when ? `${day.name} · ${day.when}` : day.name, value: String(day.exercises.length), run: () => void copyDayIn(day),
  });
  const out: MenuSection[] = [];
  if (doneCopyDays.value.length > from) out.push({ title: "Done before", items: doneCopyDays.value.slice(from).map(row) });
  // A section per plan, named once there are several.
  if (from === 0) for (const each of byPlan.value) out.push({ title: byPlan.value.length > 1 ? each.name : "Your plan", items: each.days.map(row) });
  return out;
}
