import { computed, ref } from "vue";
import { putSettings } from "../api";
import { foodPickerOf, type FoodPicker } from "../lib/foodKeypad";
import { profile } from "./profile";

// How a food's amount is picked on a touch screen (README, *The amount screen*): the keypad or the tape, kept on the
// account so every phone opens the same one. Never switched, it's the keypad. A switch shows at once; one the server
// hasn't taken yet (offline) is kept on this device and sent with the next switch or when the app next starts.

const PENDING = "gymbro-food-picker-pending";

function readPending(): FoodPicker | null {
  try {
    const raw = localStorage.getItem(PENDING);
    return raw === "keypad" || raw === "tape" ? raw : null;
  } catch {
    return null;
  }
}
function writePending(value: FoodPicker | null): void {
  try {
    if (value) localStorage.setItem(PENDING, value);
    else localStorage.removeItem(PENDING);
  } catch {
    /* it waits in memory */
  }
}

const pending = ref<FoodPicker | null>(readPending());

/** The picker in use: a switch not sent yet, else the account's, else the keypad. */
export const foodPicker = computed<FoodPicker>(() => pending.value ?? foodPickerOf(profile.saved?.foodPicker));

/** Switches the picker for this person, everywhere. */
export async function chooseFoodPicker(value: FoodPicker): Promise<void> {
  pending.value = value;
  writePending(value);
  if (profile.saved) profile.saved = { ...profile.saved, foodPicker: value };
  await sendFoodPicker();
}

/** Sends a switch that hasn't reached the server; it stays on the device until one does. */
export async function sendFoodPicker(): Promise<void> {
  const value = pending.value;
  if (!value || !profile.saved) return;
  try {
    const answer = await putSettings({ foodPicker: value });
    if (pending.value === value) {
      pending.value = null;
      writePending(null);
    }
    if (profile.saved) profile.saved = { ...profile.saved, foodPicker: answer.foodPicker ?? value };
  } catch {
    /* offline or refused: kept on this device, sent next time */
  }
}
