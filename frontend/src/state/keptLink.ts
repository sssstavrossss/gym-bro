import { askerName, CONNECT_PATH } from "../lib/connect";
import { parseLink, type OpenedLink } from "../lib/share";
import { openPlans, openSharedPlan, toastError } from "../ui";
import { library, loadLibrary } from "./library";

// A link opened before sign-in: a shared plan's (/p/…), a library page's (/library/…), or an AI asking to connect
// (/connect?…). Signing in (and setting up, for someone new) leaves that page, so the link waits in the tab's session
// until the app is ready to open it.
const KEPT = "gymbro.link";

export type KeptLink = OpenedLink | { kind: "connect"; address: string; app: string };

function linkAt(address: string): KeptLink | null {
  const [path, query] = address.split("?", 2);
  if (path === CONNECT_PATH) return query ? { kind: "connect", address, app: askerName(query) } : null;
  return parseLink(path);
}

/** Keeps a link of the app (path and query), if it's one that opens something. At start-up, and before switching account. */
export function keepLink(address: string): void {
  if (!linkAt(address)) return;
  try {
    sessionStorage.setItem(KEPT, address);
  } catch {
    // Private mode with no storage: the link opens only when already signed in.
  }
}

/** The link waiting to open, left in place (the sign-in page words it). */
export function keptLink(): KeptLink | null {
  try {
    return linkAt(sessionStorage.getItem(KEPT) ?? "");
  } catch {
    return null;
  }
}

/** The link waiting to open, taken: it opens once, or not at all when its page is already done with. */
export function takeLink(): KeptLink | null {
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
 * fitted to you; a library page opens as it does from Explore; an AI asking to connect gets its page back.
 */
export async function openKeptLink(go: (address: string) => unknown): Promise<void> {
  const link = takeLink();
  if (!link) return;
  if (link.kind === "connect") {
    go(link.address);
    return;
  }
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
