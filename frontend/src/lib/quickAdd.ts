// What Quick add says over the number keys (README, *Quick Add*): the calories next to what the macros come to, so a
// slip shows before it is added.

import { int } from "./format";
import { kcalFromMacros } from "./macros";

/** The four numbers. Null: left empty. */
export interface QuickNumbers { kcal: number | null; p: number | null; f: number | null; c: number | null }

/** This close, the typed calories and the macros say the same: a label rounds each of them. */
export const QUICK_MATCH_KCAL = 15;

const macroKcal = ({ p, f, c }: QuickNumbers) => Math.round(kcalFromMacros(p ?? 0, f ?? 0, c ?? 0));

export function quickLine(quick: QuickNumbers): string {
  const made = macroKcal(quick);
  if (!quick.kcal) return made ? `P · F · C make ${int(made)} kcal` : "Leave kcal at 0 and P · F · C work it out";
  if (quick.p == null && quick.f == null && quick.c == null) return `${int(quick.kcal)} kcal, macros optional`;
  const left = Math.round(quick.kcal) - made;
  const against = Math.abs(left) < QUICK_MATCH_KCAL ? ", matches" : left > 0 ? ` · ${int(left)} left` : ` · ${int(-left)} over`;
  return `P · F · C make ${int(made)} kcal${against}`;
}

/** The grams that use up what is left of the calories, for the one macro still empty. Null: there is no such macro, or nothing is left. */
export function quickFill(quick: QuickNumbers, macro: keyof QuickNumbers): number | null {
  const empty = (["p", "f", "c"] as const).filter((key) => quick[key] == null);
  if (!quick.kcal || empty.length !== 1 || empty[0] !== macro) return null;
  const grams = Math.round((quick.kcal - macroKcal(quick)) / (macro === "f" ? kcalFromMacros(0, 1, 0) : kcalFromMacros(1, 0, 0)));
  return grams > 0 ? grams : null;
}
