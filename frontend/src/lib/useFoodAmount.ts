import { computed, ref, watch, type Ref } from "vue";
import { ApiError, createServing, deleteServing, ServerUnreachable, updateServing, type FoodSearchRow } from "../api";
import {
  convertAmount,
  defaultAmount,
  helpingGrams,
  distinctUnits,
  gramText,
  hasGramBasis,
  macroFigure,
  macrosForFood,
  normalizeUnit,
  parseAmount,
  per100Line,
  scaleStored,
  servingName,
  unitsForEntry,
  unitsForFood,
  type OwnServing,
  type UnitChoice,
} from "./foodAmount";
import { amountForRecent, lastAmountFor } from "./foodSheet";
import {
  foodAmountLabel,
  isConverted,
  unitName,
  fromShown,
  readField,
  servingErrorIn,
  shownChoices,
  shownField,
  shownWeightWord,
  sizeLabel,
  toShown,
  typingLimits,
  type ShownAmount,
} from "./foodUnits";
import { amountAfter, pressKey } from "./foodKeypad";
import { int } from "./format";
import type { MacroAmounts } from "./macros";
import { foodSource, scaleMap, valuesOf, type NutrientMap, type NutrientSource } from "./nutrients";
import { afterInsertion, nextQuickInput, tookWholeSelection } from "./quickEntry";
import { toast } from "../ui";
import type { LogEntry } from "../state/log";
import { foodCountry } from "../state/profile";
import { foodUnit } from "../state/units";
import { foodTitle } from "./foodOrigin";
import { typicalGrams } from "./foodTape";

export interface FoodAmountOptions {
  /** A logged entry being edited: its own units and stored values, not the food's. */
  entry?: () => LogEntry | null;
  /** Shared with the sheet: a serving that can't be saved says why here. */
  formError: Ref<string>;
  /** Shared with the sheet: the server could not be reached. */
  saveError: Ref<boolean>;
  /** A serving was saved or removed: lists that hold this food can update their copy. */
  onServings?: (foodId: string, servings: OwnServing[]) => void;
  /** The amount this person last logged of a food, and the ones before it, for the chips. */
  lastLogged?: (foodId: string) => { amount: number; unit: string; earlier?: { amount: number; unit: string }[] } | null;
}

/**
 * The amount screen's state, shared by the food sheet (log a food) and the recipe sheet
 * (add an ingredient): the food, the amount and unit as typed, the macros and nutrients of
 * that amount, and the private serving form. `FoodAmountView` draws it.
 *
 * With Food set to oz, `amountText` is typed in ounces (or fl oz) and `amountNumber` is still
 * grams (or ml), the unit the API, the preview and the macros use.
 */
export function useFoodAmount(options: FoodAmountOptions) {
  const { formError, saveError } = options;
  const entry = computed(() => options.entry?.() ?? null);
  const food = ref<FoodSearchRow | null>(null);
  const amountText = ref("100");
  const unit = ref<UnitChoice["unit"]>("g");
  /** The next key replaces the amount instead of adding to it. */
  const fresh = ref(true);
  /** The amount is the one the food started at, and nobody has changed it. */
  let untouched = false;
  /** The stored amount the field was filled from, so an untouched field saves it exactly. */
  const origin = ref<ShownAmount | null>(null);

  const setting = computed(() => foodUnit());

  const units = computed(() => {
    const current = entry.value;
    if (current?.source === "recipe" && (current.grams == null || current.grams <= 0)) {
      return [{ unit: "portion", label: "portion", gramsEach: null }];
    }
    const choices = current ? unitsForEntry(current) : food.value ? distinctUnits(unitsForFood(food.value), unit.value) : [];
    return shownChoices(choices, setting.value);
  });
  /** Grams or ml for the API, from what is typed (ounces with Food set to oz). */
  const amountNumber = computed(() => readField(amountText.value, unit.value, setting.value, origin.value));
  /** The food's own measure: what a serving or piece size is in. */
  const baseUnit = computed<"g" | "ml">(() => (units.value.some((item) => item.unit === "ml") && !units.value.some((item) => item.unit === "g") ? "ml" : "g"));
  const preview = computed(() => {
    if (entry.value) return scaleStored(entry.value, amountNumber.value, unit.value);
    if (food.value) return macrosForFood(food.value, amountNumber.value, unit.value);
    return { kcal: 0, protein: 0, fat: 0, carbs: 0, grams: null as number | null };
  });
  const adding = computed<MacroAmounts>(() => ({ kcal: preview.value.kcal, p: preview.value.protein, f: preview.value.fat, c: preview.value.carbs }));
  const isCount = computed(() => unit.value !== "g" && unit.value !== "ml");
/** The chosen unit's short name, as on its chips: "g", "oz", "stk", "slices". */
  const unitWord = computed(() => {
    const choice = units.value.find((item) => item.unit === unit.value);
    return choice ? unitName(choice, amountNumber.value || 0, setting.value) : foodAmountLabel(amountNumber.value || 0, unit.value, setting.value).replace(/^[\d.]+ /, "");
  });
  const gramsEach = computed(() => units.value.find((item) => item.unit === unit.value)?.gramsEach ?? null);
  /** Under an amount typed in ounces, what is saved: "= 113 g". */
  const metricLine = computed(() => (isConverted(unit.value, setting.value) ? `= ${int(amountNumber.value)} ${normalizeUnit(unit.value)}` : ""));
  /** The amount last logged of this food, when it still has that unit. Not while editing an entry. */
  const lastAmount = computed(() => {
    const shown = food.value;
    const logged = shown ? lastOf(shown) : null;
    return shown && logged ? lastAmountFor(shown, logged.amount, logged.unit) : null;
  });
  /** The other amounts logged of it, newest first, under the same rule. */
  const earlierAmounts = computed(() => {
    const shown = food.value;
    if (!shown) return [];
    return (lastOf(shown)?.earlier ?? []).map((logged) => lastAmountFor(shown, logged.amount, logged.unit)).filter((logged) => logged != null);
  });
  /**
   * Beside the amount, what it comes to: a count's total weight ("= 112 g"), the grams saved for ounces
   * ("= 113 g"), or a weight in the food's first piece or serving ("≈ 1.8 stk").
   */
  const sizeLine = computed(() => {
    const grams = preview.value.grams;
    if (isCount.value) return grams != null && gramsEach.value ? `= ${size(grams, true)}` : "";
    if (metricLine.value) return metricLine.value;
    const piece = units.value.find((item) => item.unit !== "g" && item.unit !== "ml" && item.gramsEach);
    if (!piece?.gramsEach || !grams) return "";
    const count = Math.round((grams / piece.gramsEach) * 10) / 10;
    return `≈ ${count} ${unitName(piece, count, setting.value)}`;
  });
  /** The unit the amount field is typed in, for its label: "g", "oz", "fl oz", "serving". */
  const fieldUnit = computed(() => (isConverted(unit.value, setting.value) ? shownWeightWord(unit.value, setting.value) : unit.value));
  /** The word for the serving form's weight: g or oz. */
  const servingWord = computed(() => shownWeightWord("g", setting.value));

  /** A serving or piece size in the shown unit: "150 g" or "5.3 oz". `whole` rounds grams for a total. */
  function size(value: number, whole = false): string {
    if (whole && setting.value === "g") return `${int(value)} ${baseUnit.value}`;
    return sizeLabel(value, baseUnit.value, setting.value);
  }
  const title = computed(() => (food.value ? foodTitle(food.value, foodCountry()) : entry.value?.name ?? ""));
  const per100 = computed(() => {
    if (food.value && !entry.value) return per100Line(food.value);
    const current = entry.value;
    if (!current) return "";
    if (current.source === "recipe" && current.unit === "portion") {
      const each = current.amount || 1;
      return `per portion · ${int(current.kcal / each)} kcal · P${macroFigure(current.protein / each)} F${macroFigure(current.fat / each)} C${macroFigure(current.carbs / each)}`;
    }
    if (current.grams && current.grams > 0) {
      const factor = 100 / current.grams;
      return `per 100 ${current.unit === "ml" ? "ml" : "g"} · ${int(current.kcal * factor)} kcal · P${macroFigure(current.protein * factor)} F${macroFigure(current.fat * factor)} C${macroFigure(current.carbs * factor)}`;
    }
    const each = current.amount || 1;
    return `per serving · ${int(current.kcal / each)} kcal · P${macroFigure(current.protein / each)} F${macroFigure(current.fat / each)} C${macroFigure(current.carbs / each)}`;
  });

  // Nutrients for the swipe card: per 100 (or per unit) and for the amount typed.
  const source = computed<NutrientSource | null>(() => {
    const shown = food.value;
    if (shown && !entry.value) {
      return foodSource(shown);
    }
    return entry.value;
  });
  const factor = computed(() => {
    const grams = preview.value.grams;
    if (grams != null && grams > 0) return grams / 100;
    const base = entry.value?.amount || 1;
    return amountNumber.value / base;
  });
  const per100Values = computed<NutrientMap>(() => {
    const current = source.value;
    if (!current) return {};
    if (food.value && !entry.value) return valuesOf(current);
    const stored = entry.value;
    const perUnit = stored?.grams && stored.grams > 0 ? 100 / stored.grams : 1 / (stored?.amount || 1);
    return scaleMap(valuesOf(current), perUnit);
  });
  const values = computed<NutrientMap>(() => scaleMap(per100Values.value, factor.value));
  const sources = computed(() => (source.value ? [source.value] : []));

  /**
   * Show a food at `preset`, else at the amount last logged of it (opened from search too, not only from Recent), else
   * at its own default (`defaultAmount`: a serving, a portion or a piece before 100 g).
   */
  function show(next: FoodSearchRow, preset?: { amount: number; unit: string }) {
    startAt(next, preset ?? lastOf(next));
    untouched = !preset;
    resetServingForm();
  }

  const lastOf = (shown: FoodSearchRow) => (entry.value ? null : options.lastLogged?.(shown.id) ?? null);

  function startAt(next: FoodSearchRow, last: { amount: number; unit: string } | null) {
    const start = last ? amountForRecent(next, last.amount, last.unit) : defaultAmount(next);
    // A food with no size starts at a usual helping for its kind, not 100 g (#265, `FOOD_TAPE.typical`).
    const usual = !last && !helpingGrams(next) && (start.unit === "g" || start.unit === "ml") && start.amount === "100" ? typicalGrams(next.name, next.nameEn) : null;
    food.value = next;
    placeWeighed(usual != null ? String(usual) : start.amount, start.unit);
    fresh.value = true;
  }

  // The recent foods can come in after the food is on screen (#535).
  watch(() => {
    const last = food.value && lastOf(food.value);
    return last ? `${last.amount} ${last.unit}` : null;
  }, () => {
    if (!untouched || !food.value || !lastAmount.value) return;
    startAt(food.value, lastOf(food.value));
    untouched = true;
  });

  /** Fill the field from a stored amount in grams or a count; with Food set to oz it shows ounces. */
  function place(stored: string, next: string) {
    const field = shownField(stored, next, setting.value);
    unit.value = next;
    amountText.value = field.text;
    origin.value = field;
    untouched = false;
  }

  /**
   * Fill the field in grams (or ml) whenever the food has a weight: the amount is picked on a tape in grams and saved
   * in grams, and a count with a weight ("2 stk", a serving) is only a way to get there. A food with no weight
   * (nutrients per serving, a recipe portion logged without one) keeps its count.
   */
  function placeWeighed(stored: string, next: string) {
    const weight = units.value.find((item) => item.unit === "g" || item.unit === "ml");
    const choice = units.value.find((item) => item.unit === next);
    if (weight && choice && choice !== weight && choice.unit !== "g" && choice.unit !== "ml" && choice.gramsEach) {
      place(String(Math.round(parseAmount(stored) * choice.gramsEach * 10) / 10), weight.unit);
      return;
    }
    place(stored, next);
  }

  /** Show a stored amount (an entry being edited), in grams when it has a weight. */
  function showStored(amount: number, next: string) {
    placeWeighed(String(amount), next);
    fresh.value = true;
  }

  // The entry being edited can change under the sheet, as a restored copy set back by its weight then reads grams. An
  // amount in a unit it no longer offers moves to its weight, so Save sends a unit the server takes.
  watch(entry, (now, before) => {
    if (!now || !before || now.idempotencyKey !== before.idempotencyKey) return;
    if (units.value.some((item) => item.unit === unit.value)) return;
    const grams = scaleStored(before, amountNumber.value, unit.value).grams;
    if (grams != null && units.value.some((item) => item.unit === "g")) showStored(grams, "g");
  });

  function setUnit(next: UnitChoice) {
    if (next.unit === unit.value) return;
    if ((unit.value === "g" || unit.value === "ml") && (next.unit === "g" || next.unit === "ml")) {
      unit.value = next.unit;
      untouched = false;
      fresh.value = true;
      formError.value = "";
      return;
    }
    const current = units.value.find((item) => item.unit === unit.value);
    const amount = amountNumber.value;
    fresh.value = true;
    formError.value = "";
    place(convertAmount(amount, current, next), next.unit);
  }

  function setAmount(value: number) {
    amountText.value = String(value);
    untouched = false;
    fresh.value = false;
    formError.value = "";
  }

  function limits() {
    return typingLimits(unit.value, setting.value);
  }

  /** One press on the keypad: the first replaces the amount, the rest type onto it (`lib/foodKeypad.ts`). */
  function key(pressed: string) {
    const { maxInt, decimals } = limits();
    amountText.value = pressKey(amountText.value, pressed, fresh.value, maxInt, decimals);
    untouched = false;
    fresh.value = false;
    formError.value = "";
  }

  /** ×2, ½, + and − on the number keys: the amount moves to `next` and the next press starts a new one. */
  function moveTo(next: number) {
    const { maxInt, decimals } = limits();
    // Ounces are typed to a tenth but step by a quarter.
    const moved = amountAfter(next, maxInt, isConverted(unit.value, setting.value) ? 2 : decimals);
    if (moved == null) {
      navigator.vibrate?.(20);
      return;
    }
    setAmount(moved);
    fresh.value = true;
  }

  /** For the number keys (or the wheel) as the number changes: what an amount in the shown unit adds. "248 kcal · 31 g protein", "= 113 g" in ounces. */
  function liveLine(shown: number): string {
    const amount = fromShown(shown, unit.value, setting.value);
    const scaled = entry.value ? scaleStored(entry.value, amount, unit.value) : food.value ? macrosForFood(food.value, amount, unit.value) : null;
    if (!scaled) return "";
    const line = `${int(scaled.kcal)} kcal · ${int(scaled.protein)} g protein`;
    return isConverted(unit.value, setting.value) ? `= ${int(amount)} ${normalizeUnit(unit.value)} · ${line}` : line;
  }

  function input(event: Event) {
    const field = event.target as HTMLInputElement;
    const replace = fresh.value;
    afterInsertion(field, (raw) => {
      let text = replace && !tookWholeSelection(field) ? nextQuickInput(amountText.value, raw, true, 8) : raw;
      fresh.value = false;
      untouched = false;
      text = text.replace(",", ".").replace(/[^0-9.]/g, "");
      const { maxInt, decimals } = limits();
      const [whole, fraction] = text.split(".");
      const value = fraction === undefined ? (whole ?? "").slice(0, maxInt) : `${(whole ?? "").slice(0, maxInt)}.${fraction.slice(0, decimals)}`;
      amountText.value = value;
      if (field.value !== value) field.value = value;
    });
  }

  // Private servings ("1 slice = 35 g"), saved on the food for this person only.
  const canAddServing = computed(() => Boolean(food.value && hasGramBasis(food.value) && !entry.value));
  const ownServings = computed(() => (food.value?.servings ?? []).filter((row) => row.grams > 0 && servingName(row.name)));
  const servingOpen = ref(false);
  const servingNameText = ref("");
  const servingGrams = ref("");
  const servingEditId = ref<string | null>(null);
  const savingServing = ref(false);
  /** The serving form's weight in grams, typed in ounces with Food set to oz. */
  const servingOrigin = ref<ShownAmount | null>(null);
  const servingGramsValue = computed(() => readField(servingGrams.value, "g", setting.value, servingOrigin.value));
  const servingProblem = computed(() => servingErrorIn(servingNameText.value, servingGramsValue.value, setting.value));

  function resetServingForm() {
    servingOpen.value = false;
    servingNameText.value = "";
    servingGrams.value = "";
    servingOrigin.value = null;
    servingEditId.value = null;
  }

  function toggleServingForm() {
    const opening = !servingOpen.value;
    resetServingForm();
    servingOpen.value = opening;
  }

  function editServing(row: OwnServing) {
    servingOpen.value = true;
    servingEditId.value = row.id;
    servingNameText.value = row.name;
    const field = shownField(gramText(row.grams), "g", setting.value);
    servingGrams.value = field.text;
    servingOrigin.value = field;
  }

  function applyServings(foodId: string, servings: OwnServing[]) {
    if (food.value?.id === foodId) food.value = { ...food.value, servings };
    options.onServings?.(foodId, servings);
  }

  function remember(foodId: string, saved: OwnServing, current: OwnServing[]) {
    const next = [
      ...current.filter((row) => row.id !== saved.id && row.name.localeCompare(saved.name, undefined, { sensitivity: "accent" }) !== 0),
      saved,
    ].sort((a, b) => a.name.localeCompare(b.name));
    applyServings(foodId, next);
  }

  async function saveServing() {
    const shown = food.value;
    if (!shown || savingServing.value) return;
    const grams = servingGramsValue.value;
    const error = servingErrorIn(servingNameText.value, grams, setting.value);
    if (error) {
      formError.value = error;
      return;
    }
    const name = servingName(servingNameText.value);
    if (!name) return;
    const sameName = (shown.servings ?? []).find((row) => row.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0);
    const targetId = servingEditId.value ?? sameName?.id ?? null;
    savingServing.value = true;
    formError.value = "";
    try {
      const saved = targetId ? await updateServing(shown.id, targetId, { name, grams }) : await createServing(shown.id, { name, grams });
      remember(shown.id, saved, food.value?.id === shown.id ? food.value.servings ?? [] : shown.servings ?? []);
      // The new serving is a mark and a fast button on the tape; the amount becomes one of it, in grams.
      placeWeighed("1", saved.name);
      fresh.value = true;
      resetServingForm();
    } catch (error) {
      if (error instanceof ServerUnreachable) saveError.value = true;
      else formError.value = error instanceof ApiError ? error.message : "Couldn't save that serving.";
    } finally {
      savingServing.value = false;
    }
  }

  async function restoreServing(shown: FoodSearchRow, name: string, grams: number) {
    try {
      const saved = await createServing(shown.id, { name, grams });
      remember(shown.id, saved, food.value?.id === shown.id ? food.value.servings ?? [] : shown.servings ?? []);
    } catch (error) {
      formError.value = error instanceof ApiError ? error.message : "Couldn't restore that serving.";
    }
  }

  async function dropServing(row: OwnServing) {
    const shown = food.value;
    if (!shown || savingServing.value) return;
    savingServing.value = true;
    formError.value = "";
    try {
      await deleteServing(shown.id, row.id);
      const left = (shown.servings ?? []).filter((item) => item.id !== row.id);
      applyServings(shown.id, left);
      if (servingName(unit.value)?.localeCompare(row.name, undefined, { sensitivity: "accent" }) === 0) {
        const total = Math.round(amountNumber.value * row.grams);
        place(String(total > 0 ? total : 100), "g");
        fresh.value = true;
      }
      if (servingEditId.value === row.id) resetServingForm();
      toast(`Deleted serving ${row.name}`, {
        label: "Undo",
        run: () => { void restoreServing({ ...shown, servings: left }, row.name, row.grams); },
      });
    } catch (error) {
      if (error instanceof ServerUnreachable) saveError.value = true;
      else formError.value = error instanceof ApiError ? error.message : "Couldn't remove that serving.";
    } finally {
      savingServing.value = false;
    }
  }

  return {
    food,
    entry,
    amountText,
    unit,
    fresh,
    units,
    amountNumber,
    preview,
    adding,
    isCount,
    unitWord,
    gramsEach,
    metricLine,
    fieldUnit,
    lastAmount,
    earlierAmounts,
    sizeLine,
    servingWord,
    size,
    title,
    per100,
    values,
    per100Values,
    sources,
    show,
    showStored,
    setUnit,
    setAmount,
    key,
    moveTo,
    liveLine,
    input,
    canAddServing,
    ownServings,
    servingOpen,
    servingNameText,
    servingGrams,
    savingServing,
    servingProblem,
    resetServingForm,
    toggleServingForm,
    editServing,
    saveServing,
    dropServing,
  };
}

export type FoodAmount = ReturnType<typeof useFoodAmount>;
