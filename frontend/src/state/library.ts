import { markRaw, reactive } from "vue";
import { getPlanLibrary } from "../api";
import type { LibraryPlan } from "../lib/library";

/**
 * The plan library (docs/training.md → The plan library): the written plans, fitted on the server to Your training as
 * it's saved. Fetched each time the library opens and after Your training is saved; offline, the last copy.
 */
export const library = reactive({
  plans: [] as LibraryPlan[],
  state: "idle" as "idle" | "loading" | "ready" | "failed",
});

let seq = 0;

export async function loadLibrary(): Promise<void> {
  const at = ++seq;
  if (!library.plans.length) library.state = "loading";
  try {
    const plans = await getPlanLibrary();
    if (at !== seq) return;
    library.plans = markRaw(plans);
    library.state = "ready";
  } catch {
    if (at === seq && !library.plans.length) library.state = "failed";
  }
}
