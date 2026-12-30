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

// Each list on its own, so a change made in another tab isn't written over.
const waiting = Object.fromEntries(LISTS.map((list) => [list, waitingHere(`gymbro-${list}-pending`)])) as Record<
  AccountList,
  ReturnType<typeof waitingHere>
>;
const pending = shallowRef<Waiting>({});
let sending: Promise<void> | null = null;

/** Loads the lists this account changed that haven't reached the server. */
export function useListsAccount(id: string): void {
  pending.value = Object.fromEntries(
    LISTS.map((list) => [list, readList(waiting[list].open(id))]).filter(([, ids]) => ids),
  );
}

function readList(kept: string | null): string[] | null {
  try {
    const ids: unknown = kept ? JSON.parse(kept) : null;
    return Array.isArray(ids) ? ids : null;
  } catch {
    return null;
  }
}

/** Null once it no longer waits. */
function keep(list: AccountList, ids: readonly string[] | null): void {
  const { [list]: _old, ...others } = pending.value;
  pending.value = ids ? { ...others, [list]: ids } : others;
  waiting[list].keep(ids && JSON.stringify(ids));
}

/** The person's list: a change not sent yet, else the account's. Null when they never chose one. */
export function accountList(list: AccountList): readonly string[] | null {
  return pending.value[list] ?? profile.saved?.[list] ?? null;
}

/** Changes a list for this person, everywhere. Saved in the background. */
export function saveList(list: AccountList, ids: readonly string[]): void {
  keep(list, [...ids]);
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
    if (pending.value[list] === before[list]) keep(list, null);
  }
}
