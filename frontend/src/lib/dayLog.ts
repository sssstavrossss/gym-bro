import { addDays, dayMonth, dayNum, parse, weekStart, weekday } from "./dates";
import { int } from "./format";
import { macroStatus, type MacroKind } from "./macros";
import { isLocalId } from "./outbox";

export interface DayNumbers {
  kcal: number;
  p: number;
  f: number;
  c: number;
}

export interface DayTargetNumbers {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  effectiveDate: string;
  reason?: string;
}

export interface SummaryCell {
  key: MacroKind;
  value: string;
  caption: string;
  over: boolean;
}

export interface WeekDay {
  date: string;
  letter: string;
  number: number;
  disabled: boolean;
  logged: boolean;
  label: string;
}

const REASON: Record<string, string> = {
  profile_change: "Profile change",
  macro_balance_change: "Macro balance change",
  weekly_recalculation: "Weekly update",
  fresh_start: "Fresh start",
  recalculation_adaptive: "Recalculated from your logs",
  recalculation_formula: "Recalculated from the formula",
};

export const fastingLabel = "Fasting day";
export const fastingHint = "Counts as 0 kcal. Logging food does not clear this.";

/** Food can be planned this many days ahead. The server allows the same. */
export const planDaysAhead = 365;

/** The last day food can be planned on. */
export function lastPlanDate(today: string): string {
  return addDays(today, planDaysAhead);
}

/** A date the screens may show: from setup to a year ahead. Anything else opens today. */
export function clampLogDate(date: string, today: string, setupDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return today;
  if (date > lastPlanDate(today)) return lastPlanDate(today);
  if (setupDate && date < setupDate) return setupDate;
  return date;
}

/** Null when the step would leave the allowed window (before setup or past a year ahead). */
export function shiftLogDate(date: string, by: number, today: string, setupDate: string): string | null {
  const next = clampLogDate(addDays(date, by), today, setupDate);
  return next === date ? null : next;
}

/**
 * The day to keep selected when the strip pages to `start` (that week's Monday).
 * Same weekday as `from` when that day can be chosen; later weeks can be planned too.
 * A week entirely before setup or past the plan window has nothing to select.
 */
export function weekPageSelection(from: string, start: string, today: string, setupDate: string): string | null {
  const index = (parse(from).getDay() + 6) % 7;
  let candidate = addDays(start, index);
  const end = addDays(start, 6);
  const last = lastPlanDate(today);
  if (candidate > last) candidate = last;
  if (setupDate && candidate < setupDate) {
    if (setupDate <= end) candidate = setupDate;
    else return null;
  }
  if (candidate < start || candidate > end) return null;
  return candidate;
}

export function weekDays(
  anchor: string,
  selected: string,
  today: string,
  setupDate: string,
  loggedDates: readonly string[],
): WeekDay[] {
  const start = weekStart(anchor);
  const logged = new Set(loggedDates);
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    const future = date > today;
    const beforeSetup = Boolean(setupDate) && date < setupDate;
    const disabled = beforeSetup || date > lastPlanDate(today);
    const loggedDay = !disabled && logged.has(date);
    const letter = weekday(date)[0];
    const number = dayNum(date);
    // A later day opens like any other, to plan food on it.
    let status = future ? "nothing planned" : "nothing logged";
    if (disabled) status = beforeSetup ? "before you set up" : "too far ahead";
    else if (loggedDay) status = future ? "planned" : "logged";
    if (date === today) status = `${status}, today`;
    if (date === selected) status = `${status}, selected`;
    // The letter and the number are separate elements, and axe joins their text
    // with no space ("M" + "9" is "M9"). That string has to lead the name.
    return {
      date,
      letter,
      number,
      disabled,
      logged: loggedDay,
      label: `${letter}${number}, ${weekday(date)} ${number}, ${status}`,
    };
  });
}

export function summaryCells(totals: DayNumbers, target: DayTargetNumbers | null): SummaryCell[] {
  const rows: { key: MacroKind; current: number; goal: number | null; unit: string }[] = [
    { key: "kcal", current: totals.kcal, goal: target?.kcal ?? null, unit: "kcal" },
    { key: "p", current: totals.p, goal: target?.protein ?? null, unit: "P" },
    { key: "f", current: totals.f, goal: target?.fat ?? null, unit: "F" },
    { key: "c", current: totals.c, goal: target?.carbs ?? null, unit: "C" },
  ];
  return rows.map((row) => ({
    key: row.key,
    value: int(row.current),
    caption: row.goal == null ? row.unit : `/ ${int(row.goal)} ${row.unit}`,
    over: row.goal != null && macroStatus(row.key, row.current, row.goal) === "over",
  }));
}

/** Days before the first target are shown, not judged. */
export function targetLine(target: DayTargetNumbers | null, firstTargetDate: string | null): string {
  if (!target) {
    return firstTargetDate
      ? `No target on this day · targets start ${dayMonth(firstTargetDate)}`
      : "No target on this day";
  }
  const reason = REASON[target.reason ?? ""] ?? "";
  const since = `Target ${int(target.kcal)} kcal · since ${dayMonth(target.effectiveDate)}`;
  return reason ? `${since} · ${reason}` : since;
}

export function dayTotalText(kcal: number, count: number): string {
  const items = count === 1 ? "item" : "items";
  return `${int(kcal)} kcal · ${count} ${items}`;
}

/**
 * A day's rows in the order they were logged. A time has no seconds, so in one minute the server's ids decide: they rise
 * with each log, compared as they are, since a language can put "aa" after "z" (#528). Rows not sent yet come after them,
 * in the order given.
 */
export function byTime<T extends { time: string; id: string }>(rows: readonly T[]): T[] {
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...rows].sort((a, b) => compare(a.time, b.time) || (isLocalId(a.id) && isLocalId(b.id) ? 0 : compare(a.id, b.id)));
}

/** The fasting mark is its own switch. It is never cleared because food was logged. */
export function nextFasting(turnOn: boolean): boolean {
  return turnOn;
}
