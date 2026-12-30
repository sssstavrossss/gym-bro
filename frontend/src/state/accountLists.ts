import { shallowRef } from "vue";
import { putSettings, refused } from "../api";
import { waitingHere } from "../lib/waitingHere";
import { profile } from "./profile";

// The lists kept on the account (README → Settings that follow the account): Home's cards switched off, each swipe
// card's hidden pages and their order, and the + fan's pages. A change shows at once; one the server hasn't taken yet
// (offline) waits on this device for the account that made it.

const LISTS = [
  "homeHidden",
  "macrosHidden",
  "progressHidden",
  "trainingNumbersHidden",
  "macrosOrder",
  "progressOrder",
  "trainingNumbersOrder",
  "fanPages",
] as const;

export type AccountList = (typeof LISTS)[number];
type Waiting = Partial<Record<AccountList, readonly string[]>>;

const waiting = waitingHere("gymbro-lists-pending");
const pending = shallowRef<Waiting>({});
let sending: Promise<void> | null = null;

/** Loads the lists this account changed that haven't reached the server. */
export function useListsAccount(id: string): void {
  pending.value = readLists(waiting.open(id));
}

function readLists(kept: string | null): Waiting {
  try {
    const parsed: unknown = kept ? JSON.parse(kept) : null;
    return parsed && typeof parsed === "object" ? (parsed as Waiting) : {};
  } catch {
    return {};
  }
}

function keep(next: Waiting): void {
  pending.value = next;
  waiting.keep(Object.keys(next).length ? JSON.stringify(next) : null);
}

/** The person's list: a change not sent yet, else the account's. Null when they never chose one. */
export function accountList(list: AccountList): readonly string[] | null {
  return pending.value[list] ?? profile.saved?.[list] ?? null;
}

/** Changes a list for this person, everywhere. Saved in the background. */
export function saveList(list: AccountList, ids: readonly string[]): void {
  keep({ ...pending.value, [list]: [...ids] });
  void sendLists();
}

/** Sends the lists waiting to the server, one at a time, so one it turns away doesn't hold back the others. */
export function sendLists(): Promise<void> {
  sending ??= sendWaiting().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendWaiting(): Promise<void> {
  for (;;) {
    const before = pending.value;
    const list = LISTS.find((name) => before[name]);
    if (!list) return;
    try {
      const answer = await putSettings({ [list]: before[list] });
      if (profile.saved) profile.saved = { ...profile.saved, [list]: answer[list] ?? null };
    } catch (failure) {
      if (!refused(failure)) {
        // Offline, or the server is in trouble: it waits. A change made meanwhile still gets its own try.
        if (pending.value === before) return;
        continue;
      }
    }
    if (pending.value[list] === before[list]) {
      const { [list]: _done, ...left } = pending.value;
      keep(left);
    }
  }
}
