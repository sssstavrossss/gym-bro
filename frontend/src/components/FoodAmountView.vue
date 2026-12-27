<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import AmountScreen, { type AmountChip, type AmountUnit } from "./AmountScreen.vue";
import AmountTape from "./AmountTape.vue";
import Icon from "./Icon.vue";
import Keypad from "./Keypad.vue";
import NumberField from "./NumberField.vue";
import NumberKeys from "./NumberKeys.vue";
import NutrientCard from "./NutrientCard.vue";
import { primeKeyboard } from "../lib/focusField";
import { START_PIECE_MAX, helpingGrams, parseAmount, unitsForFood } from "../lib/foodAmount";
import { FOOD_TAPE, fastAmounts, keyAmounts, sizesFirst, snapTo, tapeMarks, tapeScale, type TapeSize } from "../lib/foodTape";
import { isConverted, toShown, unitName } from "../lib/foodUnits";
import { stepKeyText } from "../lib/numberKeys";
import { pickers } from "../lib/pickers";
import { keyboardEntry } from "../lib/viewport";
import { chooseFoodPicker, foodPicker } from "../state/foodPicker";
import { foodUnit } from "../state/units";
import type { OwnServing } from "../lib/foodAmount";
import type { MacroAmounts, MacroGoal } from "../lib/macros";
import type { FoodAmount } from "../lib/useFoodAmount";

/**
 * A food's amount screen: its name, the amount in grams (or ml) with what picks it and fast buttons under it, the
 * serving form, and the nutrient card for that amount. On a touch screen the picker is the number keys, the keypad or
 * the tape: `food` in `lib/pickers.ts` says which are offered, and with more than one a switch in the amount box picks,
 * saved on the account. With a keyboard the box is a field over the tape. The food sheet logs from it and the recipe
 * sheet adds an ingredient from it. A piece or serving is a mark on the tape and a fast button that sets its weight;
 * the amount is saved in grams. A food with no weight at all counts servings the same way. State lives in
 * `useFoodAmount`, the tape's rules in `lib/foodTape.ts`; the layout is `AmountScreen`.
 */
const props = withDefaults(defineProps<{
  amount: FoodAmount;
  /** The Macros page's title: "Today after adding", "This ingredient". */
  macroTitle: string;
  /** Targets for the Macros bars. Without one the page lists the amounts. */
  goal?: MacroGoal | null;
  /** Totals the food is added to (the day, less an entry being edited). */
  before?: MacroAmounts;
}>(), { goal: null, before: () => ({ kcal: 0, p: 0, f: 0, c: 0 }) });
const emit = defineEmits<{ submit: [] }>();

const a = reactive(props.amount);
const screen = ref<InstanceType<typeof AmountScreen> | null>(null);
const field = computed(() => screen.value?.field ?? null);
defineExpose({ field });

const after = computed<MacroAmounts>(() => ({
  kcal: props.before.kcal + a.adding.kcal,
  p: props.before.p + a.adding.p,
  f: props.before.f + a.adding.f,
  c: props.before.c + a.adding.c,
}));

const setting = computed(() => foodUnit());
/** In the shown unit: grams stay grams, ounces with Food set to oz. */
const shownOf = (grams: number) => toShown(grams, a.unit, setting.value);
const isWeight = (unit: string) => unit === "g" || unit === "ml";

// Only a product whose label might be per 100 g or per 100 ml still has a unit to choose: g or ml.
const units = computed<AmountUnit[]>(() => {
  const weights = a.units.filter((choice) => isWeight(choice.unit));
  return weights.length > 1 ? weights.map((choice) => ({ id: choice.unit, label: choice.label, on: choice.unit === a.unit })) : [];
});
function setUnit(id: string) {
  const choice = a.units.find((item) => item.unit === id);
  if (choice) a.setUnit(choice);
}

const value = computed(() => parseAmount(a.amountText) || 0);
/** An entry keeps its own units; one logged in grams borrows the food's sizes as they are now, for the fast buttons. */
const sized = computed(() => {
  if (!a.entry || !a.food || sizesFirst(a.units).length || a.unit !== "g") return a.units;
  return [...a.units, ...sizesFirst(unitsForFood(a.food))];
});
/** The food's sizes with a weight, last time's unit first, in the shown unit. */
const sizes = computed<TapeSize[]>(() => (a.isCount ? [] : sizesFirst(sized.value, a.lastAmount?.unit).map((choice) => ({
  unit: choice.unit,
  name: (count: number) => unitName(choice, count, setting.value),
  each: shownOf(choice.gramsEach ?? 0),
}))));
const usualGrams = computed(() => a.food?.usualQuantity ?? null);
/** A helping in the shown unit: the food's own size, else its usual amount, else 100. A whole cabbage is no helping. */
const helping = computed(() => {
  const size = sizes.value.find((item) => item.unit !== "piece" || item.each <= shownOf(START_PIECE_MAX));
  const own = size?.each ?? (a.food ? helpingGrams(a.food) : null);
  return own ?? shownOf(usualGrams.value ?? FOOD_TAPE.fallback);
});
const scale = computed(() => tapeScale(helping.value, a.isCount ? "count" : isConverted(a.unit, setting.value) ? "oz" : "metric"));
/** An amount logged before, in the shown unit and its own words ("2 stk"). Null when it can't be told in this unit. */
function loggedShown(logged: { amount: string; unit: string }) {
  const amount = parseAmount(logged.amount);
  if (isWeight(logged.unit) || logged.unit === a.unit) {
    if (a.isCount !== !isWeight(logged.unit)) return null;
    const shown = a.isCount ? amount : shownOf(amount);
    return { value: shown, label: `${shown} ${a.unitWord}` };
  }
  const choice = a.units.find((item) => item.unit === logged.unit);
  if (!choice?.gramsEach || a.isCount) return null;
  return { value: Math.round(shownOf(amount * choice.gramsEach) * 10) / 10, label: `${amount} ${unitName(choice, amount, setting.value)}` };
}
const last = computed(() => (a.lastAmount ? loggedShown(a.lastAmount) : null));
const marks = computed(() => tapeMarks(scale.value, sizes.value[0] ?? null, sizes.value.length || a.isCount ? null : usualGrams.value != null ? shownOf(usualGrams.value) : null, last.value?.value ?? null));
const fast = computed(() => fastAmounts({ sizes: sizes.value, last: last.value, helping: helping.value, tick: scale.value.tick, unitWord: a.unitWord, counting: a.isCount }));
const offered = computed(() => (picker.value === "keys" ? keyAmounts(fast.value, a.earlierAmounts.map(loggedShown).filter((row) => row != null)) : fast.value));
const chips = computed<AmountChip[]>(() => [
  ...offered.value.map((item) => ({ id: item.id, label: item.label, detail: item.detail, on: Math.abs(item.value - value.value) < 1e-6 })),
  ...(a.canAddServing ? [{ id: "serving", label: a.servingOpen ? "Close" : "Serving", icon: a.servingOpen ? "x" : "plus" }] : []),
]);
const tapeText = (shown: number) => `${shown} ${a.unitWord}`;
const tapeFormat = (shown: number) => (a.isCount ? String(shown) : String(Math.round(shown * 10) / 10));

/** What picks the amount under the box; with a keyboard the box is a field, over the tape. */
const picker = computed(() => (keyboardEntry.value ? "tape" : foodPicker.value));
const SWITCH = { keys: { label: "Keys", icon: "keypad" }, keypad: { label: "Keypad", icon: "keypad" }, tape: { label: "Tape", icon: "tape" } } as const;
const switchable = computed(() => (!keyboardEntry.value && pickers().food.offer.length > 1 ? pickers().food.offer : []));

function setChip(id: string) {
  if (id === "serving") {
    toggleServing();
    return;
  }
  const item = offered.value.find((row) => row.id === id);
  if (!item) return;
  a.setAmount(item.value);
  // On keys the next press starts a new amount, as when the screen opened.
  if (picker.value !== "tape") a.fresh = true;
}
function setFromTape(shown: number) {
  a.setAmount(snapTo(shown, scale.value.tick));
}
function toggleServing() {
  if (!a.servingOpen) primeKeyboard();
  a.toggleServingForm();
}
function editServing(row: OwnServing) {
  primeKeyboard();
  a.editServing(row);
}
</script>

<template>
  <AmountScreen
    ref="screen"
    :title="a.title"
    :amount-text="a.amountText"
    :field-label="`Amount in ${a.fieldUnit}`"
    :unit-word="a.unitWord"
    :units="units"
    units-label="Unit"
    :chips="chips"
    :pickable="false"
    @focus="a.fresh = true"
    @input="a.input"
    @submit="emit('submit')"
    @unit="setUnit"
    @chip="setChip"
  >
    <template #box-end>
      <div v-if="switchable.length" class="pswitch inbox" role="radiogroup" aria-label="Pick the amount with" @click.stop>
        <button
          v-for="each in switchable" :key="each" type="button" role="radio" class="psb" :class="{ on: picker === each }" :aria-checked="picker === each"
          :aria-label="SWITCH[each].label" :data-food-picker="each" @click="chooseFoodPicker(each)"
        ><Icon :name="SWITCH[each].icon" :size="16" /></button>
      </div>
    </template>
    <template #tape>
      <template v-if="picker === 'keys'">
        <span class="sr-only" aria-live="polite">{{ a.amountText || "0" }} {{ a.fieldUnit }}</span>
        <NumberKeys
          corner="." side="food" :step="stepKeyText({ format: 'num', step: scale.tick })"
          @key="a.key" @step="(by) => a.moveTo(value + by * scale.tick)" @times="(by) => a.moveTo(value * by)"
        />
      </template>
      <Keypad v-else-if="picker === 'keypad'" @key="a.key" />
      <AmountTape
        v-else
        :key="`${a.food?.id ?? a.entry?.id}-${a.unit}`" :model-value="value" :scale="scale" :marks="marks" :label="`Amount tape, ${a.fieldUnit}`"
        :value-text="tapeText(value)" :format="tapeFormat" @update:model-value="setFromTape"
      />
    </template>
    <template #meta>
      <slot name="meta" />
      <span class="per100">{{ a.per100 }}</span>
      <slot name="meta-end" />
    </template>
    <template #notice><slot name="notice" /></template>
    <template #subline>{{ a.sizeLine }}</template>
    <template #extra>
      <div v-if="a.servingOpen" class="well svform col">
        <div class="row gap8 wrapc">
          <span class="t-label">1</span>
          <input v-model="a.servingNameText" v-autofocus class="field sinp t-body" type="text" maxlength="16" autocomplete="off" aria-label="Serving name" placeholder="slice" />
          <span class="t-label">=</span>
          <NumberField
            v-model="a.servingGrams" class="field sinp t-body num" :dial="a.servingWord === 'oz' ? 'food.oz' : 'food.grams'" :label="`${a.servingWord === 'oz' ? 'Ounces' : 'Grams'} in one serving`"
            :placeholder="a.servingWord === 'oz' ? '1.2' : '35'" @keydown.enter.prevent="a.saveServing"
          />
          <span class="t-label c2">{{ a.servingWord }}</span>
          <button type="button" class="btn sm primary t-label" :disabled="Boolean(a.servingProblem) || a.savingServing" @click="a.saveServing"><Icon name="check" :size="14" :sw="2.4" /> Save</button>
        </div>
        <div class="row gap8 wrapc">
          <span class="t-capn c2"><Icon name="lock" :size="10" :sw="2.4" /> Private — only you see your servings.</span>
          <button v-for="row in a.ownServings" :key="'e' + row.id" type="button" class="btn sm secondary t-label" @click="editServing(row)"><Icon name="edit" :size="14" /> Edit “{{ row.name }}”</button>
          <button v-for="row in a.ownServings" :key="'d' + row.id" type="button" class="btn sm secondary t-label" :aria-label="`Remove serving ${row.name}`" @click="a.dropServing(row)"><Icon name="trash" :size="14" /> Remove “{{ row.name }}”</button>
        </div>
        <p v-if="a.servingProblem && (a.servingNameText.trim() || a.servingGrams.trim())" class="t-capn errline" role="status">{{ a.servingProblem }}</p>
      </div>
    </template>
    <template #card>
      <NutrientCard :title="macroTitle" :goal="goal" :eaten="after" :adding="a.adding" :values="a.values" :entries="a.sources" :carbs="a.preview.carbs" portion :per100="a.per100Values" label="Food nutrients" />
    </template>
    <template #alerts><slot name="alerts" /></template>
    <template #hint><slot name="hint" /></template>
    <template #note><slot name="note" /></template>
    <template #actions><slot name="actions" /></template>
  </AmountScreen>
</template>

<style scoped>
/* In the sunk amount box the switch's track is the page's colour, so it reads as a control. */
.pswitch.inbox { --btn-bg: var(--color-surface); }
.per100 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gap8 { gap: var(--space-s); }
.wrapc { flex-wrap: wrap; justify-content: center; }
.svform { gap: var(--space-s); align-items: center; width: 100%; }
.field { flex: none; }
.sinp { width: 110px; }
.sinp.num { width: 72px; }
.errline { margin: 0; color: var(--text-secondary); min-height: 1.2em; }
html.dt-xl .per100 { overflow: visible; text-overflow: clip; white-space: normal; }
</style>
