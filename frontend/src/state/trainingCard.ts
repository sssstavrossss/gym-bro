import { reactive } from "vue";
import { ApiError, putSettings, ServerUnreachable, type TrainingNumbersResponse } from "../api";
import type { PickSlot } from "../lib/trainingCard";
import { profile } from "./profile";

/**
 * Home's Training numbers card (README → Training numbers on Home): its last answer, which the pages sheet reads for
 * the card's picks, and a count the card watches to load again once a pick is saved.
 */
export const trainingCard = reactive({
  data: null as TrainingNumbersResponse | null,
  saved: 0,
});

/**
 * Saves the Big three or Your lifts on the account; an empty list goes back to the defaults. Resolves with an
 * error to show, or "".
 */
export async function savePicks(slot: PickSlot, ids: readonly string[]): Promise<string> {
  try {
    const answer = await putSettings(slot === "bigThree" ? { bigThree: [...ids] } : { cardLifts: [...ids] });
    if (profile.saved) profile.saved = { ...profile.saved, bigThree: answer.bigThree ?? null, cardLifts: answer.cardLifts ?? null };
    trainingCard.saved += 1;
    return "";
  } catch (failure) {
    return failure instanceof ServerUnreachable ? "You're offline, so the lines weren't changed."
      : failure instanceof ApiError ? failure.message : "Couldn't save the lines.";
  }
}
