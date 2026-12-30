import { ping } from "../api";
import { sendLists, useListsAccount } from "./accountLists";
import { connection, useAccount, whenBack, whenChance } from "./connection";
import { useRestsAccount } from "./exerciseRests";
import { useFoodPickerAccount } from "./foodPicker";
import { catchUp, sendQueue } from "./log";
import { hasSendable, useOutboxAccount } from "./outbox";
import { profile, retryLoad } from "./profile";
import { useSetPickerAccount } from "./setPicker";
import { sendPendingWorkouts, sendWaitingNow, useWorkoutAccount } from "./workout";

let started = false;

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
    // Opened offline with no profile kept: load it now that the server answers.
    void (profile.offline ? retryLoad() : Promise.resolve()).then(sendLists);
    void catchUp();
    void sendWaitingNow();
  });
  whenChance(() => {
    void (hasSendable() ? sendQueue() : ping());
  });
  // A phone asleep holds the timers: a workout whose wait ended meanwhile goes when the app is back in front.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !connection.offline) void sendPendingWorkouts();
  });
}
