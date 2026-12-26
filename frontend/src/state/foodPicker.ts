import { computed, ref } from "vue";
import { putSettings } from "../api";
import { FOOD_PICKERS, type FoodPicker } from "../lib/foodKeypad";
import { pickedFrom, pickers } from "../lib/pickers";
import { profile } from "./profile";

// How a food's amount is picked on a touch screen (README, *The amount screen*). Where the app offers more than one
// picker, the choice is kept on the account so every phone opens the same one; never switched, or no longer offered, it
// is the one lib/pickers.ts starts on. A switch shows at once; one the server hasn't taken yet (offline) is kept on this
// device and sent with the next switch or when the app next starts.

const PENDING = "gymbro-food-picker-pending";

function readPending(): FoodPicker | null {
  try {
    const raw = localStorage.getItem(PENDING);
    return FOOD_PICKERS.find((picker) => picker === raw) ?? null;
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

/** The picker in use: a switch not sent yet, else the account's, else the one it starts on. */
export const foodPicker = computed<FoodPicker>(() => pickedFrom(pickers().food, pending.value ?? profile.saved?.foodPicker));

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
