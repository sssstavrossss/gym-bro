import { describe, expect, it } from "vitest";
import {
  aimBand, answerNote, answerValue, bodyRows, doneCard, dueLine, endsBlock, historyWell, leftBehind, liftRow, liftsHeader, muscleBars, nextLine, reasonLine,
  reviewSub, setsHeader, statTiles, tipLine, verdictIcon, verdictLabel, type BlockReview, type ReviewBody, type ReviewLift,
} from "../src/lib/blockReview";
import { historyRows, type PlanHistory } from "../src/lib/planHistory";

// Block review (docs/training.md → Block review): the server judges; these are the words the app puts on it.

const nameOf = (id: string) => ({ squat: "Barbell Squat", bench: "Bench Press", rdl: "Romanian Deadlift", ohp: "Overhead Press", row: "Barbell Row", curl: "Leg Curl", press: "Leg Press" })[id] ?? id;
const lift = (exerciseId: string, from: number, to: number, over: Partial<ReviewLift> = {}): ReviewLift => {
  const change = Math.round(((to - from) / from) * 1000) / 1000;
  return { exerciseId, from, to, change, tone: change >= 0.025 ? "up" : change <= -0.025 ? "down" : "held", days: 10, main: true, ...over };
};
const body = (over: Partial<ReviewBody> = {}): ReviewBody => ({
  fromKg: 86, toKg: 83.4, rateKg: -0.43, aimRateKg: -0.5, phase: "cut", phaseAll: true, kcal: 2080, targetKcal: 2100,
  proteinDays: 31, loggedDays: 39, days: 42, ...over,
});
function review(over: Partial<BlockReview> = {}): BlockReview {
  return {
    planId: "p1", name: null, split: "upper_lower", block: 1, from: "2026-11-02", to: "2026-12-13", weeks: 6, verdict: "worked",
    done: 23, planned: 24, skipped: 1, setShare: 0.94, rir: 2.1, planRir: 2.4, judged: 5, up: 4, held: 1, down: 0, averageChange: 0.052,
    lifts: [lift("squat", 100, 106), lift("bench", 80, 84), lift("rdl", 110, 117), lift("ohp", 50, 52.5), lift("row", 75, 75), lift("press", 180, 195, { main: false })],
    muscles: [{ muscle: "chest", sets: 13, under: false }, { muscle: "hamstrings", sets: 8, under: true }],
    aim: { low: 10, high: 14 }, body: body(), next: { block: 2, starts: "2026-12-14" }, tip: null, answer: null, lastWorking: 5,
    ...over,
  };
}

describe("the verdict", () => {
  it("names each verdict with its icon", () => {
    expect([verdictLabel("worked"), verdictLabel("mixed"), verdictLabel("flat"), verdictLabel("little")]).toEqual(["It worked", "Mixed", "Didn't move", "Too little to tell"]);
    expect([verdictIcon("worked"), verdictIcon("mixed"), verdictIcon("little")]).toEqual(["climb", "gauge", "info"]);
    // A verdict from a newer server reads as too little to tell.
    expect(verdictLabel("other")).toBe("Too little to tell");
  });

  it("says why it worked: how many went up, by how much, and the diet phase", () => {
    expect(reasonLine(review({ held: 0 }), nameOf)).toBe("4 of 5 main lifts went up, about 5% on average, while you were on a cut.");
    expect(reasonLine(review({ up: 5, held: 0, body: body({ phase: "maintain" }) }), nameOf)).toBe("All 5 main lifts went up, about 5% on average, at maintenance.");
    // On a cut a lift that held counts with the ups, and says so.
    expect(reasonLine(review({ up: 3, held: 2 }), nameOf)).toBe("3 of 5 main lifts went up and 2 held, about 5% on average, while you were on a cut.");
  });

  it("names the one lift that dropped in a mixed block", () => {
    const mixed = review({
      verdict: "mixed", up: 2, held: 2, down: 1, body: body({ phase: "maintain" }),
      lifts: [lift("squat", 100, 105), lift("rdl", 110, 115), lift("ohp", 50, 50), lift("row", 75, 76), lift("bench", 80, 77)],
    });
    expect(reasonLine(mixed, nameOf)).toBe("2 of 5 main lifts went up, 2 held and Bench Press dropped 4%, at maintenance.");
    expect(reasonLine({ ...mixed, held: 0, down: 2 }, nameOf)).toBe("2 of 5 main lifts went up and 2 dropped, at maintenance.");
  });

  it("says when nothing moved, and when stopping short of failure is why", () => {
    const flat = review({ verdict: "flat", up: 0, held: 3, down: 2, body: body({ phase: null }), rir: 3.4, planRir: 2.4 });
    expect(reasonLine(flat, nameOf)).toBe("None of your 5 main lifts went up, and you stopped further from failure than planned.");
    expect(reasonLine({ ...flat, rir: 2.5 }, nameOf)).toBe("None of your 5 main lifts went up.");
  });

  it("says why there's too little to tell", () => {
    expect(reasonLine(review({ verdict: "little", done: 9 }), nameOf)).toBe("9 of 24 workouts were done. A block needs at least half to say whether it worked.");
    expect(reasonLine(review({ verdict: "little", judged: 0 }), nameOf)).toBe("No main lift was done in both the first and last weeks, so there's nothing to compare.");
  });
});

describe("what was done", () => {
  it("has three tiles: workouts, planned sets and reps in reserve", () => {
    expect(statTiles(review()).map((tile) => [tile.value, tile.label])).toEqual([["23 of 24", "workouts done"], ["94%", "of planned sets"], ["2.1", "in reserve, plan 2.4"]]);
    expect(statTiles(review({ setShare: null, rir: null, planRir: null })).map((tile) => [tile.value, tile.label])).toEqual([["23 of 24", "workouts done"], ["–", "of planned sets"], ["–", "in reserve"]]);
  });

  it("compares the first two weeks with the last two working weeks", () => {
    expect(liftsHeader(review())).toBe("best estimated max, weeks 1–2 → 4–5");
    // A short block: half its working weeks at each end.
    expect(liftsHeader(review({ lastWorking: 2 }))).toBe("best estimated max, weeks 1 → 2");
    expect(liftsHeader(review({ lastWorking: 1 }))).toBe("best estimated max");
  });

  it("tags each lift by how it went", () => {
    expect(liftRow(lift("squat", 100, 106))).toEqual({ span: "100 → 106 kg", tag: "+6%", tone: "up" });
    expect(liftRow(lift("ohp", 50, 52.5))).toEqual({ span: "50 → 52.5 kg", tag: "+5%", tone: "up" });
    expect(liftRow(lift("row", 75, 75))).toMatchObject({ tag: "held", tone: "held" });
    expect(liftRow(lift("bench", 80, 77))).toMatchObject({ tag: "−4%", tone: "down" });
    expect(liftRow({ exerciseId: "rdl", from: null, to: null, change: null, tone: "few", days: 1, main: true })).toEqual({ span: "", tag: "1 day only", tone: "few" });
    expect(liftRow({ exerciseId: "rdl", from: null, to: null, change: null, tone: "few", days: 3, main: true })).toMatchObject({ tag: "too few" });
  });

  it("puts each muscle's sets a week on a bar with the aim as a band", () => {
    expect(setsHeader(review())).toBe("weeks 1–5, aim 10–14");
    const bars = muscleBars(review());
    expect(bars.map((bar) => [bar.label, bar.value, bar.hit])).toEqual([["Chest", "13", true], ["Hamstrings", "8 · under", false]]);
    // The bar runs to the aim's top and 2 more: 16 sets.
    expect(bars[0].pct).toBeCloseTo(13 / 16);
    expect(aimBand(review())).toEqual({ left: 10 / 16, width: 4 / 16 });
  });
});

describe("body and food", () => {
  it("has weight, diet, protein and logging over the block's days", () => {
    expect(bodyRows(body()).map((row) => [row.label, row.text])).toEqual([
      ["Weight", "86.0 → 83.4 kg · −0.4 kg a week, aim −0.5"],
      ["Diet", "Cut all 6 weeks · 2,080 kcal a day, aim 2,100"],
      ["Protein", "Hit on 31 of 42 days"],
      ["Logged", "Food on 39 of 42 days"],
    ]);
  });

  it("says steady, and aim to hold at maintenance", () => {
    expect(bodyRows(body({ fromKg: 84.2, toKg: 84.4, rateKg: 0.03, aimRateKg: 0, phase: "maintain", phaseAll: false }))[0].text).toBe("84.2 → 84.4 kg · steady");
    expect(bodyRows(body({ rateKg: 0.3, aimRateKg: 0 }))[0].text).toBe("86.0 → 83.4 kg · +0.3 kg a week, aim to hold");
    expect(bodyRows(body({ phase: "maintain", phaseAll: false }))[1].text).toBe("Mostly maintenance · 2,080 kcal a day, aim 2,100");
  });

  it("says what's missing rather than leaving rows out", () => {
    const rows = bodyRows(body({ fromKg: null, toKg: null, rateKg: null, phase: null, kcal: null, targetKcal: null, proteinDays: 0, loggedDays: 0 }));
    expect(rows.map((row) => [row.label, row.text])).toEqual([["Weight", "No weigh-ins in these weeks"], ["Logged", "No food logged in these weeks"]]);
  });
});

describe("the next block and the tip", () => {
  it("says when the next block began, or that it starts with the next workout", () => {
    expect(nextLine(review(), "2026-12-15")).toBe("Block 2 started Mon 14 Dec. Reps in reserve go back to 3, and each lift starts from your last weights.");
    expect(nextLine(review(), "2026-12-14")).toMatch(/^Block 2 started today\./);
    expect(nextLine(review({ next: { block: 2, starts: null } }), "2026-12-14")).toMatch(/^Block 2 starts with your next workout\./);
    expect(nextLine(review({ next: null }), "2026-12-14")).toBe("The plan ended with this block.");
  });

  it("words each tip, Edit plan with the ones that change the plan", () => {
    const tip = (kind: string, over: object = {}) => tipLine(review({ tip: { kind, ...over } }), nameOf);
    expect(tip("underAim", { muscle: "hamstrings", value: 8, exerciseId: "curl" })).toEqual({ line: "Hamstrings got 8 sets a week, under the 10–14 aim. 2 sets more of Leg Curl a week would close it.", edit: true });
    expect(tip("underAim", { muscle: "hamstrings", value: 9.2, exerciseId: "curl" })?.line).toContain("A set more of Leg Curl a week");
    // Under block after block: the server counts the blocks running.
    expect(tip("underAim", { muscle: "hamstrings", value: 3, exerciseId: "curl", count: 2 })?.line).toBe("Hamstrings got 3 sets a week, under the 10–14 aim, for the 2nd block running. 7 sets more of Leg Curl a week would close it.");
    expect(tip("underAim", { muscle: "hamstrings", value: 3, count: 3 })?.line).toBe("Hamstrings got 3 sets a week, under the 10–14 aim, for the 3rd block running.");
    expect(tip("fewerDays", { value: 2, count: 4 })).toEqual({ line: "About 2 of your 4 days a week happened. A 2-day plan would fit those weeks.", edit: true });
    expect(tip("dropMissed", { exerciseId: "bench", count: 3 })).toEqual({ line: "Bench Press dropped while you missed 3 workouts with it. It usually comes back once the days do.", edit: false });
    expect(tip("furtherFromFailure", { value: 1.2 })?.line).toBe("Sets ended about 1 rep further from failure than planned. Next block, push the last set of each lift to its reps in reserve.");
    expect(tip("closerToFailure", { exerciseId: "bench", value: 1.6 })?.line).toMatch(/^Bench Press dropped while sets ended about 2 reps closer to failure/);
    expect(tip("protein", { count: 12, value: 39 })?.line).toBe("Protein was hit on 12 of the 39 days you logged food. Hitting it most days helps the lifts climb.");
    expect(tip("newerKind")).toBeNull();
    expect(tipLine(review(), nameOf)).toBeNull();
  });
});

describe("where it opens from", () => {
  it("has a line in Up next, a card on Workout done and a well in History", () => {
    expect(dueLine({ block: 1, verdict: "worked", weeks: 6 })).toEqual({ title: "Block 1 done · it worked", sub: "See how the 6 weeks went" });
    expect(doneCard({ block: 1, verdict: "flat", weeks: 6 }, "Upper / Lower", "Mon 14 Dec")).toEqual({
      title: "Block 1 of Upper / Lower is done", verdict: "Didn't move", sub: "See how the 6 weeks went · Block 2 starts Mon 14 Dec",
    });
    expect(historyWell({ block: 1, from: "2026-11-02", to: "2026-12-13", done: 23, skipped: 1, verdict: "worked" })).toEqual({
      title: "Block 1 · it worked", sub: "2 Nov – 13 Dec · 23 done, 1 skipped · see how it went",
    });
    expect(reviewSub("Upper / Lower", review())).toBe("Upper / Lower · 2 Nov – 13 Dec · 6 weeks");
  });

  it("knows the place that ends a block, Go lighter's early one too", () => {
    const plan = { weekdays: [0, 1, 3, 4], blockWeeks: 6 };
    expect(endsBlock(22, plan)).toBeNull();
    expect(endsBlock(23, plan)).toBe(1);
    expect(endsBlock(47, plan)).toBe(2);
    // Go lighter from place 16: that week (16–19) is block 1's last.
    expect(endsBlock(19, { ...plan, lighterPlaces: [16] })).toBe(1);
    expect(endsBlock(23, { ...plan, lighterPlaces: [16] })).toBeNull();
  });

  it("keeps How was this block? as Segmented's values, with a note of one line", () => {
    expect([answerValue(null), answerValue(1), answerValue(5), answerValue(10), answerValue(3)]).toEqual(["", "1", "5", "10", ""]);
    expect(answerNote(null)).toBe("Optional. It's kept with the block for later plans.");
    expect(answerNote(5)).toBe("Kept with the block. Change it any time here.");
  });

  it("opens a block's review from History once it has a verdict", () => {
    const history: PlanHistory = {
      id: "p1", name: null, split: "upper_lower", kind: "gym", source: "built", status: "active", startDate: "2026-11-02", endedOn: null,
      versions: [{ number: 1, fromDate: "2026-11-02", fromPosition: 0, reason: "started", workoutId: null, content: null }],
      events: [],
      blocks: [
        { block: 1, from: "2026-11-02", to: "2026-12-13", done: 23, skipped: 1, verdict: "worked", seen: false },
        { block: 2, from: "2026-12-14", to: "2026-12-15", done: 2, skipped: 0 },
      ],
      sessions: [],
    } as unknown as PlanHistory;
    const rows = historyRows(history, { nameOf, now: { block: 2, week: 1, blockWeeks: 6, next: "Upper B" } });
    const began = rows.find((row) => row.key === "b2");
    expect(began?.review).toEqual({ block: 1, title: "Block 1 · it worked", sub: "2 Nov – 13 Dec · 23 done, 1 skipped · see how it went" });
    expect(began?.well).toBeUndefined();
    // Over but block 2 not begun: the review sits under Now.
    const waiting = historyRows({ ...history, blocks: [history.blocks[0]] }, { nameOf, now: { block: 2, week: 1, blockWeeks: 6, next: "Upper A" } });
    expect(waiting[0]).toMatchObject({ now: true, review: { block: 1 } });
    // Before its verdict, a block is summed up as before.
    const plain = historyRows({ ...history, blocks: [{ ...history.blocks[0], verdict: null }, history.blocks[1]] }, { nameOf });
    expect(plain.find((row) => row.key === "b2")?.well).toBe("Block 1 · 2 Nov – 13 Dec · 23 done, 1 skipped");
  });
});

describe("leftBehind", () => {
  it("is two blocks running under the aim or more", () => {
    expect(leftBehind({ muscle: "hamstrings", sets: 3, under: true, blocks: 2 })).toBe(true);
    expect(leftBehind({ muscle: "hamstrings", sets: 3, under: true, blocks: 1 })).toBe(false);
    expect(leftBehind({ muscle: "hamstrings", sets: 3, under: true })).toBe(false);
  });

  it("marks the review's bar of a muscle left behind", () => {
    const bars = muscleBars({ aim: { low: 10, high: 14 }, muscles: [{ muscle: "chest", sets: 13, under: false, blocks: 0 }, { muscle: "hamstrings", sets: 3, under: true, blocks: 2 }] });
    expect(bars.map((bar) => [bar.muscle, bar.behind])).toEqual([["chest", false], ["hamstrings", true]]);
  });
});
