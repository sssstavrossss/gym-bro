import { describe, expect, it } from "vitest";
import type { CardWeek, LiftPoint, TrainingNumbersResponse } from "../src/api";
import {
  behindIds, behindInfo, behindLine, behindOf, behindScale, behindSub, behindWeeks, growLabel, notYetLine, pairLine, pairName, pairSets, pickLine, rowIdOf,
  setsText, tagOf,
} from "../src/lib/behind";
import { addDays } from "../src/lib/dates";

const AIM = { low: 10, high: 14 };
/** Eight whole weeks, newest first, as your usual lists them. */
const WEEKS = Array.from({ length: 8 }, (_, index) => addDays("2026-11-16", -7 * index));

type Sets = Record<string, number | number[]>;
/** Each library muscle's sets every week (or week by week, oldest first), and the days it was a main muscle. */
function weeksOf(sets: Sets, helpingOnly: readonly string[] = []): CardWeek[] {
  return [...WEEKS].reverse().map((start, index) => ({
    start, workouts: 3, planned: null, needed: 2, met: true, sets: 0, volumeKg: 0, seconds: 0, cardioSeconds: 0, records: 0,
    muscles: Object.fromEntries(Object.entries(sets).map(([muscle, value]) => {
      const count = Array.isArray(value) ? value[index] : value;
      return [muscle, { sets: count, days: helpingOnly.includes(muscle) || !count ? 0 : 2 }];
    })),
  }));
}

/** Most muscles a little under the 10–14 aim, as a 60-minute Balanced plan leaves them; hamstrings and calves far under. */
const LIKE_MOCK: Sets = {
  chest: 11, lats: 8.5, "middle-back": 8, traps: 2, shoulders: 9, biceps: 5.5, triceps: 7, forearms: 1, abdominals: 5,
  quadriceps: 10.5, hamstrings: 3, glutes: 8, calves: 4, "lower-back": 3,
};

describe("behindOf", () => {
  it("needs minWeeks of your usual's weeks", () => {
    expect(behindOf(weeksOf(LIKE_MOCK), WEEKS.slice(0, 3), AIM, [])).toBeNull();
    expect(behindOf(weeksOf(LIKE_MOCK), WEEKS.slice(0, 4), AIM, [])).not.toBeNull();
    expect(notYetLine(3)).toBe("Shows once you have 4 weeks of training to look back on (3 so far).");
  });

  it("flags a muscle under the aim most weeks and under 60% of the middle one, never a minor one or one grown first", () => {
    const behind = behindOf(weeksOf(LIKE_MOCK, ["biceps"]), WEEKS, AIM, ["chest"])!;
    // The middle of the ten that can be flagged: (7 + 8) / 2. Under 60% of it is under 4.5.
    expect(behind.middle).toBe(7.5);
    expect(behindIds(behind)).toEqual(["hamstrings", "calves"]);
    const row = (id: string) => behind.rows.find((item) => item.id === id)!;
    // Back is the most of lats and middle back, as Home's grid.
    expect(row("back").sets).toBe(8.5);
    expect(row("abs").behind).toBe(false);
    expect(row("traps")).toMatchObject({ minor: true, behind: false, share: null });
    expect(tagOf(row("chest"))).toEqual({ text: "Growing first", ring: false });
    expect(tagOf(row("hamstrings"))).toEqual({ text: "Left behind", ring: true });
    expect(tagOf(row("biceps"))).toEqual({ text: "Only from other lifts", ring: false });
    expect(tagOf(row("glutes"))).toBeNull();
    expect(behind.pick).toMatchObject({ id: "hamstrings", why: "behind" });
    expect(pickLine(behind)).toBe("Hamstrings got about 3 sets a week over your last 8 weeks: under the 10–14 aim, and under half what your other muscles get.");
    expect(growLabel(behind.pick!)).toBe("Grow hamstrings first");
    expect(behindLine(row("calves"), behind.weeks)).toBe("About 4 sets a week for 8 weeks");
  });

  it("draws each muscle on a bar past the aim's top, with the aim as a band", () => {
    const behind = behindOf(weeksOf(LIKE_MOCK), WEEKS, AIM, [])!;
    // The aim's top and 2 more (16) is past the most sets (11).
    expect(behindScale(behind)).toEqual({ scale: 16, left: 10 / 16, width: 4 / 16 });
    const big = behindOf(weeksOf({ ...LIKE_MOCK, chest: 20 }), WEEKS, AIM, [])!;
    expect(behindScale(big).scale).toBe(20);
  });

  it("flags nothing when every muscle is a little under the aim", () => {
    const even = Object.fromEntries(Object.keys(LIKE_MOCK).map((muscle) => [muscle, 7]));
    const behind = behindOf(weeksOf(even), WEEKS, AIM, [])!;
    expect(behindIds(behind)).toEqual([]);
    expect(behind.pick).toBeNull();
    expect(pickLine(behind)).toBe("");
  });

  it("needs most weeks under the aim, not just a low average", () => {
    // Six weeks without, then two of 10: under in 6 of 8 (most), so left behind. Five without and three of 10: not.
    expect(behindIds(behindOf(weeksOf({ ...LIKE_MOCK, hamstrings: [0, 0, 0, 0, 0, 0, 10, 10] }), WEEKS, AIM, [])!)).toContain("hamstrings");
    expect(behindIds(behindOf(weeksOf({ ...LIKE_MOCK, hamstrings: [0, 0, 0, 0, 0, 10, 10, 10] }), WEEKS, AIM, [])!)).not.toContain("hamstrings");
  });

  it("picks the next muscle behind when the furthest is grown first already", () => {
    const behind = behindOf(weeksOf(LIKE_MOCK), WEEKS, AIM, ["hamstrings"])!;
    expect(behindIds(behind)).toEqual(["calves"]);
    expect(behind.pick?.id).toBe("calves");
  });

  it("reads the pairs, and picks the smaller side of one that drifted when nothing is left behind", () => {
    const behind = behindOf(weeksOf({ ...LIKE_MOCK, hamstrings: 5, calves: 7 }), WEEKS, AIM, [])!;
    expect(behindIds(behind)).toEqual([]);
    const [chestBack, quadsHams] = behind.pairs;
    expect(pairName(chestBack)).toBe("Chest · Back");
    expect(pairSets(chestBack)).toBe("11 · 8.5 a week");
    expect(pairLine(chestBack)).toBe("About even");
    expect(quadsHams.drifted).toBe(true);
    expect(pairLine(quadsHams)).toBe("Hamstrings get about 5 sets for every 10 of Quads");
    expect(behind.pick).toMatchObject({ id: "hamstrings", why: "pair" });
    expect(pickLine(behind)).toBe("Hamstrings get about 5 sets for every 10 of Quads, over your last 8 weeks.");

    // Hamstrings grown first already: nothing to pick.
    expect(behindOf(weeksOf({ ...LIKE_MOCK, hamstrings: 5, calves: 7 }), WEEKS, AIM, ["hamstrings"])!.pick).toBeNull();
  });
});

describe("behindWeeks", () => {
  const point = (date: string): LiftPoint => ({ date, value: 100, likely: 2, kg: 100, reps: 5, rir: 2, bodyKg: null });
  /** A lift every Monday from 7 Sep to 23 Nov, but 12 and 19 Oct: a break of 20 days. */
  const mondays = Array.from({ length: 12 }, (_, index) => addDays("2026-09-07", 7 * index)).filter((day) => day !== "2026-10-12" && day !== "2026-10-19");
  const answer = {
    range: "all", from: "2026-09-07", to: "2026-11-29", earliest: "2026-09-07", plan: null, weeks: [], run: { kind: "free", weeks: 0, pauses: 0, thisWeekDone: 0, thisWeekNeeded: 2 },
    lifts: [{ exerciseId: "squat", bodyWeight: false, points: mondays.map(point) }], names: {}, bigThree: [], picks: [], sex: null, relative: [], vo2: [], phases: [],
  } as TrainingNumbersResponse;

  it("are your usual's: whole weeks before this one, stepping over a break and days away", () => {
    expect(behindWeeks(answer, [])).toEqual(["2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26", "2026-09-28", "2026-09-21", "2026-09-14", "2026-09-07"]);
    expect(behindWeeks(answer, [{ start: "2026-11-10", end: "2026-11-12", days: 3 }])).toEqual(["2026-11-16", "2026-11-02", "2026-10-26", "2026-09-28", "2026-09-21", "2026-09-14", "2026-09-07"]);
  });
});

describe("rowIdOf", () => {
  it("finds the muscle a row of Home's grid is, by its library muscles", () => {
    expect(rowIdOf(["lats", "middle-back"])).toBe("back");
    expect(rowIdOf(["middle-back", "lats"])).toBe("back");
    expect(rowIdOf(["quadriceps"])).toBe("quads");
    expect(rowIdOf(["lats"])).toBeNull();
  });
});

describe("words", () => {
  it("rounds sets to the half", () => {
    expect([setsText(3), setsText(8.49), setsText(8.2), setsText(0)]).toEqual(["3", "8.5", "8", "0"]);
  });

  it("says the aim and who it's for", () => {
    expect(behindSub(AIM, "some")).toBe("Sets a week per muscle · aim 10–14 (some experience)");
    expect(behindSub({ low: 8, high: 10 }, "new")).toBe("Sets a week per muscle · aim 8–10 (new)");
    expect(behindSub(AIM, null)).toBe("Sets a week per muscle · aim 10–14 (some experience)");
  });

  it("explains the rule from its numbers", () => {
    const info = behindInfo();
    expect(info).toContain("under 60% of what your middle muscle gets");
    expect(info).toContain("Traps, forearms and lower back are never flagged");
    expect(info).toContain("under 70% of the other's");
  });
});
