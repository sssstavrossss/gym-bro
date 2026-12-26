// The set dock (README, *Logging a workout*): a live workout's set numbers picked at the bottom of the sheet, on
// strips or on the pad, with fast buttons and Log under the thumb. What it says and which buttons it has are worked
// out here; components/SetDock.vue draws them. Every size and rule is in SET_DOCK, so a change is a value, not code.

import { FIELD_CAPTIONS } from "./timeline";
import type { SetField } from "./workout";

/**
 * How the numbers are picked: three strips side by side, the pad (kg up, reps across, RIR beside it), or the number keys
 * under them. Which of them the dock offers, and the one it starts on, are in lib/pickers.ts.
 */
export const SET_PICKERS = {
  strips: { label: "Strips", icon: "strips" },
  pad: { label: "Pad", icon: "pad" },
  keys: { label: "Keys", icon: "keypad" },
} as const;
export type SetPicker = keyof typeof SET_PICKERS;

export const SET_DOCK = {
  /** The strips and the pad take the same room, so switching moves nothing: `height` of numbers, `row` a step. */
  pick: { height: 148, row: 32, axis: 20, hint: 20 },
  /** The pad: a rep is `rx` across, a kg step `ky` up (as tall as a strip's row). */
  pad: { rx: 40, ky: 32, repsMax: 50 },
  /** RIR goes no higher on the dock, past 5 it is a warm-up, unless the set has or had a higher one (`rirTop`). */
  rirMax: 5,
  /** A change is saved to the set once the number has stopped this long. */
  saveAfterMs: 220,
  /** The same for one typed on the keys: longer than between two digits, so the 6 of 62.5 never carries on to the next sets. */
  saveTypedAfterMs: 900,
  /** Where things land in the timeline's room, from its top: the dock's set, an exercise added. */
  centreAt: 0.5,
  exerciseAt: 0.3,
  /** A row already this well inside the room isn't scrolled to. */
  inView: { top: 0.08, bottom: 0.12 },
  /** Room under the last set, so even it can sit in the middle. */
  spacer: "38%",
  /** The fast buttons' long column (≈ heavier, last time) against the others' 1fr. */
  longColumn: "1.4fr",
} as const;

/** The numbers on the dock. Undefined: the lift has no such number. Null: nobody picked it, and nothing suggests it. */
export interface DockValues {
  kg?: number | null;
  reps?: number | null;
  rir?: number | null;
}
/** Last time's set of the same kind and place, as logged. */
export interface LastSet {
  kg?: number | null;
  reps?: number | null;
  rir?: number | null;
}

/** Last time's set for this one: the same kind (a warm-up, a working set, a drop set), the same place among them. */
export function lastTimeSet<T extends { type: string }>(sets: readonly { type: string }[], index: number, lastTime: readonly T[] | null | undefined): T | null {
  const type = sets[index]?.type;
  if (!type || !lastTime) return null;
  const nth = sets.slice(0, index).filter((set) => set.type === type).length;
  return lastTime.filter((set) => set.type === type)[nth] ?? null;
}

/** "62.5": a kg with no trailing zeros. */
export const kgText = (kg: number): string => String(+kg.toFixed(2));

/** Estimated one-rep max: kg × (30 + reps + RIR) / 30 (Epley, counting the reps left in reserve). Null without kg and reps. */
export function estMax(kg: number | null | undefined, reps: number | null | undefined, rir?: number | null): number | null {
  if (!kg || !reps) return null;
  return (kg * (30 + reps + Math.max(0, rir ?? 0))) / 30;
}

/** The reps at `kg` that keep the same est. max (and RIR): the "≈ heavier" button. At least 1. */
export function sameEffortReps(kg: number, reps: number, rir: number | null | undefined, heavier: number): number {
  const max = estMax(kg, reps, rir);
  if (max == null || heavier <= 0) return reps;
  return Math.max(1, Math.round((max * 30) / heavier - 30 - Math.max(0, rir ?? 0)));
}

/** The top of the dock's RIR: `rirMax`, or a higher number this set has or had, so a 7 from last time reads 7. */
export const rirTop = (...had: (number | null | undefined)[]): number => Math.max(SET_DOCK.rirMax, ...had.map((rir) => rir ?? 0));

/** What Log would leave out, on its button: "no kg", or "empty" with neither number. RIR is never asked for. */
export function missingText(fields: readonly SetField[], picked: (field: SetField) => number | null): string {
  const asked = fields.filter((field) => field !== "rir");
  const missing = asked.filter((field) => picked(field) == null);
  if (!missing.length) return "";
  return missing.length > 1 ? "empty" : `no ${FIELD_CAPTIONS[missing[0]].toLowerCase()}`;
}

/** The kg for `reps` on a curve of equal est. max: the pad's lines. */
export const kgAtMax = (max: number, reps: number, rir: number): number => (max * 30) / (30 + reps + Math.max(0, rir));

/** What the dock's head says as the numbers move: the est. max against last time's, or the reps against last time's. */
export function liveLine(values: DockValues, last: LastSet | null): string {
  const now = estMax(values.kg, values.reps, values.rir);
  if (now == null) {
    if (values.reps == null || last?.reps == null) return "";
    if (values.reps === last.reps) return "Same as last";
    return `${values.reps > last.reps ? "+" : "−"}${Math.abs(values.reps - last.reps)} on last`;
  }
  const before = last ? estMax(last.kg, last.reps, last.rir) : null;
  const text = `Est. max ${Math.round(now)} kg`;
  if (before == null) return text;
  const pct = ((now - before) / before) * 100;
  return Math.abs(pct) < 1 ? `${text} · same` : `${text} · ${pct > 0 ? "+" : "−"}${Math.abs(Math.round(pct))}%`;
}

/** A fast button: what it sets, and whether it can't go further (it stays where it is, dimmed, so nothing moves). */
export interface Fast {
  key: "kg+" | "kg-" | "reps+" | "reps-" | "rir+" | "rir-" | "same" | "last";
  label: string;
  kg?: number;
  reps?: number;
  rir?: number;
  off?: boolean;
}
const LONG = new Set<Fast["key"]>(["same", "last"]);

/**
 * The fast buttons, two rows: a step up on the top one (kg, a rep, RIR, then the same effort a kg step heavier), a step
 * down under it (then last time). Each column is one number. With no kg: reps and RIR, last time over an empty spot.
 * `values` is where the pickers stand and `picked` the set's own numbers: a step counts from a grey number too, but there
 * is no effort to keep until the kg and the reps are picked.
 */
export function fastGrid(values: DockValues, last: LastSet | null, kgStep: number, picked: DockValues = values): (Fast | null)[][] {
  const { kg, reps, rir } = values;
  const kgUp: Fast | null = kg != null ? { key: "kg+", label: `+${kgText(kgStep)} kg`, kg: kg + kgStep } : null;
  const kgDown: Fast | null = kg != null ? { key: "kg-", label: `−${kgText(kgStep)} kg`, kg: Math.max(0, +(kg - kgStep).toFixed(4)), off: kg - kgStep < 0 } : null;
  const repUp: Fast | null = reps != null ? { key: "reps+", label: "+1 rep", reps: reps + 1 } : null;
  const repDown: Fast | null = reps != null ? { key: "reps-", label: "−1 rep", reps: Math.max(1, reps - 1), off: reps <= 1 } : null;
  const rirUp: Fast | null = rir != null ? { key: "rir+", label: "+1 RIR", rir: rir + 1, off: rir >= SET_DOCK.rirMax } : null;
  const rirDown: Fast | null = rir != null ? { key: "rir-", label: "−1 RIR", rir: Math.max(0, rir - 1), off: rir <= 0 } : null;
  const known = !!last && (last.kg != null || last.reps != null);
  const lastButton: Fast = known
    ? {
      key: "last",
      label: last!.kg != null ? `Last ${kgText(last!.kg)} × ${last!.reps ?? "—"}` : `Last ${last!.reps}`,
      kg: last!.kg ?? undefined, reps: last!.reps ?? undefined, rir: last!.rir ?? undefined,
    }
    : { key: "last", label: "Last —", off: true };
  const keep = (row: (Fast | null)[]) => row.filter((each, at) => each || at === row.length - 1);
  if (kg != null) {
    const heavier = kg + kgStep;
    const effort = picked.kg != null && picked.reps != null ? sameEffortReps(picked.kg, picked.reps, picked.rir, heavier) : null;
    const same: Fast | null = reps == null
      ? null
      : effort != null ? { key: "same", label: `≈ ${kgText(heavier)} × ${effort}`, kg: heavier, reps: effort } : { key: "same", label: "≈ —", off: true };
    return [keep([kgUp, repUp, rirUp, same]), keep([kgDown, repDown, rirDown, lastButton])];
  }
  return [keep([repUp, rirUp, lastButton]), keep([repDown, rirDown, null])];
}

/** The grid's columns: each 1fr, the long one wider, so a button keeps its width whatever it says. */
export function fastColumns(grid: readonly (readonly (Fast | null)[])[]): string {
  const width = Math.max(0, ...grid.map((row) => row.length));
  return Array.from({ length: width }, (_, at) => (grid.some((row) => row[at] && LONG.has(row[at]!.key)) ? SET_DOCK.longColumn : "1fr")).join(" ");
}

/** A fast button's numbers, for the fields the set has. */
export function applyFast(fast: Fast, values: DockValues): DockValues {
  if (fast.off) return values;
  const next = { ...values };
  if (fast.kg != null && values.kg !== undefined) next.kg = fast.kg;
  if (fast.reps != null && values.reps !== undefined) next.reps = fast.reps;
  if (fast.rir != null && values.rir !== undefined) next.rir = fast.rir;
  return next;
}

/** The short line over each strip, one line each so the strips start level: "Total, 20 kg bar", "Aim 6–10", "0 is all-out". */
export function stripHint(field: "kg" | "reps" | "rir", meaning: string | undefined, aim: string | undefined): string {
  if (field === "kg") return meaning?.replace("Total, with the ", "Total, ") ?? "kg";
  if (field === "reps") return aim ?? "Reps";
  return "0 is all-out";
}
/** "Aim 6–10", from a set's target. */
export function aimText(min: number | null | undefined, max: number | null | undefined): string | undefined {
  if (min == null || max == null) return undefined;
  return min === max ? `Aim ${min}` : `Aim ${min}–${max}`;
}

/**
 * How far to scroll `body` so a row sits `at` of the way down the room it has (between `top` and `bottom`, the sticky
 * line and the tools taken off). 0 when it's well in view already, unless `always`.
 */
export function revealBy(row: { top: number; height: number }, room: { top: number; bottom: number }, at: number, always = false): number {
  const height = room.bottom - room.top;
  if (height <= 0) return 0;
  const inside = row.top >= room.top + height * SET_DOCK.inView.top && row.top + row.height <= room.bottom - height * SET_DOCK.inView.bottom;
  if (inside && !always) return 0;
  return Math.round(row.top + row.height / 2 - (room.top + height * at));
}
