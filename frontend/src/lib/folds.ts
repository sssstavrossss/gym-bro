// Folded gaps on the Home stats cards (README → Gaps fold on Home's charts): a stretch with nothing in it, 14 days or
// more, draws as a narrow band in the chart and in the strip under it, with its length inside and its dates over it.
// Every size and threshold is in FOLD; the functions under it only read it, so a tweak is one number there.
import type { ComputedRef, InjectionKey } from "vue";
import { diffDays } from "./dates";

export const FOLD = {
  /** A stretch with nothing in it folds at this many empty days. */
  minGapDays: 14,
  /** The plot's width on a phone (the card less the y labels), for sizing a band in days before the chart is drawn. */
  plotW: 290,
  /** A band's width on the plot, by how long the gap was: [under this many days, px]. Three widths at most. */
  bandPx: [[28, 20], [90, 28], [Infinity, 36]] as readonly (readonly [number, number])[],
  /** The gap's length inside its band: one unit, the nearest one. */
  length: {
    /** Under this many days it's weeks (2w–7w). */
    weeksUnder: 49,
    /** Then months (2mo–11mo), at this many days a month, until a year. */
    monthDays: 30.44,
    monthsUnder: 12,
    /** Then years, to the nearest step (½: 1y, 1½y, 2y). */
    yearDays: 365.25,
    yearStep: 0.5,
  },
  /** The dates either side of a band, in a row over the plot. */
  tags: {
    rowPx: 20,
    /** Clear of the band's dashed edge (which is 1px, inside the band), and of the row's top. */
    clearPx: 2,
    edgePx: 1,
    /** Between two tags, at least. */
    apartPx: 4,
    /** Text to box edge, both sides together. */
    padPx: 10,
    /** The row runs over the y labels too, so a gap near today keeps its right tag. */
    overYLabelsPx: 34,
  },
  /** A gap's length inside its band on the plot, read bottom to top. */
  label: { bottomPx: 6 },
  /** A bar a week on the plot. */
  bars: {
    /** Of the week's width. */
    ofWeek: 0.55,
    minPx: 2,
    maxPx: 14,
    /** Kept clear of a band's edge. */
    clearPx: 3,
    /** Between two bars, at least: a bar held in at the plot's edge goes no nearer its neighbour, it's cut instead. */
    apartPx: 4,
  },
  /** The strip under the chart. */
  strip: {
    /** A band is at least this wide, so its length fits on it. */
    bandMinPx: 11,
    /** A week's bar takes this much of the week. */
    barOfWeek: 5 / 7,
    clearPx: 2,
    apartPx: 1,
    minPx: 1,
    /** The box's grip hides when a band is this near it, so it never sits on a gap's length. */
    gripClearPx: 5,
  },
  /** The dates row under the plot. */
  axis: {
    /** Labels at least this far apart. */
    apartPx: 8,
    /** Month starts at least this far apart. */
    monthApartPx: 40,
    /** The year sits this far right of its line. */
    yearInsetPx: 3,
    /** With fewer labels than this, the window's first and last days are added. */
    fewLabels: 3,
  },
  /** All fits the plot; past this many days it's drawn at the 6-month scale (months on the axis), else the 30-day. */
  allMonthsOver: 100,
};

/** A band in day units (from, to end exclusive) of whatever it's drawn on. */
export interface Span { from: number; to: number }
/** A folded gap where layout needs it: its band's days, its band width in px and its first and last empty days. */
export interface GapBand extends Span { px: number; start: string; end: string }
/** A folded gap: its band in the folded days, how many days it really was and its length as shown ("5mo"). */
export interface Fold extends GapBand { days: number; short: string }

/** The folds a chart card's charts draw around (the window's), handed down from the card to every chart's frame. */
export const FOLDS_KEY: InjectionKey<ComputedRef<readonly Fold[]>> = Symbol("folds");

/** The sizes the stylesheet reads, as CSS variables on the chart (so the CSS has no numbers of its own for these). */
export const foldCssVars = (cfg = FOLD) => ({
  "--fold-row": `${cfg.tags.rowPx}px`,
  "--fold-tag-inset": `${cfg.tags.clearPx}px`,
  "--fold-len-bottom": `${cfg.label.bottomPx}px`,
});

export const gapPx = (days: number, cfg = FOLD) => cfg.bandPx.find(([under]) => days < under)![1];

/**
 * A gap's length in one unit, rounded to the nearest: weeks, then months, then years in halves. The tags either side
 * give the exact dates, so this only gives the scale: 6 months 1 week is "6mo", 1 year 3 weeks "1y", 1 year 5 months
 * "1½y".
 */
export function gapShort(days: number, cfg = FOLD.length): string {
  if (days < cfg.weeksUnder) return `${Math.max(1, Math.round(days / 7))}w`;
  const months = Math.round(days / cfg.monthDays);
  if (months < cfg.monthsUnder) return `${Math.max(2, months)}mo`;
  const years = Math.max(1, Math.round(days / cfg.yearDays / cfg.yearStep) * cfg.yearStep);
  const whole = Math.floor(years);
  return `${whole}${years - whole ? "½" : ""}y`;
}

// ---- Folding ----

/**
 * The days with each gap folded: a run of empty days at least `minGap` long (after the first day with something)
 * keeps its first and last day, so nothing touches the band, and `band(gap)` days in between, half from each end.
 * A gap already no longer than its band (long ranges) isn't folded, but is still marked.
 */
export function foldDays<T extends { date: string }>(days: readonly T[], empty: (day: T) => boolean, band: (gap: number) => number, cfg = FOLD): { days: T[]; folds: Fold[] } {
  const out: T[] = [];
  const folds: Fold[] = [];
  for (let at = 0; at < days.length;) {
    if (!empty(days[at])) {
      out.push(days[at++]);
      continue;
    }
    let end = at;
    while (end < days.length && empty(days[end])) end++;
    const length = end - at;
    if (at > 0 && length >= cfg.minGapDays) {
      const keep = band(length);
      out.push(days[at]);
      const from = out.length;
      if (length > keep + 2) {
        const head = Math.ceil(keep / 2);
        out.push(...days.slice(at + 1, at + 1 + head), ...days.slice(end - 1 - (keep - head), end - 1));
      } else {
        out.push(...days.slice(at + 1, end - 1));
      }
      folds.push({ from, to: out.length, days: length, short: gapShort(length, cfg.length), start: days[at].date, end: days[end - 1].date, px: gapPx(length, cfg) });
      out.push(days[end - 1]);
    } else {
      out.push(...days.slice(at, end));
    }
    at = end;
  }
  return { days: out, folds };
}

/**
 * Folded so each band draws at its width (`gapPx`) on the plot: a band keeps as many days as that width needs at the
 * window's day width, read at now (`lengthOf` the folded days: the window's days). Folding changes the window, so
 * it's worked out again twice.
 */
export function foldForPlot<T extends { date: string }>(days: readonly T[], empty: (day: T) => boolean, lengthOf: (folded: T[]) => number, cfg = FOLD): { days: T[]; folds: Fold[] } {
  let out = foldDays(days, empty, () => 6, cfg);
  for (let pass = 0; pass < 2; pass++) {
    const slot = cfg.plotW / Math.max(1, lengthOf(out.days));
    out = foldDays(days, empty, (gap) => Math.max(1, Math.ceil(gapPx(gap, cfg) / slot)), cfg);
  }
  return out;
}

/**
 * A count range: the days a window ending `offset` days back takes to hold `n` active days (the 7 workouts, the 30
 * days logged), or all of them when there are fewer. Null when the range isn't a count (All).
 */
export function countLength<T>(days: readonly T[], active: (day: T) => boolean, n: number | undefined, offset: number): number | null {
  if (!n) return null;
  const end = days.length - offset;
  if (end <= 0) return null;
  let seen = 0;
  for (let i = end - 1; i >= 0; i--) if (active(days[i]) && ++seen === n) return end - i;
  return end;
}

/**
 * The folds on each drawing, from the folded history's: in the strip (its last `stripSpan` days), in the window, and
 * by day from the window's first day without clipping (`lines`: a line knows when it crosses one outside the window).
 */
export function windowFolds(folds: readonly Fold[], history: number, stripSpan: number, length: number, offset: number, windowDays: number): { strip: Fold[]; chart: Fold[]; lines: Span[] } {
  const shift = (list: readonly Fold[], by: number, size: number) => list
    .map((fold) => ({ ...fold, from: fold.from - by, to: fold.to - by }))
    .filter((fold) => fold.to > 0 && fold.from < size)
    .map((fold) => ({ ...fold, from: Math.max(0, fold.from), to: Math.min(size, fold.to) }));
  const stripStart = Math.max(0, history - stripSpan);
  const strip = shift(folds, stripStart, stripSpan);
  const chart = shift(strip, Math.max(0, stripSpan - offset - length), windowDays);
  const from = history - offset - windowDays;
  return { strip, chart, lines: folds.map((fold) => ({ from: fold.from - from, to: fold.to - from })) };
}

// ---- Bands ----

const centred = (band: Span, width: number): Span => {
  const centre = (band.from + band.to) / 2;
  return { from: centre - width / 2, to: centre + width / 2 };
};
/** Where a band draws on the plot, in days: its own width, but never wider than its days and the one each side. */
export function plotBand(band: GapBand, pxPerDay: number): Span {
  return centred(band, Math.min(band.px / pxPerDay, band.to - band.from + 2));
}
/** Where a band draws on the strip, in days: its days, but at least wide enough for its length. */
export function stripBand(band: Span, pxPerDay: number, cfg = FOLD.strip): Span {
  return centred(band, Math.max(band.to - band.from, cfg.bandMinPx / pxPerDay));
}

// ---- Week bars ----

/** A week's bar along a day axis: `from`–`to` are the week's days it may sit on; the bar is `x` to `x + w`. */
export interface WeekSlot { start: string; from: number; to: number; x: number; w: number }
const dayMs = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);

/**
 * Each week's bar on an axis of `dates` (day units) with bands on it, `width` wide. A bar sits at its week's middle,
 * so bars are always the same distance apart and move together as the window moves. Only a week a band cuts moves:
 * - a week with all its days under bands has no bar; nothing draws on a band or within `clear` of its edge;
 * - a bar that would come that near a band moves off, into the free days beside it, and narrows to the room there
 *   rather than come within `apart` of the bar beside it (or the room their spacing leaves, if less), never below
 *   `minWidth`. Nothing else moves for it;
 * - at the axis's ends a bar is held inside until it would come within `apart` of its neighbour, then cut by the end.
 */
export function placeWeeks(starts: readonly string[], dates: readonly string[], bands: readonly Span[], width: number, clear: number, apart = 0, minWidth = 0): WeekSlot[] {
  const where = new Map(dates.map((date, index) => [date, index]));
  const sorted = [...bands].sort((a, b) => a.from - b.from);
  const zones = sorted.map((band) => ({ from: band.from - clear, to: band.to + clear }));
  const under = (i: number) => sorted.some((band) => i + 1 > band.from && i < band.to);
  const weeks = starts.flatMap((start) => {
    const days: number[] = [];
    for (let d = 0; d < 7; d++) {
      const i = where.get(new Date(Date.parse(start) + d * dayMs).toISOString().slice(0, 10));
      if (i != null && !under(i)) days.push(i);
    }
    if (!days.length) return [];
    // A band can be drawn wider than the days it stands for (the strip's are), so a week's free days can lie both
    // sides of one: it keeps its longest run.
    const runs: number[][] = [];
    for (const i of days) {
      if (runs.length && i === runs[runs.length - 1][runs[runs.length - 1].length - 1] + 1) runs[runs.length - 1].push(i);
      else runs.push([i]);
    }
    const run = runs.reduce((a, b) => (b.length > a.length ? b : a));
    const from = run[0];
    const to = run[run.length - 1] + 1;
    // The bands either side of those days (by the band, not its clearance: a day in the clearance is still free).
    const lo = Math.max(-Infinity, ...sorted.flatMap((band, k) => (band.to <= from + 1e-9 ? [zones[k].to] : [])));
    const hi = Math.min(Infinity, ...sorted.flatMap((band, k) => (band.from >= to - 1e-9 ? [zones[k].from] : [])));
    const ideal = from - daysBetween(start, dates[from]) + 3.5 - width / 2;
    return [{ start, from, to, ideal, lo, hi, cut: ideal < lo || ideal + width > hi }];
  });
  const gap = Math.min(apart, 7 - width);
  const slots: WeekSlot[] = [];
  weeks.forEach((week, i) => {
    const prev = slots[i - 1];
    const next = weeks[i + 1];
    if (!week.cut) {
      slots.push({ start: week.start, from: week.from, to: week.to, x: week.ideal, w: width });
      return;
    }
    // Off the band, toward its own days: as near its middle as the room beside the band and its neighbours allow.
    const lo = Math.max(week.lo, prev ? prev.x + prev.w + gap : -Infinity);
    const hi = Math.min(week.hi, next && !next.cut ? next.ideal - gap : Infinity);
    const w = Math.min(width, Math.max(minWidth, hi - lo));
    const x = hi - lo >= w ? Math.min(Math.max(week.ideal, lo), hi - w) : (lo + hi - w) / 2;
    slots.push({ start: week.start, from: week.from, to: week.to, x, w });
  });
  // The axis's ends: a bar running past one is held in, unless that brings it within `gap` of its neighbour.
  const held = slots.map((slot, i) => {
    if (slot.x < 0) return { ...slot, x: Math.min(0, slots[i + 1] ? slots[i + 1].x - slot.w - gap : 0) };
    const end = dates.length - slot.w;
    if (slot.x > end) return { ...slot, x: Math.max(end, slots[i - 1] ? slots[i - 1].x + slots[i - 1].w + gap : end) };
    return slot;
  });
  return keepOffBands(held, zones, minWidth);
}

/**
 * The last word, whatever placed the bars: nothing of a week draws on a band or within its clearance (`zones`). The
 * part of a bar, or of its target line (`from`–`to`), inside one is cut off, keeping the larger side; a bar left
 * narrower than `minWidth` isn't drawn.
 */
export function keepOffBands(slots: readonly WeekSlot[], zones: readonly Span[], minWidth = 0): WeekSlot[] {
  const cut = (a: number, b: number): [number, number] => {
    for (const zone of zones) {
      if (b <= zone.from || a >= zone.to) continue;
      if (zone.from - a >= b - zone.to) b = Math.min(b, zone.from);
      else a = Math.max(a, zone.to);
    }
    return [a, Math.max(a, b)];
  };
  return slots.flatMap((slot) => {
    const [a, b] = cut(slot.x, slot.x + slot.w);
    const [from, to] = cut(slot.from, slot.to);
    return b - a >= Math.max(minWidth, 1e-6) ? [{ ...slot, x: a, w: b - a, from, to }] : [];
  });
}

// ---- The gaps' dates, over the plot ----

/** A tag in the dates row: its text, where it starts and how wide it is, in px. */
export interface GapTag { key: string; text: string; left: number; width: number }
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (date: string) => Number(date.slice(8, 10));
const mon = (date: string) => MON[Number(date.slice(5, 7)) - 1];
const dm = (date: string) => `${day(date)} ${mon(date)}`;
/** "31 May", or "20 Dec 2025" first when the gap crosses a year. */
const tagTexts = (date: string, other: string) => [...new Set([date.slice(0, 4) !== other.slice(0, 4) ? `${dm(date)} ${date.slice(0, 4)}` : dm(date), dm(date)])];
/** Between two close gaps, one tag for the days back: "7–31 May", or "28 Apr – 3 Jun". */
const betweenText = (a: string, b: string) => (a.slice(0, 7) === b.slice(0, 7) ? `${day(a)}–${dm(b)}` : `${dm(a)} – ${dm(b)}`);

/**
 * The dates row over the plot: each gap's first empty day just left of its band and its last just right, with years
 * when it crosses one. Newest gap first: it's the one you came back from. A tag that won't fit drops its year, then
 * goes; it never moves away from its band, and no two ever touch.
 *
 * Two gaps too close for both tags between them (the end of one and the start of the next) share one tag there, the
 * stretch you were back for ("7–31 May"), when it fits; when even that won't fit, the newer gap keeps its tag.
 */
export function placeGapTags(bands: readonly (GapBand & { key: string })[], pxPerDay: number, plotW: number, measure: (text: string) => number, cfg = FOLD.tags): GapTag[] {
  if (!plotW || !pxPerDay) return [];
  const off = cfg.clearPx + cfg.edgePx;
  const boxes = [...bands].sort((a, b) => b.from - a.from).map((band) => {
    const span = plotBand(band, pxPerDay);
    return { band, left: span.from * pxPerDay, right: span.to * pxPerDay };
  });
  const tags: GapTag[] = [];
  const free = (left: number, right: number, except?: GapTag) => left >= 0 && right <= plotW + cfg.overYLabelsPx
    && !tags.some((tag) => tag !== except && left < tag.left + tag.width + cfg.apartPx && right > tag.left - cfg.apartPx);
  const widthOf = (text: string) => Math.ceil(measure(text)) + cfg.padPx;
  const put = (key: string, texts: readonly string[], at: (width: number) => number): GapTag | null => {
    for (const text of texts) {
      const width = widthOf(text);
      const left = at(width);
      if (free(left, left + width)) {
        const tag = { key, text, left, width };
        tags.push(tag);
        return tag;
      }
    }
    return null;
  };
  boxes.forEach(({ band, left, right }, i) => {
    const end = put(`${band.key}-end`, tagTexts(band.end, band.start), () => right + off);
    const newer = boxes[i - 1];
    if (!end && newer) {
      // The newer gap's start tag holds the room between them: one tag for both, centred between the two bands.
      const theirs = tags.find((tag) => tag.key === `${newer.band.key}-start`);
      const text = betweenText(band.end, newer.band.start);
      const width = widthOf(text);
      const room = [right + off, newer.left - off];
      const at = (room[0] + room[1] - width) / 2;
      if (room[1] - room[0] >= width && free(at, at + width, theirs)) {
        if (theirs) tags.splice(tags.indexOf(theirs), 1);
        tags.push({ key: `${band.key}-between`, text, left: at, width });
      }
    }
    put(`${band.key}-start`, tagTexts(band.start, band.end), (w) => left - off - w);
  });
  return tags;
}

// ---- The dates row under the plot ----

/** A label under the plot, its left edge at `x` (px). */
export interface AxisLabel { key: string; x: number; text: string; year: boolean }

/**
 * The dates under a plot with folds: no month inside a fold, none cut at the plot's ends, and a new year as a dashed
 * line up the plot with the year beside it (at a fold's far edge when New Year is in the gap). The year goes first; a
 * month or day that would come near it, or another label, is left out. With months (`months`, a long window) the
 * month starts are named; when fewer than a few fit, the window's first and last days are added. Otherwise the
 * first, middle and last days.
 */
export function axisLabels(dates: readonly string[], width: number, folds: readonly Span[], months: boolean, measure: (text: string) => number, cfg = FOLD.axis): { labels: AxisLabel[]; lines: number[] } {
  const n = dates.length;
  if (!width || !n) return { labels: [], lines: [] };
  const slot = width / n;
  const inFold = (i: number) => folds.some((fold) => i >= fold.from - 1 && i <= fold.to);
  const labels: AxisLabel[] = [];
  const taken: [number, number][] = [];
  const place = (key: string, at: number, text: string, year = false, start = false) => {
    const w = measure(text);
    const from = Math.max(0, Math.min(width - w, start ? at : at - w / 2));
    if (taken.some(([a, b]) => from < b + cfg.apartPx && from + w > a - cfg.apartPx)) return;
    taken.push([from, from + w]);
    labels.push({ key, x: from, text, year });
  };
  const lines: number[] = [];
  for (let i = 1; i < n; i++) {
    if (dates[i].slice(0, 4) === dates[i - 1].slice(0, 4)) continue;
    const fold = folds.find((item) => i >= item.from - 1 && i <= item.to);
    const x = (fold ? fold.to : i) * slot;
    lines.push(x);
    place(`y${dates[i].slice(0, 4)}`, x + cfg.yearInsetPx, dates[i].slice(0, 4), true, true);
  }
  if (months) {
    let last = -Infinity;
    dates.forEach((date, i) => {
      const x = (i + 0.5) * slot;
      if (!date.endsWith("-01") || inFold(i) || x - last < cfg.monthApartPx) return;
      last = x;
      place(date, x, mon(date));
    });
    // Mostly gaps (few month starts outside them): the window's first and last days say where it is.
    if (labels.length < cfg.fewLabels) {
      place(`f${dates[0]}`, 0, dm(dates[0]), false, true);
      place(`l${dates[n - 1]}`, width, dm(dates[n - 1]));
    }
  } else {
    for (const i of [...new Set([0, n - 1, Math.floor((n - 1) / 2)])]) place(dates[i], (i + 0.5) * slot, dm(dates[i]));
  }
  return { labels, lines };
}

/**
 * The days from `first` to `last` that aren't in a folded gap: what a card's "of N days" counts, so a half-year break
 * doesn't swamp the days you were there.
 */
export function daysOutsideGaps(first: string, last: string, gaps: readonly { start: string; end: string }[]): number {
  if (!first || !last) return 0;
  const inGaps = gaps.reduce((sum, gap) => {
    const from = gap.start > first ? gap.start : first;
    const to = gap.end < last ? gap.end : last;
    return sum + Math.max(0, diffDays(to, from) + 1);
  }, 0);
  return diffDays(last, first) + 1 - inGaps;
}
