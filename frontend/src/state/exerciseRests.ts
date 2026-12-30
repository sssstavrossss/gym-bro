import { putSettings, refused } from "../api";
import { waitingHere } from "../lib/waitingHere";
import { profile } from "./profile";

// The rest set by hand for each exercise (README → Rest timer), kept on the account so it follows the person to any
// phone. A change shows at once; one the server hasn't taken yet (offline) waits on this device and goes with the
// next change, or when the app next starts.

const waiting = waitingHere("gymbro-rest-pending");
let pending: Record<string, number | null> = {};
let sending: Promise<void> | null = null;

/** Loads the rests this account changed that haven't reached the server. */
export function useRestsAccount(id: string): void {
  pending = readRests(waiting.open(id));
}

function readRests(kept: string | null): Record<string, number | null> {
  try {
    const parsed: unknown = kept ? JSON.parse(kept) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number | null>) : {};
  } catch {
    return {};
  }
}

function writePending(): void {
  waiting.keep(Object.keys(pending).length ? JSON.stringify(pending) : null);
}

/** The rest this person set for the exercise, in seconds, or null when they haven't (or went back to the usual). */
export function rememberedRest(exerciseId: string): number | null {
  if (exerciseId in pending) return pending[exerciseId];
  return profile.saved?.exerciseRests?.[exerciseId] ?? null;
}

/** Keeps `seconds` as the exercise's rest from now on; null forgets it. Saved in the background. */
export function rememberRest(exerciseId: string, seconds: number | null): void {
  pending = { ...pending, [exerciseId]: seconds };
  writePending();
  void sendRests();
}

/** Sends the rests waiting to the server. One at a time; a change made meanwhile goes right after. */
export function sendRests(): Promise<void> {
  if (sending || !Object.keys(pending).length) return sending ?? Promise.resolve();
  const batch = pending;
  sending = (async () => {
    try {
      const answer = await putSettings({ exerciseRests: batch });
      // Only what was sent is done with: a change made while it went is still waiting.
      const left = { ...pending };
      for (const id of Object.keys(batch)) if (left[id] === batch[id]) delete left[id];
      pending = left;
      writePending();
      if (profile.saved) profile.saved = { ...profile.saved, exerciseRests: answer.exerciseRests ?? null };
    } catch (failure) {
      // Offline, or the server is in trouble: it waits. Turned away (an exercise the server doesn't know): it's dropped, so
      // it can't block the rest.
      if (refused(failure)) {
        pending = Object.fromEntries(Object.entries(pending).filter(([id, value]) => batch[id] !== value));
        writePending();
      }
    } finally {
      sending = null;
    }
    if (Object.keys(pending).some((id) => pending[id] !== batch[id])) await sendRests();
  })();
  return sending;
}

/** For tests: forgets what was waiting. */
export function resetRests(): void {
  pending = {};
  sending = null;
  writePending();
}
