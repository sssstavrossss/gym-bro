// The meal card a chat shows (README → Connected AIs → Cards): a meal put together by talking, as prepare_meal answers
// it, with amounts the person can change on it. aiSaving.ts has what the card says and offers once it's logged, taken
// back or outdated.
import { listed } from "./aiPlanCard";
import { worthOf, type Savable, type SavingNow, type SavingWords } from "./aiSaving";
import { addDays, dayMonth, weekdayShort } from "./dates";
import { amountDial, DIAL_PRESETS, helpingStep } from "./dial";
import { normalizeUnit, round2 } from "./foodAmount";
import { foodUnitOf, fromShown, shownWeightWord, toShown, type FoodUnit } from "./foodUnits";
import { int } from "./format";

interface Sum { kcal: number; proteinG: number }

interface ShownFood extends Sum {
  name: string;
  icon: string;
  amount: number;
  /** "g", "ml", or the food's own word, like "slice". */
  unit: string;
  grams?: number;
  /** The person didn't say how much. */
  guessed?: boolean;
  /** Where the numbers are from when it isn't Gym Bro. */
  from?: "estimate" | "menu";
  /** The person took it out on the card. Its amount is the one it had. */
  leftOut?: boolean;
}

interface ShownMeal {
  id: string;
  name: string;
  date: string;
  time: string;
  foods: ShownFood[];
  total: Sum;
  /** That day with this meal in it, whether it's logged yet or not. */
  dayWithIt: Sum;
  dayTarget?: Sum;
  takesThePlace?: boolean;
}

/** The part of prepare_meal's answer (server `AiMealAnswer`) the card uses. The tools it calls answer the same. */
export interface MealAnswer {
  today: string;
  showFoodIn?: string;
  state: "draft" | "logged" | "replaced" | "changed" | "older" | "stale" | "blocked";
  says?: string;
  canUndo: boolean;
  /** Missing for one Gym Bro doesn't keep any more. */
  meal?: ShownMeal;
  worthKnowing?: string[];
  leftOut?: string[];
  openAt?: string;
}

export type PreparedMeal = MealAnswer & { meal: ShownMeal };

export interface MealNow extends SavingNow {
  today: string;
  meal?: ShownMeal;
  /** Only the person can put it right, in Gym Bro. */
  blocked: boolean;
}

const STATES: Record<MealAnswer["state"], SavingNow["state"]> = {
  draft: "draft", logged: "saved", changed: "saved", replaced: "replaced", older: "older", stale: "changed", blocked: "changed",
};

export function mealNow({ state, says, canUndo, today, meal }: MealAnswer): MealNow {
  return {
    state: STATES[state],
    says: says ? [says] : [],
    canUndo,
    told: meal && (state === "logged" ? contents(meal.foods.map((food) => ({ food, at: has(food) }))) : meal.takesThePlace ? "What they logged before it is back in the log." : undefined),
    today,
    meal,
    blocked: state === "blocked",
  };
}

/** What the person made of an amount on the card, by the food's place in the meal. 0 leaves it out. */
export type Taps = Readonly<Record<number, number>>;

interface MealRow {
  name: string;
  icon: string;
  at: number;
  amount: string;
  energy: string;
  /** Why it may be off: "guessed", or whose numbers they are. */
  by: string;
  /** Its longest words, whose room it keeps. */
  widest: { amount: string; energy: string };
  /** What − and + make of the amount; null when they can't. */
  less: number | null;
  more: number | null;
}

export interface MealCardView extends Savable {
  prepared: PreparedMeal;
  foods: MealRow[];
  day: { name: string; widest: string };
  sums: { name: string; meal: string; day: string; of?: string }[];
  /** What the AI is told once an amount was changed here. */
  changed: string;
}

/** The meal as Gym Bro has it now, with what the person changed on the card since. */
export function mealCardView(prepared: PreparedMeal, now: MealNow | null, taps: Taps): MealCardView {
  const meal = now?.meal ?? prepared.meal;
  const today = now?.today ?? prepared.today;
  const setting = foodUnitOf(prepared.showFoodIn);
  const plate = meal.foods.map((food, place) => ({ food, at: taps[place] ?? has(food), guessed: !!food.guessed && !(place in taps) }));
  const kept = plate.filter(({ at }) => at > 0);
  const total = (of: keyof Sum) => kept.reduce((sum, { food, at }) => sum + (food[of] * at) / food.amount, 0);
  const sum = (name: string, of: keyof Sum, unit: string) => {
    const target = meal.dayTarget?.[of];
    const day = int(meal.dayWithIt[of] - meal.total[of] + total(of));
    return { name, meal: `${int(total(of))}${unit}`, ...(target ? { day, of: `of ${int(target)}${unit}` } : { day: `${day}${unit}` }) };
  };
  const inLog = now?.state === "saved" || now?.state === "replaced";
  const [day, dayWithIt] = meal.date === today ? ["Today", "Today with it"] : ["That day", "Day with it"];
  return {
    prepared,
    key: { meal: prepared.meal.id },
    name: meal.name,
    sub: `${dayWords(meal.date, today) ?? `${weekdayShort(meal.date)} ${dayMonth(meal.date)}`}, ${meal.time}`,
    foods: plate.map(({ food, at, guessed }, place) => mealRow(food, at, guessed, prepared.meal.foods[place], setting)),
    day: { name: inLog ? day : dayWithIt, widest: dayWithIt },
    sums: [sum("Calories", "kcal", ""), sum("Protein", "proteinG", " g")],
    saveWith: { amounts: plate.map(({ at }) => at) },
    save: !kept.length ? "Nothing to log" : meal.takesThePlace ? "Log this instead" : kept.length === 1 ? "Log it" : `Log ${kept.length} foods`,
    empty: !kept.length,
    worth: worthOf(prepared),
    onceSaved: prepared.says ? [prepared.says] : [],
    hint: kept.some(({ guessed }) => guessed) ? "Guessed amounts: tap − or +, or say it." : "Something off? Tap − or +, or say it.",
    again: now?.blocked ? undefined
      : `Put that meal together again${meal.takesThePlace ? ", in place of what I logged" : ""}: ${meal.name}, ${dayWords(meal.date, today)?.toLowerCase() ?? `on ${dayMonth(meal.date)}`} at ${meal.time}, with ${listed(kept.map(({ food, at }) => `${food.name} (${amountWords(food, at, setting)})`))}.`,
    changed: `The person changed amounts on the card. ${contents(plate)} It isn't logged yet. If you prepare this meal again, give it these amounts.`,
    openAt: prepared.openAt,
  };
}

const has = (food: ShownFood) => (food.leftOut ? 0 : food.amount);

function mealRow(food: ShownFood, at: number, guessed: boolean, first: ShownFood, setting: FoodUnit): MealRow {
  const by = food.from ?? (food.guessed ? "guessed" : "");
  const energy = (kcal: number) => `${int(kcal)} kcal`;
  const step = stepOf(first, setting);
  const most = counted(food) ? 50 : 10_000;
  const to = (way: 1 | -1) => Math.min(most, Math.max(0, round2(fromShown(round2(toShown(at, food.unit, setting) + way * step), food.unit, setting))));
  return {
    name: food.name,
    icon: food.icon,
    at,
    amount: amountWords(food, at, setting),
    energy: at ? energy((food.kcal * at) / food.amount) : "Left out",
    by: at && (food.from || guessed) ? by : "",
    widest: { amount: amountWords(food, counted(food) ? 11.5 : 1000, setting), energy: `${energy(8888)}${by ? ` · ${by}` : ""}` },
    less: at ? to(-1) : null,
    more: at < most ? to(1) : null,
  };
}

const counted = ({ unit }: ShownFood) => !["g", "ml"].includes(normalizeUnit(unit) ?? "");

/** The step the app's own amounts go by, so a helping is a tap or two. It stays while the amount changes. */
function stepOf(food: ShownFood, setting: FoodUnit): number {
  const preset = DIAL_PRESETS[amountDial(shownWeightWord(food.unit, setting), counted(food))];
  return helpingStep(preset.steps, toShown(food.amount, food.unit, setting)) ?? preset.step;
}

/** "120 g", "4 oz", "1½ slices", or "None". A measure whose name is too long for the card is given as its weight. */
function amountWords(food: ShownFood, at: number, setting: FoodUnit): string {
  if (!at) return "None";
  const weight = (amount: number, unit: string) => `${round2(toShown(amount, unit, setting))} ${shownWeightWord(unit, setting)}`;
  if (!counted(food)) return weight(at, food.unit);
  const short = [food.unit, food.unit.split(/[,(]/)[0].trim()].find((name) => name && name.length <= 16);
  if (!short && food.grams) return weight(Math.round((food.grams * at) / food.amount), "g");
  return `${countWords(at)} ${unitWords(short ?? food.unit, at)}`;
}

const PARTS: Record<number, string> = { 0.25: "¼", 0.5: "½", 0.75: "¾" };

function countWords(count: number): string {
  const whole = Math.trunc(count);
  const part = PARTS[round2(count - whole)];
  return part ? `${whole || ""}${part}` : String(round2(count));
}

const SHORT: Record<string, string> = { tablespoon: "tbsp", teaspoon: "tsp", decilitre: "dl" };
const MANY: Record<string, string> = {
  slice: "slices", piece: "pieces", portion: "portions", serving: "servings", cup: "cups", glass: "glasses", package: "packages", can: "cans", bottle: "bottles",
};

/** "large portion" as "large portions". A word it doesn't know stays as the food table has it, in whatever language. */
const unitWords = (name: string, count: number) =>
  name.replace(/^((?:[^,(]* )?)([^\s,(]+)/, (_, before: string, word: string) => before + (SHORT[word] ?? (count > 1 ? MANY[word] : undefined) ?? word));

/** What's in it for the AI, in the words prepare_meal takes. */
function contents(plate: { food: ShownFood; at: number }[]): string {
  const kept = plate.filter(({ at }) => at > 0).map(({ food, at }) => `${food.name} ${at} ${food.unit}`);
  const out = plate.filter(({ at }) => !at).map(({ food }) => food.name);
  return [kept.length ? `In it: ${kept.join(", ")}.` : "", out.length ? `Left out: ${out.join(", ")}.` : ""].filter(Boolean).join(" ");
}

const dayWords = (date: string, today: string) =>
  ({ [today]: "Today", [addDays(today, -1)]: "Yesterday", [addDays(today, 1)]: "Tomorrow" })[date];

export const MEAL: SavingWords = {
  tools: { save: "log_meal", undo: "undo_meal", check: "check_meal" },
  to: "log",
  tags: { draft: "Not logged", saved: "Logged", replaced: "Replaced", older: "Older", changed: "Out of date" },
  save: "Log",
  saving: "Logging…",
  ask: ["Ask again"],
  byHand: "Log it in Gym Bro, with the + button.",
  trouble: {
    save: {
      refused: "That didn't get through, and nothing was logged. Try again in a moment. If it keeps happening, see that Prepare meals is on in Gym Bro: Settings, Connected AIs.",
      silent: "Gym Bro didn't answer, so it may not be logged. Try again in a moment. It never logs twice.",
    },
    undo: {
      refused: "That didn't work, and it's still in your log. Try again in a moment.",
      silent: "Gym Bro didn't answer, so it may still be in your log. Try again in a moment.",
    },
  },
  asked: { sent: "Asked. Go on in the chat.", refused: "The chat didn't take that. Ask there for the meal again." },
  told: { saved: "The meal is logged.", not: "The meal isn't logged." },
};
