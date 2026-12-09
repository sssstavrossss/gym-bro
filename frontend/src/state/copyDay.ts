import { computed, ref } from "vue";
import { copiedLine, copiedName, doneDays, planDays, type CopyDayRow } from "../lib/copyDay";
import { shortDay } from "../lib/workout";
import { upNext } from "../lib/plan";
import type { RepeatSource } from "../lib/train";
import type { MenuSection } from "../components/PopMenu.vue";
import { plan } from "./plan";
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

const next = computed(() => (plan.current ? upNext(plan.current, workout.pending.flatMap((draft) => (draft.plan ? [draft.plan] : []))) : null));
/** The plan's days, the next one first. */
export const planCopyDays = computed(() => (plan.current ? planDays(plan.current.workouts, next.value?.workout.id ?? null) : []));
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
      const picked = plan.current?.workouts.find((each) => each.id === day.id);
      if (next.value && picked) copied = copyPlanDay({ ...next.value, workout: picked });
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
  if (planCopyDays.value.length && from === 0) out.push({ title: "Your plan", items: planCopyDays.value.map(row) });
  return out;
}
