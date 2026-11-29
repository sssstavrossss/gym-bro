/**
 * Back, app-wide. Each open layer adds a step while it is open: a sheet, a sheet over it, the number wheel, or
 * select mode. Back runs the newest step, and a sheet's step goes back one screen inside it before it closes the
 * sheet. So Back goes back one step at a time, however deep the steps go.
 *
 * In a browser every step shares one extra history entry, "the guard", on the page's own URL. Back (the browser's
 * button, Android's back gesture) leaves the guard. The popstate runs the top step, and the guard comes back while
 * anything is still open. History doesn't grow with the steps: ten steps deep still costs one entry.
 *
 * When the app closes the last step itself (×, the scrim, Save), the guard is marked spent in place
 * (replaceState). The app never calls history.back() on its own: one fired just as a page load began would cancel
 * that load. Back from a spent entry lands on the same page under it, so it goes on back once more, and Back
 * still takes one press. Opening a layer on a spent entry turns it back into the guard, so there is never more than
 * one extra entry.
 *
 * A native shell (Capacitor's `backButton`) calls `back()` itself. False means nothing was open, so the shell goes
 * back a page or leaves the app.
 */

export type BackStep = () => void;

/** The bits of `window.history` the guard uses, so tests can pass a fake one. */
export interface HistoryPort {
  state(): unknown;
  push(state: Record<string, unknown>): void;
  replace(state: Record<string, unknown>): void;
  back(): void;
}

const MARK = "gymbroBack";

type Entry = "page" | "guard" | "spent";

function plain(state: unknown): Record<string, unknown> {
  return state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
}

function kind(state: unknown): Entry {
  const mark = plain(state)[MARK];
  return mark === true ? "guard" : mark === "spent" ? "spent" : "page";
}

/** A history entry this module pushed and is still using. */
export function isGuard(state: unknown): boolean {
  return kind(state) === "guard";
}

/** A guard whose layers have all closed. */
export function isSpent(state: unknown): boolean {
  return kind(state) === "spent";
}

function marked(state: unknown, mark: true | "spent"): Record<string, unknown> {
  return { ...plain(state), [MARK]: mark };
}

export interface BackStack {
  /** Adds a step on top. The function it returns takes it off (the layer closed), wherever it is in the stack. */
  add(step: BackStep): () => void;
  /** Runs the top step. False when nothing is open. */
  back(): boolean;
  /** How many steps are open. */
  readonly depth: number;
  /** Starts using the browser's history. A guard the page was reloaded on counts as spent. */
  attach(history: HistoryPort): void;
  /** The window's popstate, with the state of the entry it landed on. */
  popped(state: unknown): void;
  /** The router finished a page change: a page opened over the guard needs a guard of its own while steps are open. */
  navigated(): void;
}

/** `later` runs a function once the current task is done (setTimeout 0), so closing one sheet to open the next keeps the guard. */
export function createBackStack(later: (run: () => void) => void): BackStack {
  const steps: { id: number; step: BackStep }[] = [];
  let history: HistoryPort | null = null;
  let seq = 0;
  /** What the entry on screen is, as far as this stack knows. */
  let entry: Entry = "page";
  /** This stack called history.back() (always in answer to a Back): the next popstate is that one. */
  let skipping = false;
  let checking = false;

  function arm() {
    if (!history || entry === "guard" || skipping || !steps.length) return;
    if (entry === "spent") history.replace(marked(history.state(), true));
    else history.push(marked(history.state(), true));
    entry = "guard";
  }

  function spend() {
    if (!history || steps.length || entry !== "guard") return;
    // The router may have put a page over the guard since: then that page is on screen, not the guard.
    if (isGuard(history.state())) {
      history.replace(marked(history.state(), "spent"));
      entry = "spent";
    } else entry = "page";
  }

  function settle() {
    if (steps.length) {
      arm();
      return;
    }
    if (entry !== "guard" || checking) return;
    checking = true;
    later(() => {
      checking = false;
      spend();
    });
  }

  function back(): boolean {
    const top = steps[steps.length - 1];
    if (!top) return false;
    top.step();
    return true;
  }

  return {
    add(step) {
      const id = ++seq;
      steps.push({ id, step });
      settle();
      return () => {
        const at = steps.findIndex((s) => s.id === id);
        if (at < 0) return;
        steps.splice(at, 1);
        settle();
      };
    },
    back,
    get depth() {
      return steps.length;
    },
    attach(port) {
      history = port;
      skipping = false;
      entry = kind(port.state());
      if (entry === "guard") {
        port.replace(marked(port.state(), "spent"));
        entry = "spent";
      }
      arm();
    },
    popped(state) {
      if (!history) return;
      const from = entry;
      entry = kind(state);
      if (skipping) {
        skipping = false;
        arm();
        return;
      }
      if (entry !== "page") {
        // Landed on one of this stack's entries: Forward, or Back from a page opened over it. It shows the same page
        // as the one under it, so nothing runs; a guard with nothing open is spent from here on.
        if (steps.length) arm();
        else if (entry === "guard") {
          history.replace(marked(state, "spent"));
          entry = "spent";
        }
        return;
      }
      if (from === "guard") {
        // Back from the guard. A layer leaves the stack when its component sees it closed (Vue's next flush), so the
        // guard comes back after that, only if a step is still open.
        back();
        later(arm);
        return;
      }
      if (from === "spent" && !steps.length) {
        // Back from a spent entry landed on the same page: go on to the page before it.
        skipping = true;
        history.back();
        return;
      }
      arm();
    },
    navigated() {
      // After the task: the router's popstate listener runs before this one's, and its promises settle in between,
      // so a Back's page change arrives here before `popped` has seen it.
      later(() => {
        if (!history || skipping) return;
        entry = kind(history.state());
        arm();
      });
    },
  };
}
