import { describe, expect, it } from "vitest";
import type { DietPhase, LiftPoint, RecapDay, RecapMonth, RecapResponse, TrainingNumbersResponse } from "../src/api";
import { addDays, addMonths, diffDays, range } from "../src/lib/dates";
import { foodCell, monthTitle, offeredOn, recapInfo, recapWords, shapeLabel, weightPoints } from "../src/lib/monthRecap";

const MONTH = "2026-12";
const FROM = `${MONTH}-01`;
const TO = "2026-12-31";
const TODAY = "2027-01-02";
const dec = (day: number) => addDays(FROM, day - 1);

const EMPTY: Omit<RecapMonth, "month"> = { foodDays: 0, kcal: null, protein: null, targetKcal: null, targetProtein: null, weighIns: 0, weight: null, workouts: 0, sets: 0, records: 0, break: null };
const trained = (workouts: number) => ({ workouts, sets: workouts * 15, records: 3 });
const fed = (kcal: number, protein = 150) => ({ foodDays: 26, kcal, protein, targetKcal: 2000, targetProtein: 160 });
const weighed = (kg: number, on: string, weighIns = 12) => ({ weighIns, weight: { kg, on } });

interface Month {
  now?: Partial<RecapMonth>;
  before?: Partial<RecapMonth>;
  change?: Partial<NonNullable<RecapResponse["weightChange"]>> | null;
  phases?: DietPhase[];
  day?: (day: number) => Partial<RecapDay>;
  trendBefore?: number | null;
}
/** December, with nothing logged but what's given. */
const december = ({ now = {}, before = {}, change = null, phases = [], day = () => ({}), trendBefore = null }: Month): RecapResponse => ({
  month: MONTH, from: FROM, to: TO, trendBefore, phases, available: [MONTH],
  days: range(FROM, TO).map((date, index) => ({ date, trendKg: null, measured: false, kcal: null, protein: null, targetKcal: 2000, targetProtein: 160, workouts: 0, ...day(index + 1) })),
  months: [-5, -4, -3, -2, -1, 0].map((back) => ({ ...EMPTY, month: addMonths(MONTH, back), ...(back === -1 ? before : back === 0 ? now : {}) })),
  weightChange: change && { kg: -1.6, from: "2026-11-30", to: TO, kgPerWeek: -0.36, aimKgPerWeek: -0.5, ...change },
});
const CUT: DietPhase[] = [{ kind: "cut", from: FROM, to: TO }];
const LIGHTER: Month = { now: weighed(78.4, TO), before: weighed(80, "2026-11-30"), change: {}, phases: CUT };

/** One lift done every third day from October to the day before `until`, at an est. max that depends on the date. */
function training(lifts: Record<string, (date: string) => number>, { from = "2026-10-01", until = "2027-01-20", off = (_: string): boolean => false, light = (_: string): boolean => false } = {}): TrainingNumbersResponse {
  const dates = range(from, addDays(until, -1)).filter((date, index) => index % 3 === 0 && !off(date));
  return {
    range: "all", from, to: until, earliest: from, plan: null, weeks: [], run: { kind: "free", weeks: 0, pauses: 0, thisWeekDone: 0, thisWeekNeeded: 0 },
    lifts: Object.entries(lifts).map(([exerciseId, at]) => ({ exerciseId, bodyWeight: false, points: dates.map((date): LiftPoint => ({ date, value: at(date), likely: 2, kg: 80, reps: 8, rir: 2, bodyKg: null, ...(light(date) && { light: true }) })) })),
    names: { bench: "Bench press", squat: "Squat", row: "Row", curl: "Curl" }, bigThree: [], picks: [], sex: null, relative: [], vo2: [],
    muscles: Object.fromEntries(Object.keys(lifts).map((id) => [id, { main: ["chest"], helping: [] }])), phases: [],
  } as TrainingNumbersResponse;
}
const flat = () => 100;
/** Climbing at the same pace since October, 8 kg by the end of December's 31 days. */
const climbing = (date: string) => 100 + (8 * diffDays(date, FROM)) / 31;
/** 100 kg up to the end of November, then `by` more over December. */
const movesBy = (by: number) => (date: string) => (date < FROM ? 100 : 100 + (by * Math.min(31, range(FROM, date).length)) / 31);

const words = (month: Month, numbers: TrainingNumbersResponse | null = null) => recapWords(december(month), numbers, "kg", TODAY);
const headline = (month: Month, numbers: TrainingNumbersResponse | null = null) => words(month, numbers).headline;
const row = (month: Month, key: string, numbers: TrainingNumbersResponse | null = null) => words(month, numbers).rows.find((item) => item.key === key);

describe("the month in a sentence", () => {
  it("says how the weight went and whether strength came along", () => {
    const month = { ...LIGHTER, now: { ...LIGHTER.now, ...trained(12) } };
    expect(headline(month, training({ bench: movesBy(8) }))).toMatch(/^1\.6 kg lighter, \d% stronger$/);
    expect(headline(month, training({ bench: movesBy(-8) }))).toMatch(/^1\.6 kg lighter and \d% weaker$/);
    expect(headline(month, training({ bench: flat }))).toBe("1.6 kg lighter, strength held");
    expect(headline({ ...month, before: weighed(77.2, "2026-11-30"), change: { kg: 1.2 } }, training({ bench: movesBy(8) }))).toMatch(/^1\.2 kg heavier and \d% stronger$/);
    expect(headline({ ...month, change: { kg: -0.2 } }, training({ bench: movesBy(8) }))).toMatch(/^Weight steady, \d% stronger$/);
  });

  it("leads with a break, as it explains the rest", () => {
    const off = { from: "2026-11-13", to: dec(9), days: 27 };
    expect(headline({ ...LIGHTER, now: { ...LIGHTER.now, ...trained(9), break: { ...off, before: 0, after: 9 } } }, training({ bench: movesBy(8) }))).toBe("A 27-day break, then 9 workouts");
    expect(headline({ now: { ...trained(5), break: { from: dec(14), to: TO, days: 18, before: 5, after: 0 } } })).toBe("5 workouts, then 18 days off");
  });

  it("says no workouts for a month off, and nothing of training once it's long over", () => {
    const off = { break: { from: "2026-11-20", to: TO, days: 42, before: 0, after: 0 } };
    expect(headline({ ...LIGHTER, now: { ...LIGHTER.now, ...off }, before: { ...LIGHTER.before, ...trained(6) } })).toBe("1.6 kg lighter, no workouts");
    const longOver = words({ ...LIGHTER, now: { ...LIGHTER.now, ...fed(2012), ...off } });
    expect(longOver.headline).toBe("1.6 kg lighter on 2,010 kcal a day");
    expect(longOver.rows.map((item) => item.key)).toEqual(["weight", "kcal", "protein"]);
    expect(longOver.look).toBeNull();
  });

  it("dates a change that isn't from month end to month end", () => {
    expect(headline({ ...LIGHTER, change: { from: "2026-11-15" } })).toBe("1.6 kg lighter since 15 Nov");
    expect(headline({ ...LIGHTER, change: { from: dec(9), to: dec(26) } })).toBe("1.6 kg lighter from the 9th to the 26th");
    expect(headline({ ...LIGHTER, change: { from: "2026-11-15", to: dec(19) } })).toBe("1.6 kg lighter from 15 Nov to 19 Dec");
    expect(headline({ ...LIGHTER, change: { to: dec(19) } })).toBe("1.6 kg lighter by the 19th");
  });

  it("dates a change that starts early in the month when the month before has a weight it isn't from", () => {
    const from = { change: { from: dec(4) } };
    expect(headline({ ...LIGHTER, ...from, before: weighed(82, "2026-11-02") })).toBe("1.6 kg lighter since 4 Dec");
    expect(headline({ ...LIGHTER, ...from, before: {} })).toBe("1.6 kg lighter");
    const october = december({ ...LIGHTER, ...from, before: {} });
    october.months.at(-3)!.weight = { kg: 82, on: "2026-10-31" };
    expect(recapWords(october, null, "kg", TODAY).headline).toBe("1.6 kg lighter since 4 Dec");
  });

  it("says the change the picture's two ends make when it starts in the month", () => {
    const month: Month = { now: weighed(78.44, TO), change: { kg: -1.62, from: FROM }, day: (day) => ({ trendKg: 80.06 - (1.62 * (day - 1)) / 30, measured: true }) };
    expect(shapeLabel(december(month), "kg")).toMatch(/^Weight 80\.1 kg to 78\.4 kg/);
    expect(headline(month)).toBe("1.7 kg lighter");
  });

  it("says the change the two numbers in the table make", () => {
    const month: Month = { ...LIGHTER, now: weighed(78.36, TO), before: weighed(80.04, "2026-11-30"), change: { kg: -1.68 } };
    expect(row(month, "weight")).toMatchObject({ before: "80.0", now: "78.4" });
    expect(headline(month)).toBe("1.6 kg lighter");
    expect(words(month).home).toBe("−1.6 kg");
  });

  it("makes do with what was logged", () => {
    expect(headline({ now: trained(12) }, training({ bench: movesBy(8) }))).toMatch(/^\d% stronger, 12 workouts$/);
    expect(headline({ now: trained(12) })).toBe("12 workouts");
    expect(headline({ now: fed(2104) })).toBe("2,100 kcal a day");
    expect(headline({ now: { ...trained(3), foodDays: 5, weighIns: 1 } })).toBe("3 workouts, food logged on 5 days, weighed once");
  });
});

describe("the line under it", () => {
  it("has the phase and its pace against the one it was set for", () => {
    expect(words(LIGHTER).sub).toBe("Cut all month · 0.36 kg a week, you aimed for 0.50");
    expect(words({ ...LIGHTER, change: { kg: 0.5, kgPerWeek: 0.12 } }).sub).toBe("Cut all month · up 0.12 kg a week, you aimed for 0.50 down");
    expect(words({ ...LIGHTER, phases: [{ kind: "maintain", from: FROM, to: TO }] }).sub).toBe("Maintenance all month");
    expect(words({ ...LIGHTER, phases: [], change: { aimKgPerWeek: null } }).sub).toBe("0.36 kg a week");
  });

  it("names the phase most of the month was in, with its days", () => {
    const phases: DietPhase[] = [{ kind: "maintain", from: FROM, to: dec(8) }, { kind: "cut", from: dec(9), to: TO }];
    expect(words({ ...LIGHTER, phases }).sub).toMatch(/^Cut from the 9th/);
    expect(words({ ...LIGHTER, phases: [{ kind: "cut", from: FROM, to: dec(20) }, { kind: "bulk", from: dec(21), to: TO }] }).sub).toMatch(/^Cut until the 20th/);
  });

  it("adds up a phase that stopped and went on", () => {
    const phases: DietPhase[] = [{ kind: "cut", from: FROM, to: dec(10) }, { kind: "maintain", from: dec(11), to: dec(21) }, { kind: "cut", from: dec(22), to: TO }];
    expect(words({ ...LIGHTER, phases }).sub).toBe("Cut for 20 of 31 days");
    expect(words({ ...LIGHTER, phases, now: { ...LIGHTER.now, weighIns: 2 } }).look).toMatchObject({ kind: "weigh" });
  });

  it("gives no pace for a phase that covers only some of the days it's over", () => {
    const phases: DietPhase[] = [{ kind: "maintain", from: FROM, to: dec(15) }, { kind: "cut", from: dec(16), to: TO }];
    expect(words({ ...LIGHTER, phases }).sub).toBe("Cut from the 16th");
    expect(words({ ...LIGHTER, phases, change: { from: dec(16) } }).sub).toBe("Cut from the 16th · 0.36 kg a week, you aimed for 0.50");
  });

  it("gives no pace over days before the month, as the phase isn't known to cover them", () => {
    expect(words({ ...LIGHTER, change: { from: "2026-11-15" } }).sub).toBe("Cut all month");
    expect(words({ ...LIGHTER, change: { from: "2026-11-30" } }).sub).toBe("Cut all month · 0.36 kg a week, you aimed for 0.50");
  });

  it("says why there is no pace", () => {
    expect(words({ phases: CUT }).sub).toBe("Cut all month · not weighed");
    expect(words({ now: weighed(80, dec(8), 2), phases: CUT }).sub).toBe("Cut all month · weighed twice, not enough for a change");
  });
});

describe("the numbers beside the month before", () => {
  it("has a row for what was logged in either month, and a dash for what isn't known", () => {
    const month: Month = { ...LIGHTER, now: { ...fed(2010, 151), ...trained(12) }, before: { ...weighed(80, "2026-11-30"), ...fed(2200) } };
    expect(words(month).rows.map((item) => item.key)).toEqual(["weight", "kcal", "protein", "strength", "workouts", "records"]);
    expect(row(month, "weight")).toMatchObject({ before: "80.0", now: "–" });
    expect(row(month, "kcal")).toMatchObject({ note: "a day, target 2,000", before: "2,200", now: "2,010" });
    expect(row(month, "strength")).toMatchObject({ before: "–", now: "–" });
    expect(row(month, "workouts")).toMatchObject({ before: "0", now: "12" });
    expect(words({ now: fed(2010) }).rows.map((item) => item.key)).toEqual(["kcal", "protein"]);
  });

  it("leaves a month with nothing logged empty rather than zero", () => {
    expect(row({ now: trained(12) }, "workouts")).toMatchObject({ values: [null, null, null, null, null, 12], before: "–" });
  });

  it("dates a weight that isn't the month's end", () => {
    expect(row(LIGHTER, "weight")!.note).toBe("kg, month end");
    expect(row({ ...LIGHTER, now: weighed(78.9, dec(19)) }, "weight")!.note).toBe("kg, on 30 Nov and 19 Dec");
    expect(row({ ...LIGHTER, before: weighed(80, "2026-11-05") }, "weight")!.note).toBe("kg, on 5 Nov and 31 Dec");
    expect(row({ now: weighed(78.9, dec(19)) }, "weight")!.note).toBe("kg, last on 19 Dec");
  });

  it("speaks pounds to someone who weighs in pounds", () => {
    const pounds = recapWords(december(LIGHTER), null, "lb", TODAY);
    expect(pounds.headline).toBe("3.6 lb lighter");
    expect(pounds.rows[0]).toMatchObject({ note: "lb, month end", before: "176.4", now: "172.8" });
  });
});

describe("strength in a month", () => {
  const month: Month = { now: trained(10), before: trained(10) };

  it("is what the line moved from the month before's last day to its own", () => {
    expect(row(month, "strength", training({ bench: climbing }))!.now).toMatch(/^\+[678]%$/);
    expect(row(month, "strength", training({ bench: flat }))!.now).toBe("0%");
  });

  it("reads the same however long after it's opened", () => {
    const later = (date: string) => (date > TO ? 160 : movesBy(8)(date));
    expect(words(month, training({ bench: later }))).toEqual(words(month, training({ bench: movesBy(8) }, { until: "2027-01-01" })));
  });

  it("isn't compared over a break, with few workouts or in the first month", () => {
    const numbers = training({ bench: movesBy(8) });
    expect(row({ ...month, now: { ...trained(9), break: { from: "2026-11-20", to: dec(9), days: 20, before: 0, after: 9 } } }, "strength", numbers)!.now).toBe("–");
    expect(row({ ...month, now: trained(3) }, "strength", numbers)!.now).toBe("–");
    expect(row(month, "strength", training({ bench: movesBy(8) }, { from: dec(2) }))!.now).toBe("–");
  });

  it("isn't compared when the lifts stop two weeks before the month's end and runs fill the rest", () => {
    const month: Month = { ...LIGHTER, now: { ...LIGHTER.now, ...trained(12) } };
    const until = (day: number) => training({ bench: movesBy(16) }, { off: (date) => date > dec(day) && date <= TO });
    expect(headline(month, until(15))).toBe("1.6 kg lighter, 12 workouts");
    expect(words(month, until(15)).lifts).toEqual([]);
    expect(headline(month, until(21))).toMatch(/^1\.6 kg lighter, \d+% stronger$/);
  });

  it("isn't compared over two weeks without lifts that no month counts as its break", () => {
    // Lifted on 21 November and next on 6 December: 14 days between, 5 of them in December.
    const over = training({ bench: movesBy(-8) }, { off: (date) => date > "2026-11-21" && date < dec(6) });
    expect(row(month, "strength", over)!.now).toBe("–");
    expect(words(month, over)).toMatchObject({ headline: "10 workouts", lifts: [] });
    const shorter = training({ bench: movesBy(-8) }, { off: (date) => date > "2026-11-24" && date < dec(6) });
    expect(row(month, "strength", shorter)!.now).toMatch(/^−\d%$/);
  });
});

describe("lifts that moved", () => {
  const month: Month = { now: trained(10), before: trained(10) };

  it("lists the three that moved most, either way, and none that held", () => {
    const { lifts, liftsHint } = words(month, training({ bench: movesBy(6), squat: movesBy(12), row: movesBy(-9), curl: movesBy(4), dip: flat }));
    expect(lifts.map((lift) => lift.id)).toEqual(["squat", "bench", "curl"]);
    expect(lifts[0]).toMatchObject({ name: "Squat", from: "100.0", up: true });
    expect(liftsHint).toBe("best est. max, Nov to Dec");
    // Its best was its first in December, so it's compared with November from there.
    expect(words(month, training({ row: (date) => (date < FROM ? 100 : 91) })).lifts).toEqual([{ id: "row", name: "Row", from: "100.0", to: "91.0", change: "−9%", up: false }]);
    expect(words(month, training({ dip: flat })).lifts).toEqual([]);
  });

  it("compares with the first time in the month training started", () => {
    const { lifts, liftsHint } = words({ now: trained(10) }, training({ bench: movesBy(10) }, { from: dec(2) }));
    expect(lifts).toHaveLength(1);
    expect(liftsHint).toBe("est. max, first time to best");
  });

  it("leaves light days out, as the Strength line does", () => {
    const light = (date: string) => date >= FROM && date <= dec(8);
    const numbers = training({ bench: (date) => (light(date) ? 80 : date < FROM ? 100 : 106), row: (date) => (light(date) ? 80 : 100) }, { light });
    expect(words(month, numbers).lifts).toMatchObject([{ id: "bench", from: "100.0", to: "106.0" }]);
    const dropped = training({ curl: (date) => (light(date) ? 80 : 100) }, { light, until: dec(9) });
    expect(words(month, dropped).lifts).toEqual([]);
  });

  it("needs as many workouts as strength does", () => {
    expect(words({ ...month, now: trained(3) }, training({ bench: movesBy(10) })).lifts).toEqual([]);
  });

  it("leaves them out of a month with a break", () => {
    expect(words({ ...month, now: { ...trained(9), break: { from: "2026-11-20", to: dec(9), days: 20, before: 0, after: 9 } } }, training({ bench: movesBy(10) })).lifts).toEqual([]);
  });
});

describe("one thing worth a look", () => {
  const weekend = (day: number) => (["2026-12-05", "2026-12-06", "2026-12-12", "2026-12-13", "2026-12-19", "2026-12-20", "2026-12-26", "2026-12-27"].includes(dec(day)));
  const heavyWeekends: Month = { ...LIGHTER, now: { ...weighed(78.4, TO), ...fed(2010) }, day: (day) => ({ kcal: weekend(day) ? 2400 : 1900, protein: 150 }) };

  it("puts a break first, then the scale on a cut, then the food", () => {
    const back = { ...trained(9), break: { from: "2026-11-20", to: dec(9), days: 20, before: 0, after: 9 } };
    expect(words({ ...heavyWeekends, now: { ...heavyWeekends.now, weighIns: 2, ...back } }).look).toMatchObject({ kind: "strength", text: "Strength counts again from January" });
    expect(words({ ...heavyWeekends, now: { ...heavyWeekends.now, weighIns: 2 } }).look).toMatchObject({ kind: "weigh", text: "Weighed twice in December" });
    expect(words(heavyWeekends).look).toEqual({ kind: "food", text: "Weekends ran 500 kcal over weekdays", sub: "Without that, about 1,900 a day" });
  });

  it("doesn't ask for weigh-ins or lighter weekends outside a cut", () => {
    const upkeep: Month = { ...heavyWeekends, phases: [{ kind: "maintain", from: FROM, to: TO }] };
    expect(words({ ...upkeep, now: { ...upkeep.now, weighIns: 0, weight: null } }).look).toBeNull();
    expect(words(upkeep).look).toBeNull();
  });

  it("compares protein on rest days with training days once both have a few", () => {
    const days = (every: number): Month => ({ now: { ...fed(2010), ...trained(10) }, day: (day) => ({ kcal: 2000, protein: day % every ? 130 : 165, workouts: day % every ? 0 : 1 }) });
    expect(words(days(3)).look).toEqual({ kind: "food", text: "Protein ran 35 g lower on rest days", sub: "130 g against 160" });
    expect(words(days(10)).look).toBeNull();
  });

  it("leaves food alone that was within its target anyway", () => {
    const plenty: Month = { now: { ...fed(2010), ...trained(10) }, day: (day) => ({ kcal: 2000, protein: day % 3 ? 172 : 200, workouts: day % 3 ? 0 : 1 }) };
    expect(words(plenty).look).toBeNull();
    expect(words({ ...heavyWeekends, day: (day) => ({ kcal: weekend(day) ? 1950 : 1650, protein: 150 }) }).look).toBeNull();
  });
});

describe("Home's card", () => {
  it("says the change, strength and workouts, and is left out with too little logged", () => {
    expect(words({ ...LIGHTER, now: { ...LIGHTER.now, ...trained(12) } }, training({ bench: movesBy(8) })).home).toMatch(/^−1\.6 kg, strength \+\d%, 12 workouts$/);
    expect(words({ ...LIGHTER, now: { ...LIGHTER.now, ...trained(12) } }, training({ bench: flat })).home).toBe("−1.6 kg, strength held, 12 workouts");
    expect(words({ now: fed(2012) }).home).toBe("2,010 kcal a day");
    expect(words({ now: { ...trained(3), foodDays: 5, weighIns: 1 } }).home).toBeNull();
  });

  it("says the same as the headline with too few workouts to count", () => {
    const month: Month = { now: { ...fed(2104), ...trained(2) } };
    expect([words(month).home, words(month).headline]).toEqual(["2,100 kcal a day", "2,100 kcal a day"]);
  });

  it("stays on one line: dates take the workouts' place", () => {
    const month: Month = { ...LIGHTER, now: { ...LIGHTER.now, ...trained(12) }, change: { from: "2026-11-15" } };
    expect(words(month, training({ bench: flat })).home).toBe("−1.6 kg since 15 Nov, strength held");
    expect(words({ ...month, change: { from: "2026-11-15", to: dec(19) } }, training({ bench: flat })).home).toBe("−1.6 kg from 15 Nov to 19 Dec");
    expect(words({ ...month, change: { kg: -0.2 } }, training({ bench: flat })).home).toBe("Weight steady, strength held");
  });

  it("is offered in the month's first week", () => {
    expect([1, 7, 8].map((day) => offeredOn(addDays("2027-01-01", day - 1)))).toEqual([true, true, false]);
  });

  it("names a month with its year only once it's a year back", () => {
    expect(monthTitle("2026-12", TODAY)).toBe("December");
    expect(monthTitle("2026-02", TODAY)).toBe("February");
    expect(monthTitle("2026-01", TODAY)).toBe("January 2026");
    expect(recapWords(december({}), null, "kg", "2028-03-05").name).toBe("December 2026");
  });
});

describe("the month's picture", () => {
  it("runs the weight from where the month before ended to the last day it's known", () => {
    const answer = december({ ...LIGHTER, trendBefore: 80, day: (day) => (day <= 3 ? { trendKg: 80 - day / 10, measured: true } : {}) });
    expect(weightPoints(answer).map((point) => point.day)).toEqual([0, 1, 2, 3]);
    expect(weightPoints(december({ trendBefore: 80 }))).toEqual([]);
  });

  it("shades a food day by how near its target it was", () => {
    const [day] = december({}).days;
    expect([null, 1790, 1800, 2200, 2210].map((kcal) => foodCell({ ...day, kcal }))).toEqual(["none", "off", "near", "near", "off"]);
    expect(foodCell({ ...day, kcal: 5000, targetKcal: null })).toBe("near");
  });

  it("says what it shows", () => {
    const answer = december({ ...LIGHTER, now: { ...LIGHTER.now, ...trained(1), foodDays: 2 }, trendBefore: 80, day: (day) => ({ trendKg: 80 - day * 0.05, measured: true, kcal: day === 1 ? 2000 : day === 2 ? 2600 : null }) });
    expect(shapeLabel(answer, "kg")).toBe("Weight 80.0 kg to 78.5 kg, 1 workout, food logged on 2 days, 1 within 10% of the target");
    expect(shapeLabel(december({}), "kg")).toBe("Not weighed");
  });
});

it("explains itself with the numbers it uses", () => {
  expect(recapInfo()).toContain("over 14 days or more without lifts, or with fewer than 4 workouts");
});
