// The rest timer's end, heard from anywhere in the app: Home, Food, Progress, the workout closed or open. One watcher
// on the live workout's rest sets a timer to its end and sounds it there (README *Logging a workout*, issue #243).
// The device part (the sound, the buzz, a native notification for when the app is away) is device/restCue.ts.
import { reactive, watch } from "vue";
import { cancelRestEnd, prepareRestCue, restEndCue, scheduleRestEnd } from "../device/restCue";
import { restCueAt } from "../lib/rest";
import { workout } from "./workout";

const key = (name: string) => `gymbro-rest-${name}`;

/** Settings → Training: what a rest's end does, on this device (a sound, a buzz). Both on to start. */
export const restPrefs = reactive({ sound: read("sound"), vibrate: read("vibrate") });

function read(name: string): boolean {
  try {
    return localStorage.getItem(key(name)) !== "0";
  } catch {
    return true;
  }
}

export function setRestPref(name: "sound" | "vibrate", on: boolean): void {
  restPrefs[name] = on;
  try {
    localStorage.setItem(key(name), on ? "1" : "0");
  } catch {
    // Blocked storage: it holds until the app closes.
  }
}

let timer: number | undefined;
let started = false;

/** Starts listening for rests to end. Once, at boot (App.vue). */
export function startRestTimer(): void {
  if (started) return;
  started = true;
  prepareRestCue();
  // A new end (a set ticked off, the length changed) sets the timer again. One already past when it's set (✓ to
  // skip, a shorter length, the app opened after it ran out) ends quietly.
  // Paused, a rest holds: nothing sounds until it's resumed, and then at its new end.
  watch(() => (workout.active?.pausedAt ? null : workout.active?.restEndsAt ?? null), (ends) => {
    window.clearTimeout(timer);
    timer = undefined;
    cancelRestEnd();
    if (!ends) return;
    const at = Date.parse(ends);
    const next = restCueAt(at, Date.now());
    if (next.kind !== "wait") return;
    scheduleRestEnd(new Date(at));
    timer = window.setTimeout(() => {
      timer = undefined;
      if (workout.active?.restEndsAt !== ends) return;
      if (restCueAt(at, Date.now()).kind === "cue") restEndCue(restPrefs);
    }, next.delay);
  }, { immediate: true });
}
