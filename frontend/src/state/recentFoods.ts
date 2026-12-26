import { computed, ref } from "vue";
import type { RecentFood, RecentFoodsResponse } from "../api";
import { lastLogged, startAmount, type LoggedAmounts } from "../lib/foodSheet";
import { deletedSince, heldEntries } from "./log";

/** For a food whose logs are all deleted, until the server leaves it out: it stays in the list and in offline search. */
function unlogged(food: RecentFood): LoggedAmounts {
  const { amount, unit } = startAmount(food);
  return { amount: Number(amount), unit, earlier: [] };
}

/** Recent foods, as the food and recipe sheets list them: the server's last answer (null until the first), each at the amount this phone last logged. */
export function useRecentFoods() {
  const answer = ref<RecentFoodsResponse | null>(null);
  const held = computed(() => heldEntries(answer.value?.revision));
  const lastOf = (foodId: string): LoggedAmounts | null => lastLogged(foodId, answer.value?.foods ?? null, held.value, deletedSince);
  const recents = computed<RecentFood[]>(() => (answer.value?.foods ?? []).map((food) => ({ ...food, ...(lastOf(food.id) ?? unlogged(food)) })));
  return { answer, recents, lastOf };
}
