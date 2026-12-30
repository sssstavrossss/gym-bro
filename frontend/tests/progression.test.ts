import { describe, expect, it } from "vitest";
import { adviceIcon, awayText, defaultRange, loadStep, loadTargetOf, moreLine, perSet, rangeFor, suggestLoad, suggestMore, suggestionLine, type CountedSet, type EaseFrom, type LoadTarget, type LoggedSet } from "../src/lib/progression";

const set = (kg: number | null, reps: number | null, rir: number | null = null, type: LoggedSet["type"] = "working"): LoggedSet => ({ type, kg, reps, rir });
const range: LoadTarget = { repMin: 6, repMax: 10, rir: 2, easing: false };

describe("load steps", () => {
  it("steps by the kit's smallest change, and not at all for body weight", () => {
    expect(loadStep("barbell")).toBe(2.5);
    expect(loadStep("dumbbell")).toBe(2);
    expect(loadStep("kettlebell")).toBe(4);
    expect(loadStep("ez-bar")).toBe(2.5);
    expect(loadStep("bodyweight")).toBeNull();
    expect(loadStep(null)).toBeNull();
  });

  it("aims compounds at 6–10 reps and isolation at 10–15", () => {
    expect(defaultRange("compound")).toEqual({ repMin: 6, repMax: 10 });
    expect(defaultRange("isolation")).toEqual({ repMin: 10, repMax: 15 });
    expect(defaultRange(null)).toEqual({ repMin: 10, repMax: 15 });
  });

  it("takes the plan's range and effort, else the default with any effort; nothing for holds or other measures", () => {
    const target = { repMin: 8, repMax: 12, seconds: null, rir: 3, easing: true };
    expect(loadTargetOf(target, "weight_reps", "compound")).toEqual({ repMin: 8, repMax: 12, rir: 3, easing: true });
    expect(loadTargetOf({ ...target, rir: 4, easing: false, lighter: true }, "weight_reps", "compound")).toEqual({ repMin: 8, repMax: 12, rir: 4, easing: false, lighter: true });
    expect(loadTargetOf(null, "weight_reps", "compound")).toEqual({ repMin: 6, repMax: 10, rir: null, easing: false });
    expect(loadTargetOf({ ...target, repMin: null, repMax: null, seconds: 45 }, "weight_reps", null)).toBeNull();
    expect(loadTargetOf(null, "reps", "compound")).toBeNull();
  });

  it("settles a free workout's range on the reps done, with the usual one when they fit", () => {
    expect(rangeFor(8, { repMin: 6, repMax: 10 })).toEqual({ repMin: 6, repMax: 10 });
    expect(rangeFor(12, { repMin: 6, repMax: 10 })).toEqual({ repMin: 10, repMax: 15 });
    expect(rangeFor(8, { repMin: 10, repMax: 15 })).toEqual({ repMin: 6, repMax: 10 });
    // A top that is the next range's bottom stays in the lower one, so reaching it steps the weight up.
    expect(rangeFor(15, { repMin: 6, repMax: 10 })).toEqual({ repMin: 10, repMax: 15 });
    expect(rangeFor(1, { repMin: 6, repMax: 10 })).toEqual({ repMin: 3, repMax: 6 });
    expect(rangeFor(40, { repMin: 6, repMax: 10 })).toEqual({ repMin: 20, repMax: 30 });
  });

  it("in a free workout takes the plan's range for the exercise, else the middle set's reps last time", () => {
    const legPress = [set(80, 12, 2), set(80, 12, 2), set(80, 11, 2)];
    expect(loadTargetOf(null, "weight_reps", "compound", legPress)).toEqual({ repMin: 10, repMax: 15, rir: null, easing: false });
    // One set over the top of the usual range doesn't move it: the middle set decides.
    expect(loadTargetOf(null, "weight_reps", "compound", [set(80, 12), set(80, 10), set(80, 9)])).toMatchObject({ repMin: 6, repMax: 10 });
    expect(loadTargetOf(null, "weight_reps", "compound", legPress, { repMin: 8, repMax: 12 })).toEqual({ repMin: 8, repMax: 12, rir: null, easing: false });
    // A plan's fixed reps (a circuit's 20 wall balls) isn't a range to progress in.
    expect(loadTargetOf(null, "weight_reps", "compound", legPress, { repMin: 20, repMax: 20 })).toMatchObject({ repMin: 10, repMax: 15 });
    expect(loadTargetOf(null, "weight_reps", "isolation", [set(null, 12)])).toMatchObject({ repMin: 10, repMax: 15 });
  });
});

describe("load suggestions", () => {
  it("steps up once every set reaches the top of the range, with reps worked out for the new weight", () => {
    const up = suggestLoad([set(40, 8, null, "warmup"), set(60, 10, 2), set(60, 10, 3), set(60, 11, 2)], null, range, "barbell");
    expect(up).toEqual({ kind: "up", kg: 62.5, change: 2.5, reps: [8, 9, 9], more: false, lastKg: 60 });
    expect(suggestionLine(up!, range)).toBe("Try 62.5 kg for 8, 9, 9 reps, up 2.5: every set reached 10 last time");
    // 80 × 12 with 2 in reserve, in a plan's 6–10: 82.5 kg for about 10, not the bottom of the range.
    const legPress = suggestLoad([set(80, 12, 2), set(80, 12, 2), set(80, 12, 2)], null, range, "machine");
    expect(legPress).toMatchObject({ kind: "up", kg: 82.5, reps: [10, 10, 10] });
    expect(suggestionLine(legPress!, range)).toBe("Try 82.5 kg for 10 reps a set, up 2.5: every set reached 10 last time");
    // Never under the bottom of the range.
    expect(suggestLoad([set(20, 10, 2)], null, range, "cable")!.reps).toEqual([7]);
    expect(suggestLoad([set(10, 10, 2)], null, range, "dumbbell")).toMatchObject({ kg: 12, reps: [6] });
  });

  it("steps up two when every set had 2 more in reserve than the target, if that stays within 10%", () => {
    expect(suggestLoad([set(100, 10, 4), set(100, 10, 5)], null, range, "barbell")).toMatchObject({ kind: "up", kg: 105, change: 5 });
    expect(suggestLoad([set(100, 10, 4), set(100, 10, 3)], null, range, "barbell")).toMatchObject({ kg: 102.5 });
    expect(suggestLoad([set(100, 10, 4), set(100, 10, null)], null, range, "barbell")).toMatchObject({ kg: 102.5 });
    expect(suggestLoad([set(40, 10, 4)], null, range, "barbell")).toMatchObject({ kg: 42.5 });
    expect(suggestLoad([set(100, 10, 4)], null, { ...range, easing: true }, "barbell")).toMatchObject({ kg: 101.25 });
    // A free workout counts 4 in reserve as room to spare.
    const free = { ...range, rir: null };
    expect(suggestLoad([set(100, 10, 4)], null, free, "barbell")).toMatchObject({ kg: 105 });
    expect(suggestLoad([set(100, 10, 3)], null, free, "barbell")).toMatchObject({ kg: 102.5 });
  });

  it("holds and asks for a rep more on each set under the top, unless it was all-out", () => {
    const short = suggestLoad([set(60, 10), set(60, 9), set(60, 8)], null, range, "barbell");
    expect(short).toEqual({ kind: "hold", kg: 60, change: 0, reps: [10, 10, 9], more: true, lastKg: 60 });
    expect(suggestionLine(short!, range)).toBe("Stay at 60 kg and aim for 10, 10, 9 reps");
    expect(suggestLoad([set(60, 8), set(60, 8)], null, range, "barbell")!.reps).toEqual([9, 9]);
    const allOut = suggestLoad([set(60, 10, 2), set(60, 8, 0)], null, range, "barbell");
    expect(allOut).toMatchObject({ kind: "hold", reps: [10, 8], more: false });
    expect(suggestionLine(allOut!, range)).toBe("Stay at 60 kg until every set reaches 10");
    // Got to the top harder than the target: hold, and that set stays at the top.
    expect(suggestLoad([set(60, 10, 2), set(60, 10, 1)], null, range, "barbell")).toMatchObject({ kind: "hold", reps: [10, 10], more: false });
  });

  it("takes a tighter target into the reps: a week closer to failure asks for more than one", () => {
    expect(suggestLoad([set(60, 7, 3), set(60, 7, 3)], null, { ...range, rir: 1 }, "barbell")!.reps).toEqual([9, 9]);
  });

  it("takes any effort in a free workout, and a set with no RIR counts as on target", () => {
    expect(suggestLoad([set(60, 10, 0)], null, { ...range, rir: null }, "barbell")!.kind).toBe("up");
    expect(suggestLoad([set(60, 10, null)], null, range, "barbell")!.kind).toBe("up");
  });

  it("judges the weight of the best set by estimated max, so a heavy single or a failed top set doesn't set it", () => {
    const sets = [set(100, 3, null, "warmup"), set(80, 10), set(70, 12), set(50, 20, null, "drop")];
    expect(suggestLoad(sets, null, range, "barbell")).toMatchObject({ kind: "up", kg: 82.5, lastKg: 80 });
    const single = [set(90, 2), set(75, 10), set(75, 10), set(75, 10)];
    expect(suggestLoad(single, null, range, "barbell")).toMatchObject({ kind: "up", kg: 77.5, lastKg: 75 });
    const fell = [set(80, 4), set(70, 9), set(70, 8)];
    expect(suggestLoad(fell, null, range, "barbell")).toMatchObject({ kind: "hold", kg: 70, reps: [10, 9] });
  });

  it("eases off about 10% after missing the bottom of the range twice running, with reps for the new weight", () => {
    const missed = [set(100, 5), set(100, 4)];
    expect(suggestLoad(missed, null, range, "barbell")!.kind).toBe("hold");
    expect(suggestLoad(missed, [set(100, 7)], range, "barbell")!.kind).toBe("hold");
    expect(suggestLoad(missed, [set(97.5, 5)], range, "barbell")!.kind).toBe("hold");
    const ease = suggestLoad(missed, [set(100, 5), set(100, 4)], range, "barbell");
    expect(ease).toEqual({ kind: "ease", kg: 90, change: -10, reps: [6, 6], more: false, lastKg: 100 });
    expect(suggestionLine(ease!, range)).toBe("Try 90 kg, down 10: short of the range twice");
    // At least one step, and never to nothing.
    expect(suggestLoad([set(12, 4)], [set(12, 4)], range, "dumbbell")).toMatchObject({ kind: "ease", kg: 10, change: -2 });
    expect(suggestLoad([set(2, 4)], [set(2, 4)], range, "dumbbell")!.kind).toBe("hold");
  });

  it("doesn't ease off for one tired set, or when the lift is going up", () => {
    // Half the sets short isn't more than half: the last set of three tiring is normal.
    expect(suggestLoad([set(100, 8), set(100, 8), set(100, 5)], [set(100, 8), set(100, 7), set(100, 5)], range, "barbell")!.kind).toBe("hold");
    expect(suggestLoad([set(100, 8), set(100, 5)], [set(100, 5), set(100, 5)], range, "barbell")!.kind).toBe("hold");
    // Two of three short, twice: down.
    expect(suggestLoad([set(100, 8), set(100, 5), set(100, 5)], [set(100, 8), set(100, 5), set(100, 4)], range, "barbell")!.kind).toBe("ease");
    // Short twice, but more reps than last time at the same weight: the estimated max went up, so hold.
    expect(suggestLoad([set(100, 6), set(100, 5), set(100, 5)], [set(100, 5), set(100, 5), set(100, 5)], range, "barbell")!.kind).toBe("hold");
    // Or the same reps with more in reserve.
    expect(suggestLoad([set(100, 5, 2), set(100, 5, 2)], [set(100, 5, 0), set(100, 5, 0)], range, "barbell")!.kind).toBe("hold");
  });

  it("keeps the weight in a lighter week and takes the reps that leave its reps in reserve", () => {
    const lighter = { ...range, rir: 4, lighter: true };
    const week = suggestLoad([set(100, 9, 1), set(100, 8, 1)], null, lighter, "barbell");
    expect(week).toEqual({ kind: "lighter", kg: 100, change: 0, reps: [6, 5], more: false, lastKg: 100 });
    expect(suggestionLine(week!, lighter)).toBe("Lighter today: stay at 100 kg for 6, 5 reps");
    // Even after reaching the top: no step up in a lighter week.
    expect(suggestLoad([set(100, 10, 1)], null, lighter, "barbell")).toMatchObject({ kind: "lighter", kg: 100, reps: [7] });
    expect(suggestLoad([set(100, 2, 0)], null, lighter, "barbell")!.reps).toEqual([1]);
    // Last time doesn't say its reps in reserve: the ones the plan had without the lighter day, 1 when it doesn't know.
    const unsaid = (usualRir?: number) => suggestLoad([set(100, 8)], null, { ...range, rir: 5, lighter: true, usualRir }, "barbell")!.reps;
    expect([3, 2, 1, undefined].map((usual) => unsaid(usual))).toEqual([[6], [5], [4], [4]]);
  });

  it("halves a bar's or a stack's step when easing in or when a step is over 10%; dumbbells and bells can't", () => {
    expect(suggestLoad([set(60, 10)], null, { ...range, easing: true }, "barbell")!.kg).toBe(61.25);
    expect(suggestLoad([set(20, 10)], null, range, "cable")!.kg).toBe(21.25);
    expect(suggestLoad([set(10, 10)], null, { ...range, easing: true }, "dumbbell")!.kg).toBe(12);
    expect(suggestLoad([set(16, 15)], null, { ...range, repMax: 15 }, "kettlebell")!.kg).toBe(20);
  });

  it("has nothing to say without weighted working sets, or for kit that doesn't step", () => {
    expect(suggestLoad([set(null, 12)], null, range, "barbell")).toBeNull();
    expect(suggestLoad([set(0, 12)], null, range, "barbell")).toBeNull();
    expect(suggestLoad([set(20, 10, null, "warmup")], null, range, "barbell")).toBeNull();
    expect(suggestLoad([set(10, 12)], null, range, "body only")).toBeNull();
  });

  it("lists the reps for today's working sets, not last time's", () => {
    const hold = suggestLoad([set(80, 9), set(80, 9), set(80, 7)], null, range, "barbell")!;
    expect(suggestionLine(hold, range, 3)).toBe("Stay at 80 kg and aim for 10, 10, 8 reps");
    expect(suggestionLine(hold, range, 2)).toBe("Stay at 80 kg and aim for 10 reps a set");
    expect(suggestionLine(hold, range, 4)).toBe("Stay at 80 kg and aim for 10, 10, 8, 8 reps");
    // No working set left today: last time's.
    expect(suggestionLine(hold, range, 0)).toBe("Stay at 80 kg and aim for 10, 10, 8 reps");
  });

  it("gives each working set its reps, and a set past the last the last one's", () => {
    expect(perSet([10, 9], 0)).toBe(10);
    expect(perSet([10, 9], 3)).toBe(9);
    expect(perSet([], 0)).toBeNull();
    expect(perSet(undefined, 0)).toBeNull();
  });
});

describe("the first time after a try for a stuck lift", () => {
  const start = (kg: number, kind: string, last = [set(70, 8, 2), set(70, 8, 2)]) => suggestLoad(last, null, range, "barbell", null, undefined, { kg, kind })!;

  it("starts at the try's weight, with the reps that leave the target's effort", () => {
    const easier = start(62.5, "easier");
    expect(easier).toMatchObject({ kind: "start", kg: 62.5, change: -7.5, lastKg: 70 });
    expect(suggestionLine(easier, range)).toMatch(/^Starting lighter to climb again: 62\.5 kg for /);
    expect(suggestionLine(start(75, "reps"), { repMin: 5, repMax: 7 })).toMatch(/^More weight for 5–7 reps: 75 kg for /);
    expect(suggestionLine(start(70, "swap"), range)).toMatch(/^Starting where you were with this one: 70 kg for /);
  });

  it("gives way to a lighter week and to a break", () => {
    expect(suggestLoad([set(70, 8, 2)], null, { ...range, lighter: true }, "barbell", null, undefined, { kg: 60, kind: "easier" })!.kind).toBe("lighter");
    const back = { usual: [set(100, 8, 2)], share: 0.8, days: 70, first: true };
    expect(suggestLoad([set(100, 8, 2)], null, range, "barbell", back, undefined, { kg: 60, kind: "easier" })!.kind).toBe("back");
  });
});

describe("easing back in after a break", () => {
  const usual = [set(100, 8, 2), set(100, 8, 2), set(100, 7, 2)];
  const away = (first: boolean, share = 0.8, days = 70): EaseFrom => ({ usual, share, days, first });

  it("starts the first session back at the break's share of the usual weight, for the usual reps", () => {
    const eased = suggestLoad(usual, null, range, "barbell", away(true))!;
    expect(eased).toMatchObject({ kind: "back", kg: 80, change: -20, reps: [8, 8, 7], back: { usualKg: 100, days: 70, first: true } });
    expect(suggestionLine(eased, range)).toBe("Easing in after 2 months: 80 kg for 8, 8, 7 reps, back to 100 kg over a few workouts");
    // To the kit's step, and at least a step under the usual weight.
    expect(suggestLoad([set(30, 10, 2)], null, range, "dumbbell", { usual: [set(30, 10, 2)], share: 0.9, days: 30, first: true })!.kg).toBe(28);
    expect(suggestLoad([set(10, 10, 2)], null, range, "dumbbell", { usual: [set(10, 10, 2)], share: 0.9, days: 30, first: true })!.kg).toBe(8);
  });

  it("closes half the gap after a good session, or steps up as usual when that's further", () => {
    const good = [set(80, 10, 2), set(80, 10, 2), set(80, 10, 2)];
    const eased = suggestLoad(good, null, range, "barbell", away(false))!;
    expect(eased).toMatchObject({ kind: "back", kg: 90, change: 10, back: { usualKg: 100, first: false } });
    expect(eased.reps.every((reps) => reps >= range.repMin && reps <= range.repMax)).toBe(true);
    expect(suggestionLine(eased, range)).toMatch(/^Easing in: 90 kg for .*, on the way back to 100 kg$/);
    // Close to the usual weight, the usual step is further: it's an ordinary step up, still marked as easing in.
    expect(suggestLoad([set(95, 10, 2)], null, range, "barbell", away(false))).toMatchObject({ kind: "up", kg: 97.5, back: { usualKg: 100 } });
  });

  it("holds as usual after a session short of the top, and stops once back at the usual weight", () => {
    expect(suggestLoad([set(80, 8, 2)], null, range, "barbell", away(false))).toMatchObject({ kind: "hold", kg: 80 });
    expect(suggestLoad([set(80, 8, 2)], null, range, "barbell", away(false))!.back).toBeUndefined();
    expect(suggestLoad([set(100, 10, 2)], null, range, "barbell", away(false))).toMatchObject({ kind: "up", kg: 102.5 });
    expect(suggestLoad([set(100, 10, 2)], null, range, "barbell", away(false))!.back).toBeUndefined();
    // A lighter week stays a lighter week.
    expect(suggestLoad(usual, null, { ...range, lighter: true, rir: 4 }, "barbell", away(true))!.kind).toBe("lighter");
  });

  it("eases in on the first workout back after a race or resting, and keeps the weight there without a break", () => {
    const back = { ...range, rir: 4, lighter: true, usualRir: 2, firstBack: true };
    expect(suggestLoad(usual, null, back, "barbell", away(true))).toEqual(suggestLoad(usual, null, range, "barbell", away(true)));
    expect(suggestLoad(usual, null, back, "barbell")).toMatchObject({ kind: "lighter", kg: 100 });
  });

  it("takes a try's weight on the first workout back, but never a heavier one", () => {
    const back = { ...range, rir: 4, lighter: true, usualRir: 2, firstBack: true };
    const start = (kg: number, target: typeof range) => suggestLoad([set(100, 8, 2)], null, target, "barbell", null, undefined, { kg, kind: "easier" });
    expect(start(80, back)).toMatchObject({ kind: "start", kg: 80 });
    expect(start(105, back)).toMatchObject({ kind: "lighter", kg: 100 });
    // It waits until a lighter week or a Not 100% day is over.
    expect(start(80, { ...back, firstBack: false })).toMatchObject({ kind: "lighter", kg: 100 });
  });

  it("says how long the break was", () => {
    expect(awayText(21)).toBe("3 weeks");
    expect(awayText(59)).toBe("8 weeks");
    expect(awayText(70)).toBe("2 months");
    expect(awayText(400)).toBe("a year");
    expect(awayText(800)).toBe("2 years");
  });
});

describe("body-weight moves and holds", () => {
  const reps = (value: number | null, rir: number | null = null, type: CountedSet["type"] = "working"): CountedSet => ({ type, reps: value, seconds: null, rir });
  const hold = (seconds: number | null, type: CountedSet["type"] = "working"): CountedSet => ({ type, reps: null, seconds, rir: null });

  it("asks for a rep more on each set under the top, unless it was all-out", () => {
    const more = suggestMore([reps(5, null, "warmup"), reps(12), reps(11), reps(10, 0)], null, "reps", "compound");
    expect(more).toEqual({ kind: "more", reps: [13, 12, 10], last: [12, 11, 10], top: 15 });
    expect(moreLine(more!)).toBe("Aim for 13, 12, 10 reps, a rep more than last time");
    expect(moreLine(suggestMore([reps(9), reps(9)], null, "reps", "compound")!)).toBe("Aim for 10 reps a set, a rep more than last time");
    const allOut = suggestMore([reps(10, 0)], null, "reps", "compound");
    expect(allOut).toEqual({ kind: "hold", reps: [10], last: [10], top: 15 });
    expect(moreLine(allOut!)).toBe("Same reps until every set reaches 15");
  });

  it("says to add weight or a harder version once every set reaches the top", () => {
    const top = suggestMore([reps(15), reps(16)], null, "reps", "compound");
    expect(top).toEqual({ kind: "top", reps: [15, 16], last: [15, 16], top: 15 });
    expect(moreLine(top!)).toBe("Every set reached 15: add weight or try a harder version");
  });

  it("takes the plan's range, the plan's range for the move in a free workout, else the reps done", () => {
    expect(suggestMore([reps(9)], { repMin: 6, repMax: 10, seconds: null }, "reps", "compound")).toMatchObject({ top: 10, reps: [10] });
    expect(suggestMore([reps(9)], null, "reps", "compound", { repMin: 5, repMax: 8 })).toMatchObject({ kind: "top", top: 8 });
    // 7 pull-ups is under a compound's usual 8–15: 6–10.
    expect(suggestMore([reps(7), reps(7)], null, "reps", "compound")).toMatchObject({ top: 10, reps: [8, 8] });
    expect(suggestMore([reps(12)], null, "reps", "isolation")).toMatchObject({ top: 20 });
    // Weight and reps on kit that doesn't step progresses by reps too.
    expect(suggestMore([reps(10)], null, "weight_reps", "compound")).toMatchObject({ kind: "more", reps: [11] });
  });

  it("takes 3 reps off in a lighter week", () => {
    const lighter = suggestMore([reps(12), reps(3)], { repMin: 8, repMax: 15, seconds: null, lighter: true }, "reps", "compound");
    expect(lighter).toEqual({ kind: "lighter", reps: [9, 1], last: [12, 3], top: 15 });
    expect(moreLine(lighter!)).toBe("Lighter today: 9, 1 reps");
  });

  it("lists the reps or seconds for today's working sets, not last time's", () => {
    const more = suggestMore([reps(9), reps(9), reps(7)], null, "reps", "compound")!;
    expect(moreLine(more, 2)).toBe("Aim for 10 reps a set, a rep more than last time");
    expect(moreLine(more, 4)).toBe("Aim for 10, 10, 8, 8 reps, a rep more than last time");
    const held = suggestMore([hold(45), hold(40)], null, "time", "isolation")!;
    expect(moreLine(held, 1)).toBe("Hold 50 s a set, 5 s more than last time");
    expect(moreLine(held, 3)).toBe("Hold 50, 45, 45 s, 5 s more than last time");
  });

  it("asks for no more than last time when the sets with room to grow aren't there today", () => {
    const more = suggestMore([reps(15), reps(15), reps(10)], null, "reps", "compound")!;
    expect(moreLine(more, 3)).toBe("Aim for 15, 15, 11 reps, a rep more than last time");
    expect(moreLine(more, 2)).toBe("Aim for 15 reps a set, as last time");
    const allOut = suggestMore([reps(9, 0), reps(9, 0), reps(8)], null, "reps", "compound")!;
    expect(moreLine(allOut, 2)).toBe("Aim for 9 reps a set, as last time");
    const held = suggestMore([hold(90), hold(60)], null, "time", null)!;
    expect(moreLine(held, 1)).toBe("Hold 90 s a set, as last time");
    // Two seconds short of the top is two seconds more.
    expect(moreLine(suggestMore([hold(88)], null, "time", null)!)).toBe("Hold 90 s a set, 2 s more than last time");
  });

  it("adds 5 s to each hold up to 90 s, then says to try a harder version", () => {
    const more = suggestMore([hold(45), hold(40), hold(90)], null, "time", "isolation");
    expect(more).toEqual({ kind: "more", seconds: [50, 45, 90], last: [45, 40, 90], top: 90 });
    expect(moreLine(more!)).toBe("Hold 50, 45, 90 s, 5 s more than last time");
    expect(moreLine(suggestMore([hold(30), hold(30)], null, "time", "isolation")!)).toBe("Hold 35 s a set, 5 s more than last time");
    expect(suggestMore([hold(88)], null, "time", null)).toMatchObject({ seconds: [90] });
    const top = suggestMore([hold(90), hold(95)], null, "time", null);
    expect(top).toMatchObject({ kind: "top", seconds: [90, 95] });
    expect(moreLine(top!)).toBe("Every set held 90 s: try a harder version");
    // A plan's longer hold is the top.
    expect(suggestMore([hold(100)], { repMin: null, repMax: null, seconds: 120 }, "time", null)).toMatchObject({ kind: "more", seconds: [105], top: 120 });
  });

  it("has nothing to say with nothing to go on, a set number of reps, a circuit, a lighter week's hold, or distance", () => {
    expect(suggestMore([], null, "reps", "compound")).toBeNull();
    expect(suggestMore([reps(null), reps(10, null, "warmup")], null, "reps", "compound")).toBeNull();
    expect(suggestMore([reps(20)], { repMin: 20, repMax: 20, seconds: null }, "reps", "compound")).toBeNull();
    expect(suggestMore([reps(10)], { repMin: 8, repMax: 12, seconds: null, circuit: true }, "reps", "compound")).toBeNull();
    expect(suggestMore([hold(45)], { repMin: null, repMax: null, seconds: 45, lighter: true }, "time", null)).toBeNull();
    expect(suggestMore([hold(300)], null, "distance_time", null)).toBeNull();
  });
});

describe("adviceIcon", () => {
  it("sprouts after a break, climbs a step up, and is a feather for lighter", () => {
    expect(adviceIcon("back", true)).toBe("sprout");
    expect(adviceIcon("up", true)).toBe("sprout");
    expect(adviceIcon("up", false)).toBe("climb");
    expect(adviceIcon("ease", false)).toBe("feather");
    expect(adviceIcon("lighter", false)).toBe("feather");
    expect(adviceIcon("hold", false)).toBeNull();
  });
});
