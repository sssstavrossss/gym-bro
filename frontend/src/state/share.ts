import { markRaw, reactive } from "vue";
import { ApiError, deletePlanShare, getSharedPlan, postPlanShare, postPlanShareAgain, postSharedPlan } from "../api";
import { copyText, sendLink } from "../device/share";
import { withSaved } from "../lib/plan";
import { COPY_FAILED, copiedText, LINK_COPIED, parseLink, planText, type OpenedLink, type PlanShare, type SharedPlan, type TextPlan } from "../lib/share";
import { openPlans, openSharedPlan, toast, toastError } from "../ui";
import { library, loadLibrary } from "./library";
import { loadPastPlans, pastPlans, plan, PLAN_BUSY, PLAN_OFFLINE } from "./plan";

// Sharing a plan (docs/training.md → Sharing a plan): a plan's one link, and a link someone sent you, opened.

export const SHARE_OFFLINE = "You're offline. Sharing a plan needs a connection.";

const problem = (error: unknown, offline = SHARE_OFFLINE) => (error instanceof ApiError ? error.message : offline);

/** Puts a plan's link (or none) on it, running or past, so its sheet's menu shows it at once. */
function setShare(planId: string, share: PlanShare | null) {
  if (plan.plans.some((item) => item.id === planId)) plan.plans = plan.plans.map((item) => (item.id === planId ? markRaw({ ...item, share }) : item));
  if (pastPlans.rows.some((row) => row.id === planId)) pastPlans.rows = markRaw(pastPlans.rows.map((row) => (row.id === planId ? { ...row, share } : row)));
}

/** Send a link: the plan's live link, made now if it has none. Returns it, or what went wrong. */
export async function sharePlan(planId: string): Promise<PlanShare | string> {
  try {
    const share = await postPlanShare(planId);
    setShare(planId, share);
    return share;
  } catch (error) {
    return problem(error);
  }
}

/** Stop the link: it no longer opens. Returns null, or what went wrong. */
export async function stopShare(planId: string): Promise<string | null> {
  try {
    await deletePlanShare(planId);
  } catch (error) {
    return problem(error);
  }
  setShare(planId, null);
  return null;
}

/** Undo Stop the link: the same link opens again. Returns null, or what went wrong. */
export async function reopenShare(planId: string, token: string): Promise<string | null> {
  try {
    setShare(planId, await postPlanShareAgain(planId, token));
    return null;
  } catch (error) {
    return problem(error);
  }
}

/**
 * Sends a link and says what happened: the share sheet speaks for itself; a copied link gets a toast. A phone that
 * wouldn't open the share sheet after the wait for a new link (it wants a fresh tap) gets one: Send, on the toast.
 */
export async function sendAndSay(url: string, title: string): Promise<void> {
  const sent = await sendLink(url, title);
  if (sent === "copied") toast(LINK_COPIED);
  else if (sent === "failed") toast("Link ready · send it from here", { label: "Send", run: () => void sendAndSay(url, title) });
}

/** Copy as text, and say so: "Copied · Upper / Lower as text, 4 workouts". */
export async function copyAndSay(plan: TextPlan, nameOf: (id: string) => string, link: string | null): Promise<void> {
  if (await copyText(planText(plan, nameOf, link))) toast(copiedText(plan));
  else toastError(COPY_FAILED);
}

// ---------- A link someone sent you ----------

/** The shared plan open on the library's page: getting it, there, stopped (or gone), or couldn't get it. */
export const shared = reactive({
  token: null as string | null,
  state: "idle" as "idle" | "loading" | "ready" | "stopped" | "failed",
  plan: null as SharedPlan | null,
});

/** Gets a shared plan by its link's code, fitted to you. */
export async function loadShared(token: string): Promise<void> {
  if (shared.token !== token) {
    shared.token = token;
    shared.plan = null;
  }
  shared.state = "loading";
  try {
    const found = markRaw(await getSharedPlan(token));
    if (shared.token !== token) return;
    shared.plan = found;
    shared.state = "ready";
  } catch (error) {
    if (shared.token !== token) return;
    shared.plan = null;
    shared.state = error instanceof ApiError && error.status === 404 ? "stopped" : "failed";
  }
}

/**
 * Use this plan from a link: a new plan of its kind, fitted to you, from today on these days; one of its kind moves to
 * Past plans. `name` names a plan its split named (Upper / Lower), as the page showed it. Returns the plan's id, or
 * what went wrong.
 */
export async function startSharedPlan(token: string, weekdays: number[], name: string): Promise<{ id: string } | string> {
  if (plan.saving) return PLAN_BUSY;
  plan.saving = true;
  try {
    const before = plan.plans.length;
    const saved = markRaw(await postSharedPlan(token, weekdays, name));
    plan.plans = withSaved(plan.plans, saved);
    plan.state = "ready";
    if (plan.plans.length < before + 1) void loadPastPlans();
    if (shared.token === token && shared.plan) shared.plan = markRaw({ ...shared.plan, started: { planId: saved.id, on: saved.startDate } });
    return { id: saved.id };
  } catch (error) {
    return problem(error, PLAN_OFFLINE);
  } finally {
    plan.saving = false;
  }
}

/** Forgets that you started it, after Undo: the page offers Use this plan again. */
export function unstartShared(token: string): void {
  if (shared.token === token && shared.plan) shared.plan = markRaw({ ...shared.plan, started: null });
}

// ---------- A link opened before sign-in ----------

// A link opens the app at /p/… or /library/…; signing in (and setting up, for someone new) leaves that page, so the
// link waits in the tab's session until the app is ready to open it.
const KEPT = "gymbro.link";

/** At start-up, before signing in: keeps the link the app was opened on, if it was one. */
export function keepLink(path: string): void {
  if (!parseLink(path)) return;
  try {
    sessionStorage.setItem(KEPT, path);
  } catch {
    // Private mode with no storage: the link opens only when already signed in.
  }
}

/** The link waiting to open, left in place (the sign-in page words it). */
export function keptLink(): OpenedLink | null {
  try {
    return parseLink(sessionStorage.getItem(KEPT) ?? "");
  } catch {
    return null;
  }
}

/** The link waiting to open, taken: it opens once. */
export function takeLink(): OpenedLink | null {
  const link = keptLink();
  try {
    sessionStorage.removeItem(KEPT);
  } catch {
    // Nothing kept.
  }
  return link;
}

/**
 * Once you're in (signed in, and set up): the link the app was opened on. A shared plan opens on the library's page,
 * fitted to you; a library page opens as it does from Explore.
 */
export async function openKeptLink(): Promise<void> {
  const link = takeLink();
  if (!link) return;
  if (link.kind === "share") {
    openSharedPlan(link.token);
    return;
  }
  await loadLibrary();
  const item = library.plans.find((each) => each.id === link.id);
  if (item) openPlans(item.kind, "explore", item.id);
  else if (library.state === "failed") toastError("Opening a library plan needs a connection the first time.");
  else toastError("That plan isn't in the library anymore.");
}
