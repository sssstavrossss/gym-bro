<script setup lang="ts">
import { computed, ref, watch } from "vue";
import FoodTile from "../components/FoodTile.vue";
import Icon from "../components/Icon.vue";
import { isPast } from "../lib/aiSaving";
import { MEAL, mealCardView, mealNow, type MealAnswer, type MealNow, type PreparedMeal, type Taps } from "../lib/aiMealCard";
import { useCard } from "./host";
import SavingCard from "./SavingCard.vue";

const card = useCard("prepare_meal", (answer) => ((answer as MealAnswer | null)?.meal ? mealCardView(answer as PreparedMeal, null, {}) : null));
const now = ref<MealNow | null>(null);
const taps = ref<Taps>({});
const fresh = computed(() => (card.state.now.is === "ready" ? mealCardView(card.state.now.answer.prepared, now.value, taps.value) : undefined));
const inLog = computed(() => now.value?.state === "saved");
/** Amounts can change until it's logged, and again once that's undone. */
const open = computed(() => card.state.canCall && !inLog.value && !isPast(now.value?.state ?? "draft"));
watch(now, () => { if (inLog.value || now.value?.state === "replaced") taps.value = {}; });

function change(place: number, to: number | null) {
  if (to === null || !open.value) return;
  taps.value = { ...taps.value, [place]: to };
  card.note(fresh.value!.changed);
}
</script>

<template>
  <SavingCard v-model:now="now" :card="card" :words="MEAL" :read="(answer) => mealNow(answer as MealAnswer)" :fresh="fresh" label="Gym Bro meal" failed="No meal this time" waiting="Gym Bro is putting the meal together.">
    <template #default="{ view, doing }">
      <ul>
        <li v-for="(food, place) in view.foods" :key="place" class="food" :class="{ out: !food.at }">
          <FoodTile :food="food.icon" :on="inLog && food.at > 0" />
          <div class="what">
            <p>{{ food.name }}</p>
            <p class="small quiet layers"><span>{{ food.energy }}<template v-if="food.by"> · <span class="by">{{ food.by }}</span></template></span><span aria-hidden="true">{{ food.widest.energy }}</span></p>
          </div>
          <div class="amount">
            <button v-if="card.state.canCall" type="button" class="step" :class="{ gone: !open }" :aria-label="`Less ${food.name}`" :aria-disabled="food.less === null || !!doing || undefined" @click="doing || change(place, food.less)"><Icon name="minus" :size="16" /></button>
            <span class="layers"><span aria-live="polite">{{ food.amount }}</span><span aria-hidden="true">{{ food.widest.amount }}</span></span>
            <button v-if="card.state.canCall" type="button" class="step" :class="{ gone: !open }" :aria-label="`More ${food.name}`" :aria-disabled="food.more === null || !!doing || undefined" @click="doing || change(place, food.more)"><Icon name="plus" :size="16" /></button>
          </div>
        </li>
      </ul>
      <table>
        <thead class="small quiet"><tr><td /><th scope="col">Meal</th><th scope="col"><span class="layers"><span>{{ view.day.name }}</span><span aria-hidden="true">{{ view.day.widest }}</span></span></th></tr></thead>
        <tbody>
          <tr v-for="sum in view.sums" :key="sum.name"><th scope="row">{{ sum.name }}</th><td class="meal">{{ sum.meal }}</td><td><span>{{ sum.day }}</span><template v-if="sum.of">{{ " " }}<span class="quiet">{{ sum.of }}</span></template></td></tr>
        </tbody>
      </table>
    </template>
    <template #bones>
      <div v-for="n in 3" :key="n" class="food" aria-hidden="true"><i class="bone square" /><p class="what"><i class="bone" style="width: 70%" /></p><i class="bone" style="width: 3rem" /></div>
      <p class="sums-to-come" aria-hidden="true"><i class="bone" style="width: 100%" /><i class="bone" style="width: 100%" /></p>
    </template>
  </SavingCard>
</template>

<style>
/* What the app's own parts are drawn with, in the card's colours. */
.card {
  --control-s: 32px; --radius-m: 10px; --d-edge: none;
  --color-surface-2: var(--line); --text-secondary: var(--text-2); --color-action: var(--ink); --color-on-action: var(--on-ink);
}

.food { display: flex; flex-wrap: wrap; align-items: center; gap: 0 .625rem; padding-block: .375rem; border-top: 1px solid var(--line); }
.food .what { flex-basis: 6.5rem; min-width: 0; font-weight: 500; }
.food .small { font-weight: 400; }
.food .layers > * { justify-self: start; }
.by { color: var(--text); }
.amount { display: flex; align-items: center; margin: 0 -7px 0 auto; }
.amount .layers { width: 4.25rem; min-height: 44px; align-items: center; text-align: center; overflow-wrap: anywhere; }
.amount .layers > * { justify-self: center; }
/* A 30px face in a 44px hit, as the app has it. */
.step { position: relative; isolation: isolate; display: grid; place-items: center; width: 44px; height: 44px; margin-right: -7px; padding: 0; border: 0; background: none; color: var(--text); }
.step:last-child { margin-inline: -7px 0; }
.step::before { content: ""; position: absolute; z-index: -1; inset: 7px; border: 1px solid var(--edge); border-radius: 99px; }
.step:active::before { background: var(--line); }
/* A quick answer comes before it fades. */
.step[aria-disabled] { opacity: .45; transition: opacity .15s .4s; }
.step.gone { visibility: hidden; }
.out :is(.what, .amount) { color: var(--text-3); }

table { width: 100%; border-collapse: collapse; border-top: 1px solid var(--line); }
th, td { padding: 0 0 .125rem; font-weight: 400; text-align: right; vertical-align: top; }
thead :is(th, td) { padding-top: .625rem; }
th:first-child { text-align: left; }
:is(th, td) + :is(th, td) { padding-left: .75rem; }
td span { display: inline-block; }
td, thead th { white-space: nowrap; }
td:last-child { white-space: normal; }
.meal { font-weight: 600; }
tbody tr:last-child > * { padding-bottom: .625rem; }

.past :is(.food, .by, table) { color: var(--text-3); }
.past .ftile { opacity: .55; }

.bone.square { width: 32px; height: 32px; border-radius: 10px; }
.sums-to-come { display: grid; gap: .6em; padding-block: .75rem; border-top: 1px solid var(--line); }

/* The amount has a line to itself here. */
@container (max-width: 14rem) { .amount .layers { width: 5.5rem; } }
@container (max-width: 12rem) {
  :is(table, thead, tbody) { display: block; }
  tr { display: grid; grid-template-columns: auto 1fr; }
  thead td { display: none; }
  tr > :first-child { grid-column: 1 / -1; }
  tr > :nth-child(2) { padding-left: 0; text-align: left; }
  tbody tr:last-child > :first-child { padding-bottom: .125rem; }
}
</style>
