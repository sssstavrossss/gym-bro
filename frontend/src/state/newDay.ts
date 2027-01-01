import { ref } from "vue";
import { todayInZone } from "../lib/dates";
import { loadToday, viewed } from "./log";
import { loadPlan, plan } from "./plan";
import { deviceTimeZone, profile, retryLoad } from "./profile";

// The app can stay open for days: a phone keeps it as it was left, and a computer leaves it on a tab. When a new day
// begins it moves on to it (README, Home).

/** How often an open app looks at the date. */
const LOOK_MS = 60_000;

/** The day it is. A card that asked the server for its numbers itself watches it, to ask again. */
export const dayNow = ref(todayInZone(deviceTimeZone()));

function look(): void {
  const today = todayInZone(deviceTimeZone());
  if (today === dayNow.value) return;
  dayNow.value = today;
  viewed.today = today;
  // Not signed in, or not set up yet: there's nothing of a day to load.
  if (!profile.hasSaved) return;
  void loadToday();
  void retryLoad();
  if (plan.state === "ready") void loadPlan();
}

/** Looks when the app is back in front, and every minute while it's open. */
export function followDay(): void {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") look();
  });
  window.setInterval(look, LOOK_MS);
}
