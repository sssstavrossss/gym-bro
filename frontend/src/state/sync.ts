import { watch } from "vue";
import { ping } from "../api";
import { sendLists, useListsAccount } from "./accountLists";
import { connection, useAccount, whenBack, whenChance } from "./connection";
import { useRestsAccount } from "./exerciseRests";
import { useFoodPickerAccount } from "./foodPicker";
import { catchUp, loadToday, sendQueue } from "./log";
import { dayNow } from "./newDay";
import { hasSendable, useOutboxAccount } from "./outbox";
import { loadPlan, plan } from "./plan";
import { profile, retryLoad, weighInToday } from "./profile";
import { useSetPickerAccount } from "./setPicker";
import { sendPendingWorkouts, sendWaitingNow, useWorkoutAccount } from "./workout";

let started = false;

/** The profile and the plan, as they are today. */
function loadPerson(): Promise<void> {
  if (plan.state === "ready") void loadPlan();
  return retryLoad();
}

/**
 * Offline catch-up for the signed-in account: what it still has to send and its last contact time
 * load, and once the server answers again the queue goes out and the screens refresh.
 */
export function startSync(accountId: string): void {
  useAccount(accountId);
  useOutboxAccount(accountId);
  useWorkoutAccount(accountId);
  useListsAccount(accountId);
  useRestsAccount(accountId);
  useSetPickerAccount(accountId);
  useFoodPickerAccount(accountId);
  // Workouts finished offline last time go now; offline, the first chance or reconnect sends them.
  void sendPendingWorkouts();
  if (started) return;
  started = true;
  whenBack(() => {
    // Opened offline with no profile kept, or with one kept on an earlier day: load it now that the server answers.
    const old = profile.offline || (profile.weight && profile.weight.asOf !== weighInToday());
    void (old ? loadPerson() : Promise.resolve()).then(sendLists);
    void catchUp();
    void sendWaitingNow();
  });
  whenChance(() => {
    void (hasSendable() ? sendQueue() : ping());
  });
  // A new day began while the app was open. A card that asks the server for its numbers itself watches the day too.
  watch(dayNow, () => {
    if (!profile.hasSaved) return;
    void loadToday();
    void loadPerson();
  });
  // A phone asleep holds the timers: a workout whose wait ended meanwhile goes when the app is back in front.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !connection.offline) void sendPendingWorkouts();
  });
}
