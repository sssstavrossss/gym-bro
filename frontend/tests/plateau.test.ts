import { describe, expect, it } from "vitest";
import type { DietPhase, LiftPoint, TrainingNumbersResponse } from "../src/api";
import { addDays, diffDays, range } from "../src/lib/dates";
import { changeSince, detailText, liftGroups, mapNote, mapWords, nextText, plateauInfo, readAll, readText, rowText, shortText, sinceText, stuckIn, type Kind, type Read, type Stuck } from "../src/lib/plateau";

/** A Friday, and the Monday of its week. */
const TODAY = "2026-12-18";
const MONDAY = "2026-12-14";

interface Lift {
  id: string;
  /** The est. max a number of weeks back (0 is this week). */
  at: (weeksAgo: number) => number;
  main?: string[];
  helping?: string[];
  /** Which days of the week it's done (0 is Monday). */
  days?: number[];
  off?: (date: string, weeksAgo: number) => boolean;
  light?: (weeksAgo: number) => boolean;
}

function answer(lifts: Lift[], phases: DietPhase[] = [], weeks = 30): TrainingNumbersResponse {
  const from = addDays(MONDAY, -7 * weeks);
  const points = (lift: Lift) => range(from, TODAY).flatMap((date, index): LiftPoint[] => {
    const weeksAgo = weeks - Math.floor(index / 7);
    if (!(lift.days ?? [0, 3]).includes(index % 7) || lift.off?.(date, weeksAgo)) return [];
    const light = lift.light?.(weeksAgo);
    return [{ date, value: lift.at(weeksAgo) * (light ? 0.85 : 1), likely: 2, kg: 80, reps: 8, rir: 2, bodyKg: null, ...(light ? { light } : {}) }];
  });
  return {
    range: "all", from, to: TODAY, earliest: from, plan: null, weeks: [], run: { kind: "free", weeks: 0, pauses: 0, thisWeekDone: 0, thisWeekNeeded: 0 },
    lifts: lifts.map((lift) => ({ exerciseId: lift.id, bodyWeight: false, points: points(lift) })),
    names: {}, bigThree: [], picks: [], sex: null, relative: [], vo2: [],
    muscles: Object.fromEntries(lifts.map((lift) => [lift.id, { main: lift.main ?? ["chest"], helping: lift.helping ?? [] }])),
    phases,
  } as TrainingNumbersResponse;
}

/** `perWeek` kg more every week, up to now. */
const climbing = (perWeek: number) => (weeksAgo: number) => 100 - perWeek * weeksAgo;
/** Climbed 1 kg a week until `stopped` weeks ago, and the same since. */
const stoppedAt = (stopped: number) => (weeksAgo: number) => 100 - Math.max(0, weeksAgo - stopped);
/** Climbed until `from` weeks ago, then `perWeek` kg less every week. */
const slipping = (from: number, perWeek = 1) => (weeksAgo: number) => (weeksAgo > from ? 100 - (weeksAgo - from) : 100 - perWeek * (from - weeksAgo));

const read = (lift: Omit<Lift, "id">, phases: DietPhase[] = []) => readAll(answer([{ id: "bench", ...lift }], phases)).lifts.bench;
const stuck = (value: Partial<Read> & { kind: "flat" | "slip" }): Stuck => ({ weeks: 6, change: 0, since: "2026-11-06", workouts: 12, ...value });

describe("what a lift's line says", () => {
  it("says a climbing lift is moving up", () => {
    const up = read({ at: climbing(1) });
    expect(up.kind).toBe("up");
    expect(rowText(up)).toMatch(/^\+\d% in 6 weeks$/);
    expect(readText(up)).toBe("");
  });

  it("says flat once it has stopped for the weeks looked at, with how long and since when", () => {
    const flat = read({ at: stoppedAt(12) });
    expect(flat.kind).toBe("flat");
    expect(flat.weeks).toBeGreaterThanOrEqual(9);
    expect(readText(flat)).toBe(`Flat for about ${flat.weeks} weeks`);
    expect(detailText(flat)).toBe(`${flat.workouts} workouts, no new best`);
    // One good day since was a record: the line under it doesn't deny it.
    expect(detailText(flat, true)).toBe(`${flat.workouts} workouts, no lasting change`);
    expect(rowText(flat)).toBe(`about ${flat.weeks} weeks`);
    expect(flat.workouts).toBeGreaterThan(12);
    // Stopped only lately: the six weeks still hold a rise.
    expect(read({ at: stoppedAt(2) }).kind).toBe("up");
  });

  it("says going down when it has fallen from its top by more than a day's ups and downs", () => {
    const slip = read({ at: slipping(10) });
    expect(slip.kind).toBe("slip");
    expect(readText(slip)).toMatch(/^Down \d% in \d+ weeks$/);
    expect(detailText(slip)).toBe(`${slip.workouts} workouts since your best`);
    expect(rowText(slip)).toMatch(/^down \d% since \d+ \w{3}$/);
  });

  it("doesn't call it flat for the whole trip when it fell and climbed back", () => {
    // Level at 100, down 12% half a year ago, back at 100 ten weeks ago.
    const back = read({ at: (weeksAgo) => (weeksAgo > 26 ? 100 : weeksAgo > 18 ? 88 : weeksAgo > 10 ? 88 + 1.5 * (18 - weeksAgo) : 100) });
    expect(back.kind).toBe("flat");
    expect(back.weeks).toBeLessThanOrEqual(12);
    expect(Math.abs(back.change)).toBeLessThan(2);
  });

  it("is flat where it is now when it came part of the way back before these weeks", () => {
    const part = read({ at: (weeksAgo) => (weeksAgo > 24 ? 100 : weeksAgo > 16 ? 84 : 92) });
    expect(part.kind).toBe("flat");
    expect(part.weeks).toBeLessThanOrEqual(17);
    expect(Math.abs(part.change)).toBeLessThan(2);
  });

  it("sees a fall from its last top, whatever it climbed back from before", () => {
    // Down 30% a year ago, back at 98, then 98 to 88 between 14 and 7 weeks ago, and level since.
    const trip = (weeksAgo: number) => (weeksAgo > 60 ? 100 : weeksAgo > 52 ? 70 : weeksAgo > 24 ? 98 - (weeksAgo - 24) : weeksAgo > 14 ? 98 : 98 - (10 / 7) * (14 - Math.max(7, weeksAgo)));
    const fell = readAll(answer([{ id: "bench", at: trip }], [], 70)).lifts.bench;
    expect(fell.kind).toBe("slip");
    expect(fell.weeks).toBeLessThanOrEqual(24);
    expect(readText(fell)).toMatch(/^Down (9|10|11)% in \d+ weeks$/);
  });

  it("says since then, not since your best, when a day since was a record", () => {
    // Level for months, then 6% down three weeks ago.
    const sudden = read({ at: (weeksAgo) => (weeksAgo >= 3 ? 100 : 94) });
    expect(sudden.kind).toBe("slip");
    expect(detailText(sudden, true)).toBe(`${sudden.workouts} workouts since then`);
  });

  it("counts a rise under 1% in six weeks as none", () => {
    expect(read({ at: climbing(0.1) }).kind).toBe("flat");
    expect(read({ at: climbing(0.35) }).kind).toBe("up");
  });

  it("says nothing with fewer than five workouts in the weeks", () => {
    const skipping = (...skipped: number[]) => read({ at: () => 100, days: [0], off: (_date, weeksAgo) => skipped.includes(weeksAgo) });
    expect(skipping(1, 3).kind).toBe("few");
    expect(skipping(1, 3).workouts).toBe(4);
    expect(skipping(1).kind).toBe("flat");
    expect(rowText(skipping(1, 3))).toBe("");
  });

  it("says nothing of a lift not done for more than two weeks", () => {
    // Last done on Friday 4 Dec (14 days ago), or on the Thursday before it (15 days).
    const last = (day: string) => read({ at: () => 100, days: [0, 3, 4], off: (date) => date > day });
    expect(last("2026-12-04").kind).toBe("flat");
    expect(last("2026-12-03").kind).toBe("few");
  });

  it("says where you're back to after a break inside the weeks, and only past two weeks off", () => {
    // Done on Monday 2 Nov, then nothing until Monday 16 Nov (14 days) or the Tuesday (15 days).
    const off = (back: string) => (date: string) => date > "2026-11-02" && date < back;
    expect(read({ at: () => 100, days: [0, 1, 3], off: off("2026-11-16") }).kind).toBe("flat");
    const back = read({ at: (weeksAgo) => (weeksAgo >= 5 ? 100 : 94), days: [0, 1, 3], off: off("2026-11-17") });
    expect(back.kind).toBe("back");
    expect(back.since).toBe("2026-11-17");
    expect(readText(back)).toMatch(/^At 9\d% of before your break$/);
    // Tuesday and Thursday, then Monday, Tuesday and Thursday in the four weeks after.
    expect(back.workouts).toBe(14);
    expect(detailText(back)).toBe("Back 4 weeks. It isn't called flat while you catch up.");
    expect(rowText(back)).toMatch(/^9\d% of before$/);
  });

  it("says nothing more of the break once it's at what it was", () => {
    // Done every 15 days, so each time is back from a break.
    const rare = read({ at: () => 100, days: [0, 1, 2, 3, 4, 5, 6], off: (date) => diffDays(TODAY, date) % 15 !== 0 });
    expect(rare.kind).toBe("few");
    expect(rowText(rare)).toBe("");
  });

  it("starts the top again after a break", () => {
    // 12% up on today's, then five weeks off, then the same since.
    const fresh = read({ at: (weeksAgo) => (weeksAgo > 18 ? 112 : 100), off: (_date, weeksAgo) => weeksAgo > 13 && weeksAgo <= 18 });
    // Not "down 10%": the lighter weights since the break are compared with each other.
    expect(fresh.kind).toBe("flat");
    expect(Math.abs(fresh.change)).toBeLessThan(2);
    expect(fresh.since > addDays(MONDAY, -7 * 14)).toBe(true);
  });

  it("takes the weeks looked at a week further back for a light week", () => {
    // The climb stopped eight weeks ago: six weeks hold none of it, seven still do.
    const at = stoppedAt(8);
    expect(read({ at }).kind).toBe("flat");
    expect(read({ at, light: (weeksAgo) => weeksAgo === 3 }).kind).toBe("up");
  });

  it("neither hides nor makes a stall with a light week's low numbers", () => {
    const light = (weeksAgo: number) => weeksAgo === 3;
    const flat = read({ at: stoppedAt(16), light });
    expect(flat.kind).toBe("flat");
    expect(Math.abs(flat.change)).toBeLessThan(1);
    expect(read({ at: climbing(1), light }).kind).toBe("up");
  });

  it("holds rather than flags on a cut", () => {
    const cut: DietPhase[] = [{ kind: "cut", from: "2026-08-03", to: TODAY }];
    const level = read({ at: stoppedAt(12) }, cut);
    expect(level.kind).toBe("holding");
    expect(readText(level)).toBe("Holding on your cut");
    expect(detailText(level)).toBe("Keeping your strength is the goal while you lose weight.");
    expect(rowText(level)).toMatch(/^no change since /);
    const down = read({ at: slipping(10) }, cut);
    expect(down.kind).toBe("holding");
    expect(readText(down)).toMatch(/^Down \d% on your cut$/);
    expect(detailText(down)).toBe("A small drop is normal while you lose weight.");
    expect(rowText(down)).toMatch(/^down \d% since /);
  });

  it("holds on a cut that started after months at the same weight, and speaks of the cut alone", () => {
    const from = addDays(TODAY, -8 * 7);
    const cut: DietPhase[] = [{ kind: "cut", from, to: TODAY }];
    const level = read({ at: () => 100 }, cut);
    expect(level.kind).toBe("holding");
    expect(level.dropped).toBe(false);
    expect(diffDays(from, level.since)).toBeGreaterThanOrEqual(-7);
    expect(level.weeks).toBeLessThanOrEqual(9);
    const down = read({ at: (weeksAgo) => (weeksAgo > 7 ? 100 : 100 - 0.8 * (8 - weeksAgo)) }, cut);
    expect(down.kind).toBe("holding");
    expect(readText(down)).toMatch(/^Down [4-6]% on your cut$/);
  });

  it("still holds after a long cut until six weeks have gone since, then counts flat from its end", () => {
    const cutOver = (weeks: number): DietPhase[] => [{ kind: "cut", from: addDays(TODAY, -7 * (weeks + 16)), to: addDays(TODAY, -7 * weeks) }];
    const held = (weeks: number) => read({ at: stoppedAt(16 + Math.round(weeks)) }, cutOver(weeks));
    expect(readText(held(2))).toBe("Holding on your cut");
    expect(readText(held(4))).toBe("Holding on your cut");
    const flat = held(7);
    expect(flat.kind).toBe("flat");
    expect(flat.weeks).toBe(7);
    expect(flat.workouts).toBeLessThanOrEqual(15);
    // What was lost on the cut is the cut's too.
    const lost = read({ at: (weeksAgo) => 100 - (6 / 16) * (20 - Math.min(20, Math.max(4, weeksAgo))) }, cutOver(4));
    expect(readText(lost)).toMatch(/^Down [4-6]% on your cut$/);
  });

  it("is moving up when it has climbed since the cut began", () => {
    // Down 12% just before the cut, and climbing since it began five weeks ago: six weeks ago isn't lower yet, its start is.
    const cut: DietPhase[] = [{ kind: "cut", from: addDays(TODAY, -5 * 7), to: TODAY }];
    const up = read({ at: (weeksAgo) => (weeksAgo > 9 ? 100 : weeksAgo > 5 ? 100 - 3 * (10 - weeksAgo) : 88 + 1.5 * (5 - weeksAgo)) }, cut);
    expect(up.kind).toBe("up");
    expect(up.weeks).toBe(5);
    expect(rowText(up)).toBe("+1% in 5 weeks");
  });

  it("flags as usual when the cut is only the last little of that time", () => {
    expect(read({ at: stoppedAt(12) }, [{ kind: "cut", from: "2026-12-01", to: TODAY }]).kind).toBe("flat");
    expect(read({ at: slipping(10) }, [{ kind: "bulk", from: "2026-08-03", to: TODAY }]).kind).toBe("slip");
  });
});

describe("a lift answered about", () => {
  const stopped = () => answer([{ id: "bench", at: stoppedAt(12) }]);

  it("isn't flagged once it's quiet, nor is a muscle flagged only because of it", () => {
    const reads = readAll(stopped(), undefined, new Set(["bench"]));
    expect(reads.lifts.bench.kind).toBe("quiet");
    expect([readText(reads.lifts.bench), rowText(reads.lifts.bench)]).toEqual(["", ""]);
    expect(reads.muscles.chest).toBeUndefined();
    expect(liftGroups(["bench"], () => reads.lifts.bench.kind).map((group) => group.title)).toEqual(["Quiet for now"]);
  });

  it("says under the sheet's verdict what the line did since, and since a day", () => {
    const flat = readAll(stopped()).lifts.bench;
    expect(sinceText(flat)).toMatch(/^(No change|[+−][\d.]+%) since \d+ \w+ · \d+ workouts$/);
    expect(changeSince(answer([{ id: "bench", at: climbing(1) }]), "bench", addDays(TODAY, -28))).toBeGreaterThan(1);
    expect(Math.abs(changeSince(stopped(), "bench", addDays(TODAY, -28))!)).toBeLessThan(1);
    // Against the last day before it began; begun before the first day there is, against that one.
    const jumped = answer([{ id: "bench", at: (weeksAgo) => (weeksAgo > 3 ? 100 : 105) }]);
    expect(changeSince(jumped, "bench", addDays(MONDAY, -21))).toBeGreaterThan(changeSince(jumped, "bench", addDays(MONDAY, -14))!);
    expect(changeSince(stopped(), "bench", "2020-01-01")).not.toBeNull();
    expect(changeSince(stopped(), "squat", TODAY)).toBeNull();
    // Not done since it began.
    expect(changeSince(stopped(), "bench", addDays(TODAY, 1))).toBeNull();
    expect(sinceText({ ...flat, kind: "back", since: "2026-12-07", workouts: 5 })).toBe("Since 7 Dec · 5 workouts");
  });
});

describe("what a muscle's line says", () => {
  it("is flat when a lift mainly for it is", () => {
    const reads = readAll(answer([
      { id: "bench", at: stoppedAt(12), main: ["chest"], helping: ["triceps"] },
      { id: "squat", at: climbing(1), main: ["quadriceps"] },
    ]));
    expect(reads.muscles.chest.kind).toBe("flat");
    expect(reads.muscles.quadriceps).toBeUndefined();
    // Triceps have no lift of their own here, so nothing is read for them.
    expect(reads.muscles.triceps).toBeUndefined();
  });

  it("isn't flat when its own lift isn't, whatever a helping lift does", () => {
    const reads = readAll(answer([
      { id: "press", at: climbing(0.3), main: ["shoulders"] },
      { id: "bench", at: slipping(10, 0.6), main: ["chest"], helping: ["shoulders"] },
    ]));
    expect(reads.lifts.press.kind).toBe("up");
    expect(reads.muscles.shoulders).toBeUndefined();
  });

  it("is stuck with its own lifts, one flat and one going down", () => {
    const reads = readAll(answer([
      { id: "bench", at: stoppedAt(12), main: ["chest"] },
      { id: "fly", at: slipping(10, 0.7), main: ["chest"] },
    ]));
    expect(reads.lifts.bench.kind).toBe("flat");
    expect(reads.lifts.fly.kind).toBe("slip");
    expect(["flat", "slip"]).toContain(reads.muscles.chest.kind);
  });

  it("has nothing to read with no lifts done often enough", () => {
    expect(readAll(answer([]))).toEqual({ lifts: {}, muscles: {} });
    expect(readAll(answer([{ id: "bench", at: () => 100, off: (_date, weeksAgo) => weeksAgo > 0, days: [0, 1, 2] }]))).toEqual({ lifts: {}, muscles: {} });
  });
});

describe("the words", () => {
  it("names the first stuck lift of a workout, one going down before a flat one", () => {
    const lifts = { bench: stuck({ kind: "flat" }), row: stuck({ kind: "slip", change: -5 }), squat: stuck({ kind: "flat" }) };
    expect(stuckIn(["squat", "bench"], lifts)?.id).toBe("squat");
    expect(stuckIn(["squat", "bench", "row"], lifts)?.id).toBe("row");
    expect(stuckIn(["curl"], lifts)).toBeNull();
    expect(nextText("Bench Press", lifts.bench)).toBe("Bench Press flat for about 6 weeks");
    expect(nextText("Row", lifts.row)).toBe("Row down 5% in 6 weeks");
    expect(shortText(lifts.bench)).toBe("flat 6 weeks");
    expect(shortText(lifts.row)).toBe("down 5%");
    expect(readText(stuck({ kind: "slip", change: -3, weeks: 1 }))).toBe("Down 3% in 1 week");
  });

  it("says beside the map how many muscles are stuck, and each of them to a screen reader", () => {
    const muscles = { chest: stuck({ kind: "flat" }), triceps: stuck({ kind: "slip", change: -5 }), lats: stuck({ kind: "flat" }) };
    expect(mapNote(["chest"], muscles)).toBe("Chest flat 6 weeks");
    expect(mapNote(["chest", "triceps", "lats"], muscles)).toBe("Chest flat 6 weeks, and 2 more");
    expect(mapNote([], muscles)).toBe("");
    expect(mapWords(["chest", "triceps"], muscles)).toBe("Chest flat 6 weeks, Triceps down 5%");
  });

  it("groups the lifts with the ones to look at first, leaving out an empty group", () => {
    const rows: { id: string; kind: Kind }[] = [{ id: "a", kind: "up" }, { id: "b", kind: "few" }, { id: "c", kind: "slip" }, { id: "d", kind: "up" }];
    expect(liftGroups(rows, (row) => row.kind).map((group) => [group.title, group.rows.map((row) => row.id)])).toEqual([
      ["Going down", ["c"]], ["Moving up", ["a", "d"]], ["Too early to say", ["b"]],
    ]);
  });

  it("explains itself with the numbers it uses", () => {
    expect(plateauInfo()).toBe(
      "A lift is flat when its line rose less than 1% over 6 weeks of training, twice in a row a week apart. Light weeks are left out. Each day's best set counts, as kg × (1 + (reps + reps in reserve) / 30).",
    );
  });
});
