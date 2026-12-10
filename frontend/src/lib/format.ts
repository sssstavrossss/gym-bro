const residue = 1e-8;

/** Pull a binary residue (800.4999999999999) onto the nearest 1e-8. */
function snap(value: number): number {
  return Math.round(value / residue) * residue;
}

/**
 * Half away from zero, to `digits` places. Matches decimal.Round AwayFromZero.
 * The snap keeps a float that lands just under a midpoint (80.05) on that midpoint.
 */
export function roundHalfAwayFromZero(value: number, digits = 1): number {
  if (!Number.isFinite(value)) return value;
  const negative = value < 0;
  const factor = 10 ** digits;
  const scaled = snap(Math.abs(value) * factor);
  const whole = Math.floor(scaled);
  const fraction = snap(scaled - whole);
  const away = fraction >= 0.5 ? whole + 1 : whole;
  const rounded = away / factor;
  return negative ? -rounded : rounded;
}

/** Fixed-point text for a value already rounded with roundHalfAwayFromZero. */
export function formatDecimal(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "";
  const factor = 10 ** digits;
  const magnitude = roundHalfAwayFromZero(Math.abs(value), digits);
  const scaled = Math.round(snap(magnitude * factor));
  const whole = Math.trunc(scaled / factor);
  const body = digits <= 0
    ? String(whole)
    : `${whole}.${String(scaled % factor).padStart(digits, "0")}`;
  return value < 0 && scaled !== 0 ? `-${body}` : body;
}

export const int = (n: number) => Math.round(n).toLocaleString("en-US");

/** A count of sets, to the nearest half (a drop set counts half, lib/dropSets.ts): "3", "3.5". */
export const setNumber = (n: number) => formatDecimal(Math.round(n * 2) / 2, 1).replace(/\.0$/, "");

/** "1 set", "3.5 sets". */
export function setsLabel(n: number): string {
  const text = setNumber(n);
  return `${text} ${text === "1" ? "set" : "sets"}`;
}

/** Kilograms and trend, one decimal unless digits says otherwise. */
export const kg = (n: number, digits = 1) => formatDecimal(n, digits);

export function signed(n: number, digits = 1): string {
  const text = formatDecimal(n, digits);
  if (!text.startsWith("-")) return roundHalfAwayFromZero(n, digits) === 0 ? text : `+${text}`;
  return `−${text.slice(1)}`;
}
