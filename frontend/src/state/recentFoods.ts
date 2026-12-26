import { computed, ref } from "vue";
import type { RecentFood } from "../api";
import { defaultAmount } from "../lib/foodAmount";
import { lastLogged, type LoggedAmounts } from "../lib/foodSheet";
import { deletedSince, heldEntries } from "./log";

/** For a food whose logs are all deleted, until the server leaves it out: it stays in the list and in offline search. */
function helping(food: RecentFood): LoggedAmounts {
  const { amount, unit } = defaultAmount(food);
  return { amount: Number(amount), unit, earlier: [] };
}

/** Recent foods, as the food and recipe sheets list them: the server's answer (null while it's loading or failed), each at the amount this phone last logged. */
export function useRecentFoods() {
  const answer = ref<RecentFood[] | null>(null);
  const held = computed(heldEntries);
  const lastOf = (foodId: string): LoggedAmounts | null => lastLogged(foodId, answer.value, held.value, deletedSince);
  const recents = computed<RecentFood[]>(() => (answer.value ?? []).map((food) => ({ ...food, ...(lastOf(food.id) ?? helping(food)) })));
  return { answer, recents, lastOf };
}
