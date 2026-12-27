import { computed, shallowRef } from "vue";
import { getRecap, type RecapResponse } from "../api";
import { todayIso } from "../lib/dates";
import { recapWords } from "../lib/monthRecap";
import { numbersAtHand, trainingNumbers } from "./behind";
import { weightUnit } from "./units";

/** The newest finished month with something logged: Home's card, Progress's row and the month the sheet opens on. */
const latest = shallowRef<RecapResponse | null | undefined>(undefined);
/** Undefined until it's known, null when no month has anything. */
export const latestRecap = computed(() => latest.value);

/** A month in words, with Strength from the training numbers the rest of the app reads. */
export const wordsOf = (answer: RecapResponse) => recapWords(answer, trainingNumbers.value, weightUnit(), todayIso());
export const latestWords = computed(() => (latest.value ? wordsOf(latest.value) : null));

let asked = 0;
/** Asks for it, with the training numbers, so strength is in it from the start. A failure keeps what's here and says nothing. */
export async function loadLatestRecap(): Promise<void> {
  const turn = ++asked;
  try {
    const [last] = await Promise.all([getRecap(), numbersAtHand()]);
    const newest = last.available[0];
    const answer = newest && newest !== last.month ? await getRecap(newest) : newest ? last : null;
    if (turn === asked) latest.value = answer;
  } catch {
    if (turn === asked) latest.value ??= null;
  }
}
