import { computed, ref } from "vue";
import { ApiError, putCutKept } from "../api";
import { int } from "../lib/format";
import { rateText } from "../lib/units";
import { toast, toastError } from "../ui";
import { refreshNumbers, trainingNumbers } from "./behind";
import { loadToday } from "./log";
import { profile, saveRate } from "./profile";
import { weightUnit } from "./units";

/**
 * The diet beside the training (docs/training.md → Steep cuts), from the one copy of the training numbers. Null until
 * there's an answer that has it, so nothing is said about a cut offline with none kept.
 */
export const diet = computed(() => trainingNumbers.value?.diet ?? null);

/** An answer about the cut is on its way. */
export const cutSaving = ref(false);

/** "0.75 kg", or "1.7 lb". */
export const rateUnit = (kg: number) => `${rateText(kg, weightUnit())} ${weightUnit()}`;

/** Sends one change, then reads the cut again. Null when saved, "" while another is still going, else what went wrong. */
async function send(call: () => Promise<unknown>): Promise<string | null> {
  if (cutSaving.value) return "";
  cutSaving.value = true;
  try {
    await call();
    void refreshNumbers();
    return null;
  } catch (error) {
    return error instanceof ApiError ? error.message : "That needs a connection. Try again.";
  } finally {
    cutSaving.value = false;
  }
}

/** Sends a change, and on success a toast saying `done`, with Undo. Returns what `send` does. */
async function act(call: () => Promise<unknown>, back: () => Promise<unknown>, done: () => string): Promise<string | null> {
  const error = await send(call);
  if (error !== null) return error;
  const text = done();
  const offerUndo = () => toast(text, { label: "Undo", run: () => void undo() });
  async function undo() {
    const failed = await send(back);
    if (failed) toastError(failed);
    // Something else was still saving: it can be tapped again.
    else if (failed === "") offerUndo();
  }
  offerUndo();
  return null;
}

/** Nothing more is said about this cut, unless its rate goes up. */
export const keepCut = (done: string) => act(() => putCutKept(true), () => putCutKept(false), () => done);

async function useRate(kg: number, from?: number) {
  await saveRate(kg, from);
  // The day's target changes with it.
  void loadToday();
}

export const changeRate = (to: number, before: number) => act(
  () => useRate(to),
  () => useRate(before, to),
  () => `${rateUnit(to)} a week from today · ${int(profile.targets?.kcal ?? 0)} kcal`,
);
