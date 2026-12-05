import { describe, expect, it } from "vitest";
import {
  axisLabels, countLength, daysOutsideGaps, FOLD, foldDays, foldForPlot, gapPx, gapShort, keepOffBands, placeGapTags, placeWeeks, plotBand, stripBand,
  windowFolds, type GapBand,
} from "../src/lib/folds";

const day = (offset: number) => new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);
/** Days from 1 Jan 2026, `active` on the offsets given. */
const daysOf = (length: number, active: (i: number) => boolean) => Array.from({ length }, (_, i) => ({ date: day(i), on: active(i) }));
/** Monospace-ish text widths: 6px a character. */
const measure = (text: string) => text.length * 6;
const band = (from: number, to: number, start: string, end: string, px = 20): GapBand & { key: string } => ({ from, to, px, start, end, key: start });

describe("folded gaps", () => {
  it("names a gap's length in one unit, the nearest", () => {
    expect([14, 16, 19, 48].map((d) => gapShort(d))).toEqual(["2w", "2w", "3w", "7w"]);
    expect([49, 175, 190, 340].map((d) => gapShort(d))).toEqual(["2mo", "6mo", "6mo", "11mo"]);
    expect([365, 386, 518, 800].map((d) => gapShort(d))).toEqual(["1y", "1y", "1½y", "2y"]);
  });

  it("draws a band at one of three widths by how long the gap was", () => {
    expect([14, 27, 28, 89, 90, 400].map((d) => gapPx(d))).toEqual([20, 20, 28, 28, 36, 36]);
  });

  it("folds 14 or more empty days to a band, keeping the first and last empty day either side", () => {
    // Active on days 0–9 and from day 40: a 30-day gap (10–39).
    const days = daysOf(50, (i) => i < 10 || i >= 40);
    const { days: out, folds } = foldDays(days, (d) => !d.on, () => 4);
    expect(folds).toHaveLength(1);
    const [fold] = folds;
    expect(fold).toMatchObject({ days: 30, short: "4w", start: day(10), end: day(39), px: 28 });
    // Ten active days, the gap's first day, four band days, its last day, then ten active days.
    expect(out).toHaveLength(10 + 1 + 4 + 1 + 10);
    expect([fold.from, fold.to]).toEqual([11, 15]);
    expect(out[fold.from - 1].date).toBe(day(10));
    expect(out[fold.to].date).toBe(day(39));
  });

  it("leaves shorter gaps and the stretch before the first active day alone, and marks a gap no longer than its band", () => {
    const days = daysOf(40, (i) => i >= 5 && i !== 20);
    expect(foldDays(days, (d) => !d.on, () => 4).folds).toEqual([]);
    const short = foldDays(daysOf(30, (i) => i < 5 || i >= 20), (d) => !d.on, () => 20);
    expect(short.days).toHaveLength(30);
    expect(short.folds).toHaveLength(1);
  });

  it("sizes each band to its width at the window's day width", () => {
    // A year and a half: active for 100 days, away 300, back for 100.
    const days = daysOf(500, (i) => i < 100 || i >= 400);
    const { folds } = foldForPlot(days, (d) => !d.on, (list) => countLength(list, (d) => d.on, 30, 0)!);
    // 30 active days fill 290px at about 9.7px a day: a 36px band takes 4 days.
    expect(folds[0].to - folds[0].from).toBe(4);
  });

  it("counts a window back to its nth active day", () => {
    const days = daysOf(20, (i) => i % 2 === 0);
    expect(countLength(days, (d) => d.on, 3, 0)).toBe(6);
    expect(countLength(days, (d) => d.on, 3, 1)).toBe(5);
    expect(countLength(days, (d) => d.on, 50, 0)).toBe(20);
    expect(countLength(days, (d) => d.on, undefined, 0)).toBeNull();
  });

  it("shifts the folds into the strip and the window, and keeps them all for the lines", () => {
    const fold = { from: 50, to: 54, px: 36, start: day(0), end: day(1), days: 200, short: "7mo" };
    // History 100 days, strip 80, window 30 ending 10 back: the strip starts at 20, the window at 60.
    const { strip, chart, lines } = windowFolds([fold], 100, 80, 30, 10, 30);
    expect([strip[0].from, strip[0].to]).toEqual([30, 34]);
    expect(chart).toEqual([]);
    expect(lines).toEqual([{ from: -10, to: -6 }]);
    expect(windowFolds([fold], 100, 80, 30, 40, 30).chart.map((f) => [f.from, f.to])).toEqual([[20, 24]]);
  });

  it("counts the days outside the folded gaps, for a card's 'of N days'", () => {
    expect(daysOutsideGaps("2026-01-01", "2026-01-31", [])).toBe(31);
    // A gap from 10 Jan to 23 Jan leaves 17 days; one starting before the window counts only its part inside.
    expect(daysOutsideGaps("2026-01-01", "2026-01-31", [{ start: "2026-01-10", end: "2026-01-23" }])).toBe(17);
    expect(daysOutsideGaps("2026-01-05", "2026-01-31", [{ start: "2025-12-01", end: "2026-01-09" }])).toBe(22);
  });

  it("draws a band at its width, never wider than its days and one each side; on the strip at least its minimum", () => {
    expect(plotBand(band(10, 14, "a", "b", 20), 10)).toEqual({ from: 11, to: 13 });
    expect(plotBand(band(10, 11, "a", "b", 36), 10)).toEqual({ from: 9, to: 12 });
    const wide = stripBand({ from: 10, to: 11 }, 1);
    expect(wide.to - wide.from).toBe(FOLD.strip.bandMinPx);
  });
});

describe("week bars around folds", () => {
  // Five weeks from Sunday 4 Jan 2026.
  const dates = Array.from({ length: 35 }, (_, i) => day(3 + i));
  const starts = [0, 7, 14, 21, 28].map((i) => day(3 + i));

  it("puts each bar at its week's middle, the same distance apart", () => {
    const slots = placeWeeks(starts, dates, [], 4, 0.2);
    expect(slots.map((slot) => slot.x)).toEqual([1.5, 8.5, 15.5, 22.5, 29.5]);
  });

  it("moves only a week a band cuts, off the band and its clearance, and never onto a band", () => {
    // A band over days 16–19 cuts the third week (14–20).
    const slots = placeWeeks(starts, dates, [{ from: 16, to: 19 }], 4, 0.5, 0.5, 0.3);
    expect(slots.map((slot) => slot.x).filter((x, i) => i !== 2)).toEqual([1.5, 8.5, 22.5, 29.5]);
    for (const slot of slots) {
      expect(slot.x + slot.w <= 15.5 + 1e-9 || slot.x >= 19.5 - 1e-9).toBe(true);
      expect(slot.to <= 16 + 1e-9 || slot.from >= 19 - 1e-9).toBe(true);
    }
  });

  it("holds a bar in at the axis's end, but not up to its neighbour", () => {
    // Two weeks; the window starts on the first week's Friday, so its middle is before the axis.
    const two = Array.from({ length: 9 }, (_, i) => day(8 + i));
    const slots = placeWeeks([day(3), day(10)], two, [], 4, 0, 1);
    expect(slots[0].x).toBeLessThan(0);
    expect(slots[0].x + slots[0].w).toBeLessThanOrEqual(slots[1].x - 1 + 1e-9);
  });

  it("cuts whatever lies in a band's zone, keeping the larger side, and drops slivers", () => {
    const slots = keepOffBands([{ start: "a", from: 0, to: 7, x: 1, w: 5 }, { start: "b", from: 7, to: 14, x: 9.8, w: 0.5 }], [{ from: 4, to: 10.5 }], 0.3);
    expect(slots).toEqual([{ start: "a", from: 0, to: 4, x: 1, w: 3 }]);
  });
});

describe("gap dates over the plot", () => {
  // 10px a day: a 20px band over days 10–14 draws at 110–130px.
  it("puts a gap's first day left of its band and its last right of it, with years when it crosses one", () => {
    const tags = placeGapTags([band(10, 14, "2025-12-20", "2026-01-04")], 10, 300, measure);
    expect(tags.map((tag) => tag.text)).toEqual(["4 Jan 2026", "20 Dec 2025"]);
    const off = FOLD.tags.clearPx + FOLD.tags.edgePx;
    expect(tags[0].left).toBe(130 + off);
    expect(tags[1].left + tags[1].width).toBe(110 - off);
  });

  it("drops the year, then the tag, when there's no room", () => {
    // Near the plot's start the start tag has no room at all; the end tag fits only without its year.
    const tags = placeGapTags([band(2, 6, "2025-12-20", "2026-01-04")], 10, 60, measure);
    expect(tags.map((tag) => tag.text)).toEqual(["4 Jan"]);
  });

  it("shares one tag between two close gaps, the stretch back between them, and never lets two touch", () => {
    const tags = placeGapTags([band(10, 14, "2026-04-10", "2026-05-07"), band(20, 24, "2026-05-31", "2026-11-06")], 10, 400, measure);
    expect(tags.map((tag) => tag.text)).toEqual(["6 Nov", "7–31 May", "10 Apr"]);
    for (const a of tags) for (const b of tags) if (a !== b) expect(a.left + a.width + FOLD.tags.apartPx <= b.left || b.left + b.width + FOLD.tags.apartPx <= a.left).toBe(true);
  });
});

describe("the dates row with folds", () => {
  it("marks a new year with a line and the year beside it, at a fold's far edge when New Year is in the gap", () => {
    const dates = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2025, 11, 1 + i)).toISOString().slice(0, 10));
    const plain = axisLabels(dates, 600, [], true, measure);
    expect(plain.lines).toEqual([310]);
    expect(plain.labels.find((label) => label.year)).toMatchObject({ text: "2026", x: 313 });
    const folded = axisLabels(dates, 600, [{ from: 25, to: 35 }], true, measure);
    expect(folded.lines).toEqual([350]);
  });

  it("names no month inside a fold, cuts no label at the ends, and adds the first and last days when few fit", () => {
    // 5 Mar to 13 May; April is folded away, so only May is named.
    const dates = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2026, 2, 5 + i)).toISOString().slice(0, 10));
    const { labels } = axisLabels(dates, 400, [{ from: 20, to: 35 }], true, measure);
    expect(labels.map((label) => label.text)).toEqual(["May", "5 Mar", "13 May"]);
    for (const label of labels) expect(label.x >= 0 && label.x + measure(label.text) <= 400).toBe(true);
  });

  it("shows the first, middle and last days on a short window", () => {
    const dates = Array.from({ length: 31 }, (_, i) => day(i));
    expect(axisLabels(dates, 300, [], false, measure).labels.map((label) => label.text)).toEqual(["1 Jan", "31 Jan", "16 Jan"]);
  });
});
