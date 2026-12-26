import { computed, ref } from "vue";
import { putSettings } from "../api";
import { pickedFrom, pickers } from "../lib/pickers";
import { SET_PICKERS, type SetPicker } from "../lib/setDock";
import { profile } from "./profile";

// How a live workout's set numbers are picked on the dock (README, *Logging a workout*): the strips, the pad or the
// keys, kept on the account so every phone opens the same one. Never switched, or no longer offered, it is the one
// lib/pickers.ts starts on. A switch shows at once; one the server hasn't taken yet (offline) is kept on this device and
// sent with the next switch or when the app next starts.

const PENDING = "gymbro-set-picker-pending";

function readPending(): SetPicker | null {
  try {
    const raw = localStorage.getItem(PENDING);
    return raw && raw in SET_PICKERS ? (raw as SetPicker) : null;
  } catch {
    return null;
  }
}
function writePending(value: SetPicker | null): void {
  try {
    if (value) localStorage.setItem(PENDING, value);
    else localStorage.removeItem(PENDING);
  } catch {
    /* it waits in memory */
  }
}

const pending = ref<SetPicker | null>(readPending());

/** The picker in use: a switch not sent yet, else the account's, else the one it starts on. One not offered is passed over. */
export const setPicker = computed<SetPicker>(() => {
  const { set } = pickers();
  return pickedFrom(set, set.offer.find((picker) => picker === pending.value) ?? profile.saved?.setPicker);
});

/** Switches the picker for this person, everywhere. */
export async function chooseSetPicker(value: SetPicker): Promise<void> {
  pending.value = value;
  writePending(value);
  if (profile.saved) profile.saved = { ...profile.saved, setPicker: value };
  await sendSetPicker();
}

/** Sends a switch that hasn't reached the server; it stays on the device until one does. */
export async function sendSetPicker(): Promise<void> {
  const value = pending.value;
  if (!value || !profile.saved) return;
  try {
    const answer = await putSettings({ setPicker: value });
    if (pending.value === value) {
      pending.value = null;
      writePending(null);
    }
    if (profile.saved) profile.saved = { ...profile.saved, setPicker: answer.setPicker ?? value };
  } catch {
    /* offline or refused: kept on this device, sent next time */
  }
}
