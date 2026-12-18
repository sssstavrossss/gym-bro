import { markRaw, reactive } from "vue";
import { getPlanBlocks, type PlanBlocks } from "../api";

/**
 * Every plan you've trained from and its blocks, for the plan strip under the charts (docs/training.md → Plans on the
 * charts): the exercise page and Home's Training card. Offline, the last copy shows; without one, no strip.
 */
export const planBlocks = reactive({
  state: "idle" as "idle" | "loading" | "ready" | "failed",
  plans: [] as PlanBlocks[],
});

let pending: Promise<void> | null = null;

/** Fetched again on each call (a workout saved moves a block's end); calls while one is on the way share it. */
export function loadPlanBlocks(): Promise<void> {
  if (pending) return pending;
  if (planBlocks.state !== "ready") planBlocks.state = "loading";
  pending = (async () => {
    try {
      planBlocks.plans = (await getPlanBlocks()).map((plan) => markRaw(plan));
      planBlocks.state = "ready";
    } catch {
      if (planBlocks.state !== "ready") planBlocks.state = "failed";
    } finally {
      pending = null;
    }
  })();
  return pending;
}
