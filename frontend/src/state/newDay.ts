import { ref } from "vue";
import { todayInZone } from "../lib/dates";
import { deviceTimeZone } from "./profile";

// The app can stay open for days: a phone keeps it as it was left, and a computer leaves it on a tab. When a new day
// begins it moves on to it (README, Home).

/** How often an open app looks at the date. */
const LOOK_MS = 10_000;
/** How far into a day it counts as begun. A server whose clock is a little behind would still answer for the day before. */
const BEGUN_MS = 5_000;

const look = () => todayInZone(deviceTimeZone(), new Date(Date.now() - BEGUN_MS));

/**
 * The day it is, by this device's clock and never by an answer: one kept for offline use says the day it was asked.
 * What shows a day's numbers watches it, to ask for the new day's.
 */
export const dayNow = ref(look());

/** Looks when the app is back in front, and all the while it's open. */
export function followDay(): void {
  const follow = () => { dayNow.value = look(); };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") follow();
  });
  window.setInterval(follow, LOOK_MS);
}
