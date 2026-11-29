import { onBeforeUnmount, watch } from "vue";
import type { Router } from "vue-router";
import { createBackStack } from "./lib/backStack";

/**
 * System Back for the whole app (lib/backStack.ts): the browser's Back, Android's back gesture and, in a native
 * build, the hardware back button all go back one step, the way the open layer's own ← or × would.
 */
const stack = createBackStack((run) => window.setTimeout(run, 0));

/**
 * A layer adds its step while `open` is true. `step` is what Back does there: its ← when it has one, or closing it.
 * A layer opened over another one opens later, so its step is on top.
 */
export function useBack(open: () => boolean, step: () => void): void {
  let remove: (() => void) | null = null;
  watch(
    open,
    (now) => {
      if (now && !remove) remove = stack.add(() => step());
      else if (!now && remove) {
        remove();
        remove = null;
      }
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    remove?.();
    remove = null;
  });
}

/**
 * Back one step. False when nothing is open. The native seam: a Capacitor build would call it from
 * `App.addListener("backButton", …)` and, on false, go back a page or leave the app.
 */
export function systemBack(): boolean {
  return stack.back();
}

/** Starts listening to the browser's history. Called once, after the router is made. */
export function installBack(router: Router): void {
  stack.attach({
    state: () => window.history.state,
    push: (state) => window.history.pushState(state, ""),
    replace: (state) => window.history.replaceState(state, ""),
    back: () => window.history.back(),
  });
  window.addEventListener("popstate", (event) => stack.popped(event.state));
  router.afterEach(() => stack.navigated());
}
