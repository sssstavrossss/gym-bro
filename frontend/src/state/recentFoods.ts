import { computed, ref } from "vue";
import type { RecentFood } from "../api";
import { lastLogged, type LoggedAmounts } from "../lib/foodSheet";
import { heldEntries } from "./log";

/** Recent foods, as the food and recipe sheets list them: the server's answer (null while it's loading or failed), each at the amount this phone last logged. */
export function useRecentFoods() {
  const answer = ref<RecentFood[] | null>(null);
  const held = computed(heldEntries);
  const lastOf = (foodId: string): LoggedAmounts | null => lastLogged(foodId, answer.value, held.value);
  const recents = computed<RecentFood[]>(() => (answer.value ?? []).map((food) => ({ ...food, ...lastOf(food.id) })));
  return { answer, recents, lastOf };
}
