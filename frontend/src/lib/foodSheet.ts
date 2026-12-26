import {
  defaultAmount,
  macroFigure,
  macrosForFood,
  normalizeUnit,
  servingName,
  unitsForFood,
  type CatalogFood,
} from "./foodAmount";
import type { RecentFood, RecentLog } from "../api";
import type { HeldEntry, LogEntry } from "../state/log";
import { byTime } from "./dayLog";
import { int } from "./format";
import { typicalGrams } from "./foodTape";
import { foodAmountLabel, type FoodUnit } from "./foodUnits";
import { preparedSearch } from "./foodSearch";

export interface RecentAddInput {
  foodId: string;
  name: string;
  amount: number;
  unit: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  date: string;
  today: string;
  timeZone: string;
  pickedTime: string | null;
  idempotencyKey: string;
  icon?: string;
}

export interface RecentAddBody {
  idempotencyKey: string;
  localDate: string;
  timeZone: string;
  time: string | null;
  name: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  foodId: string;
  amount: number;
  unit: string;
  icon?: string;
}

export type RecentAddResult =
  | { ok: true; body: RecentAddBody }
  | { ok: false; needTime: true };

/**
 * Today may leave the time empty so the server stamps now.
 * Any day but today (earlier or planned) must already have a picked time. It is never filled with now.
 */
export function logTimeForAdd(date: string, today: string, picked: string | null): { ok: true; time: string | null } | { ok: false; needTime: true } {
  if (date === today) return { ok: true, time: picked };
  if (picked) return { ok: true, time: picked };
  return { ok: false, needTime: true };
}

/** Past days keep Add disabled until a time is picked. Today can still mean now. Editing already has a time. */
export function addNeedsTime(date: string, today: string, picked: string | null, editing: boolean): boolean {
  if (editing || date === today) return false;
  return !picked;
}

/** A second tap inside the window is the same add. The idempotency key stays until that add finishes. */
export function sameAddTap(lastAt: number, now: number, windowMs = 600): boolean {
  return lastAt > 0 && now - lastAt < windowMs;
}

export function recentAddBody(input: RecentAddInput): RecentAddResult {
  const time = logTimeForAdd(input.date, input.today, input.pickedTime);
  if (!time.ok) return time;
  return {
    ok: true,
    body: {
      idempotencyKey: input.idempotencyKey,
      localDate: input.date,
      timeZone: input.timeZone,
      time: time.time,
      name: input.name,
      kcal: input.kcal,
      protein: input.protein,
      fat: input.fat,
      carbs: input.carbs,
      foodId: input.foodId,
      amount: input.amount,
      unit: input.unit,
      icon: input.icon,
    },
  };
}

/** Last logged unit when the food still offers it, including a serving this person added. Otherwise the amount it starts at. */
export function amountForRecent(food: CatalogFood, amount: number, unit: string): { amount: string; unit: string } {
  return lastAmountFor(food, amount, unit) ?? startAmount(food);
}

/** Where a food with no last amount starts: its own helping (`defaultAmount`), or a usual one for its kind where that is a plain 100 g (#265, `FOOD_TAPE.typical`). */
export function startAmount(food: CatalogFood): { amount: string; unit: string } {
  const start = defaultAmount(food);
  const usual = start.unit === "g" || start.unit === "ml" ? typicalGrams(food.name, food.nameEn) : null;
  return usual == null ? start : { amount: String(usual), unit: start.unit };
}

/** The amount last logged, when the food still offers that unit (a serving this person added counts). */
export function lastAmountFor(food: CatalogFood, amount: number, unit: string): { amount: string; unit: string } | null {
  const kind = normalizeUnit(unit);
  const name = kind ? null : servingName(unit);
  const match = kind
    ? unitsForFood(food).find((choice) => choice.unit === kind)
    : name
      ? unitsForFood(food).find((choice) => choice.named && choice.unit.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)
      : undefined;
  return match && amount > 0 ? { amount: String(amount), unit: match.unit } : null;
}

interface Amount {
  amount: number;
  unit: string;
}
const includes = (amounts: readonly Amount[], { amount, unit }: Amount) => amounts.some((each) => each.amount === amount && each.unit === unit);

/** The amount a food was last logged at, and the ones before it, newest first. */
export interface LoggedAmounts extends Amount {
  earlier: Amount[];
}

/** The most foods the server's recents hold (`FoodCatalog.RecentLimit`). With fewer, every food logged is in them. */
export const RECENT_FOODS = 8;

/** The most logs each of them comes with (`FoodCatalog.LogsLimit`). With fewer, every log of the food is among them. */
export const RECENT_LOGS = 6;

const loggedAt = (row: Pick<LogEntry, "localDate" | "time">) => `${row.localDate}T${row.time}`;

/**
 * From the server's recents (newest first; null until they first come in) and the log rows on this phone
 * (`heldEntries`). A log is on the phone before the recents have it, and made offline it stays only there until it's
 * sent (#527). One the phone knows is `deleted` doesn't count, nor does its amount unless one of the logs left has it (#537).
 */
export function lastLogged(
  foodId: string,
  recents: readonly RecentFood[] | null,
  held: readonly HeldEntry[],
  deleted: (entry: RecentLog) => boolean = () => false,
): LoggedAmounts | null {
  const recent = recents?.find((food) => food.id === foodId);
  const rows = held.filter((row) => row.foodId === foodId && row.queued !== "failed");
  // One later than a row that may be the last may be it too.
  const own = rows.filter((row) => rows.some((each) => loggedAt(each) <= loggedAt(row) && mayBeLast(each, recent, recents)));
  const logs = recent?.logs ?? [];
  // The phone's own row of a log has the edits made since.
  const listed = logs.filter((entry) => !rows.some((row) => row.id === entry.id) && !deleted(entry));
  const stale = logs.filter((entry) => !listed.includes(entry));
  const newest = byTime([...own, ...listed])
    .sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0))
    .reverse();
  const older = recent ? [recent, ...(recent.earlier ?? [])].filter((each) => !includes(stale, each)) : [];
  const amounts: Amount[] = [];
  for (const { amount, unit } of [...newest, ...older]) {
    if (!includes(amounts, { amount, unit })) amounts.push({ amount, unit });
  }
  const [last, ...earlier] = amounts;
  return last ? { ...last, earlier } : null;
}

/** Whether no later log of its food is missing here. An old row's may be, as when a day long past is open (#535). */
function mayBeLast(row: HeldEntry, recent: RecentFood | undefined, recents: readonly RecentFood[] | null): boolean {
  if (recent) {
    const { logs } = recent;
    if (!logs) return loggedAt(row) >= recent.loggedAt.slice(0, 16);
    return logs.length < RECENT_LOGS || loggedAt(row) >= loggedAt(logs[logs.length - 1]);
  }
  if (row.sure) return true;
  if (!recents) return false;
  // Left out of full recents, the food was logged before the oldest of them.
  return recents.length < RECENT_FOODS || loggedAt(row) >= recents[recents.length - 1].loggedAt.slice(0, 16);
}

/** "180 g · 297 kcal · P56 F6 C0" (or "6.3 oz · …") for the amount a one-tap add will log. */
export function recentSubtitle(food: CatalogFood, amount: number, unit: string, setting: FoodUnit = "g"): string {
  const picked = amountForRecent(food, amount, unit);
  const macros = macrosForFood(food, Number(picked.amount), picked.unit);
  const weight = macros.grams == null ? "" : setting === "oz" ? foodAmountLabel(macros.grams, "g", setting) : `${int(macros.grams)} g`;
  const grams = weight && picked.unit !== "g" && picked.unit !== "ml" ? ` (${weight})` : "";
  return `${foodAmountLabel(Number(picked.amount), picked.unit, setting)}${grams} · ${int(macros.kcal)} kcal · P${macroFigure(macros.protein)} F${macroFigure(macros.fat)} C${macroFigure(macros.carbs)}`;
}

export const recentEmptyTitle = "Nothing here yet";
export const recentEmptyDetail = "Search for a food below. Foods you log show up here with your last amount, so next time it's one tap.";
export const recentHintTouch = "+ adds your last amount";
export const recentHintKeys = "↑↓ choose · Enter amount · Shift+Enter last amount";

export type OffStatus = "idle" | "loading" | "ok" | "rate_limited" | "unavailable";

export interface OffDemand<T> {
  query: string;
  status: OffStatus;
  missingKcal: number;
  results: T[];
}

export function idleOff<T>(query = ""): OffDemand<T> {
  return { query, status: "idle", missingKcal: 0, results: [] };
}

/** Typing searches the local catalogue only. A changed query drops a previous outside result. */
export function typeForLocalSearch<T>(current: OffDemand<T>, query: string): OffDemand<T> {
  if (current.query.trim() === query.trim()) return { ...current, query };
  return { query, status: "idle", missingKcal: 0, results: [] };
}

export function canAskOpenFoodFacts(query: string): boolean {
  return preparedSearch(query).kind === "query";
}

/** Null when the text is too short to send. Otherwise a loading state. Does not run on its own. */
export function beginOffRequest<T>(current: OffDemand<T>): OffDemand<T> | null {
  if (!canAskOpenFoodFacts(current.query)) return null;
  return { ...current, status: "loading", missingKcal: 0, results: [] };
}

export function finishOffRequest<T extends { id: string }>(
  current: OffDemand<T>,
  response: { query: string; status: "ok" | "rate_limited" | "unavailable"; missingKcal: number; results: T[] },
): OffDemand<T> {
  if (current.query.trim() !== response.query.trim()) return current;
  if (response.status !== "ok") {
    return { ...current, status: response.status, missingKcal: 0, results: [] };
  }
  return { ...current, status: "ok", missingKcal: response.missingKcal, results: response.results };
}

export function packagedBesideLocal<T extends { id: string }>(local: { id: string }[], remote: T[]): T[] {
  const seen = new Set(local.map((row) => row.id));
  const kept: T[] = [];
  for (const row of remote) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    kept.push(row);
  }
  return kept;
}

export const missingKcalLead = "Not shown: missing calories →";
export const missingKcalAction = "create my food";
export const missingKcalNotice = `${missingKcalLead} ${missingKcalAction}`;

export const myFoodsEmptyTitle = "No foods of your own yet";
export const myFoodsEmptyDetail = "Create one for a home recipe or anything the database doesn't have. Only you see them.";

export function isMyFood(food: { source: string; owned?: boolean }): boolean {
  return food.owned === true || food.source === "custom";
}

export function withBrand(brand: string | null | undefined, detail: string): string {
  const text = brand?.trim();
  return text ? `${text} · ${detail}` : detail;
}

/** A skipped Open Food Facts product opens the editor with its name only. No calories are invented. */
export function missingKcalEditorSeed(query: string): { name: string } | null {
  const name = query.trim();
  return name ? { name } : null;
}

export function offFailureCopy(_status: "rate_limited" | "unavailable"): { title: string; detail: string; retry: string; quickAdd: string } {
  return {
    title: "Can't reach the food database",
    detail: "Showing foods you've used before. Packaged foods need the online database.",
    retry: "Try again",
    quickAdd: "Quick add instead",
  };
}

/** Keep a name the person already typed. Otherwise carry the search text into Quick Add. */
export function quickAddName(currentName: string, query: string): string {
  if (currentName.trim()) return currentName;
  return query.trim();
}
