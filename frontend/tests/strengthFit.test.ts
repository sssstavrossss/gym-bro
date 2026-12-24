import { describe, expect, it } from "vitest";
import cases from "./strengthFit.cases.json";
import { addDays } from "../src/lib/dates";
import { fitStrength, type FitDay, type FitSettings } from "../src/lib/strengthFit";

const SETTINGS: FitSettings = cases.settings;
const histories = cases.histories as unknown as { name: string; weights: Record<string, number>; days: [string, Record<string, number>, number | null][] }[];

const day = (date: string, lifts: Record<string, number>): FitDay => ({ date, lifts: Object.fromEntries(Object.entries(lifts).map(([id, value]) => [id, { value }])) });
/** The lifts done on Monday and Thursday of the weeks from `from` up to `to`. */
const twiceAWeek = (from: number, to: number, lifts: (week: number) => Record<string, number>): FitDay[] =>
  Array.from({ length: to - from }, (_, i) => from + i).flatMap((week) => [0, 3].map((at) => day(addDays("2026-01-05", week * 7 + at), lifts(week + at / 7))));

/** The line, 100 on the first day that counts. */
function line(days: readonly FitDay[], weights: Record<string, number> = { squat: 1 }, settings = SETTINGS): (number | null)[] {
  const fitted = fitStrength(days, weights, settings);
  const first = fitted.find((value) => value != null)!;
  return fitted.map((value) => value && (value / first) * 100);
}

describe("strength read from all lifts at once", () => {
  it.each(histories)("reads the reference's line: $name", ({ weights, days }) => {
    const fitted = fitStrength(days.map(([date, lifts]) => day(date, lifts)), weights, SETTINGS);
    const top = Math.max(...fitted.map((value) => value ?? 0));
    days.forEach(([, , expected], i) => {
      if (expected == null) expect(fitted[i]).toBeNull();
      else expect(Math.abs((fitted[i]! / top) * 100 - expected)).toBeLessThan(0.01);
    });
  });

  it("reads one lift on its own", () => {
    // Half a percent a week for 20 weeks: 1.5 weeks go by before the 4th time, so 18 weeks' gain is on the line.
    const read = line(twiceAWeek(0, 20, (week) => ({ squat: 100 * Math.exp(0.005 * week) })));
    expect(read.slice(0, 3)).toEqual([null, null, null]);
    expect(Math.abs(read.at(-1)! - 100 * Math.exp(0.005 * 18))).toBeLessThan(0.6);
  });

  it("leaves a lift's first 3 times out", () => {
    const squats = (week: number) => ({ squat: 100 + week });
    const weights = { squat: 1, press: 1 };
    // The press is new in week 8, and its first three days are all over the place.
    const withPress = (first: number[]) => twiceAWeek(0, 16, (week) => {
      const time = Math.round((week - 8) * 2);
      return time < 0 ? squats(week) : { ...squats(week), press: first[time] ?? 40 };
    });
    expect(line(withPress([20, 28, 35]), weights)).toEqual(line(withPress([40, 40, 40]), weights));
    // The 4th counts.
    expect(line(withPress([40, 40, 40, 20]), weights)).not.toEqual(line(withPress([40, 40, 40]), weights));
  });

  it("hardly moves for one day far off", () => {
    const days = twiceAWeek(0, 20, () => ({ squat: 100 }));
    days[20] = day(days[20].date, { squat: 70 });
    const furthest = (settings: FitSettings) => Math.max(...line(days, { squat: 1 }, settings).map((value) => Math.abs((value ?? 100) - 100)));
    expect(furthest(SETTINGS)).toBeLessThan(0.75);
    // Counting it in full would.
    expect(furthest({ ...SETTINGS, farOff: 1000 })).toBeGreaterThan(2);
  });

  it("keeps what a break cost out of the weeks before it", () => {
    // Level for 12 weeks, 6 weeks off, then level again 10% lower.
    const days = [...twiceAWeek(0, 12, () => ({ squat: 100 })), ...twiceAWeek(18, 30, () => ({ squat: 90 }))];
    const lastBefore = 23;
    const read = line(days);
    expect(read[lastBefore - 8]).toBeGreaterThan(99.5);
    expect(read[lastBefore]).toBeGreaterThan(98.5);
    expect(read[lastBefore + 1]).toBeLessThan(91);
    // With the pace as slow over a break as anywhere, the weeks before it would dip.
    expect(line(days, { squat: 1 }, { ...SETTINGS, breakPace: 1 })[lastBefore]).toBeLessThan(98);
  });

  it("calls 14 days with none of the lifts a break, and 13 not", () => {
    /** Whether the pace over a break matters with `empty` days off between two level stretches. */
    const isBreak = (empty: number) => {
      const before = twiceAWeek(0, 8, () => ({ squat: 100 }));
      const back = Date.parse(before.at(-1)!.date) + (empty + 1) * 86_400_000;
      const after = Array.from({ length: 16 }, (_, i) => day(new Date(back + i * 3 * 86_400_000).toISOString().slice(0, 10), { squat: 90 }));
      const days = [...before, ...after];
      return JSON.stringify(line(days)) !== JSON.stringify(line(days, { squat: 1 }, { ...SETTINGS, breakPace: 1 }));
    };
    expect([13, 14].map(isBreak)).toEqual([false, true]);
  });

  describe("with a light week", () => {
    const light = ({ date, lifts }: FitDay): FitDay => ({ date, lifts: Object.fromEntries(Object.entries(lifts).map(([id, { value }]) => [id, { value: value * 0.85, light: true }])) });

    it("isn't a break next to a week off", () => {
      // Weeks 8 and 9 have no day on the line: 18 days from one that is to the next.
      const isBreak = (days: FitDay[]) => JSON.stringify(line(days)) !== JSON.stringify(line(days, { squat: 1 }, { ...SETTINGS, breakPace: 1 }));
      const before = twiceAWeek(0, 8, () => ({ squat: 100 }));
      const after = twiceAWeek(10, 18, () => ({ squat: 90 }));
      expect(isBreak([...before, ...twiceAWeek(8, 9, () => ({ squat: 100 })).map(light), ...after])).toBe(false);
      expect(isBreak([...before, ...after])).toBe(true);
    });

    it("counts its days as times done, so a line can start on the 5th", () => {
      const days = twiceAWeek(0, 8, () => ({ squat: 100 }));
      const read = line(days.map((done, i) => (i === 3 ? light(done) : done)));
      expect(read.findIndex((value) => value != null)).toBe(4);
      expect(read.at(-1)).toBeCloseTo(100, 6);
    });
  });

  it("has no line with no lift that counts", () => {
    expect(fitStrength([], { squat: 1 }, SETTINGS)).toEqual([]);
    const days = twiceAWeek(0, 8, () => ({ squat: 100 }));
    expect(fitStrength(days, {}, SETTINGS)).toEqual(days.map(() => null));
    expect(fitStrength(days.slice(0, 3), { squat: 1 }, SETTINGS)).toEqual([null, null, null]);
  });

  it("isn't changed by a lift that's never done", () => {
    const days = twiceAWeek(0, 8, (week) => ({ squat: 100 + week }));
    line(days, { deadlift: 1, squat: 1, press: 0.5 }).forEach((value, i) => {
      const alone = line(days)[i];
      if (alone == null) expect(value).toBeNull();
      else expect(value).toBeCloseTo(alone, 6);
    });
  });
});
