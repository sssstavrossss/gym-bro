import { describe, expect, it } from "vitest";
import { defaultAnswers, type Plan } from "../src/lib/plan";
import { planBehindLine, trainingChanges, trainingFrom, trainingOf, usingLine, withTraining, type TrainingSettings } from "../src/lib/training";

const mine: TrainingSettings = { minutes: 45, experience: "new", equipment: ["kettlebells", "dumbbells"], goEasy: ["knees", "shoulders"], warmUp: true, coolDown: false, priorities: [] };

describe("Your training", () => {
  it("keeps the lists in the setup's order", () => {
    expect(trainingFrom(mine)).toEqual({ ...mine, equipment: ["dumbbells", "kettlebells"], goEasy: ["shoulders", "knees"], followDiet: true });
    expect(trainingFrom({ ...mine, followDiet: false }).followDiet).toBe(false);
  });

  it("comes from the account, then the plan, then the defaults", () => {
    const plan = { ...defaultAnswers(), minutes: 75, experience: "experienced", equipment: ["home"], goEasy: [], warmUp: undefined, coolDown: true } as unknown as Plan;
    expect(trainingOf(mine, plan).minutes).toBe(45);
    expect(trainingOf(null, plan)).toEqual({ minutes: 75, experience: "experienced", equipment: ["home"], goEasy: [], warmUp: false, coolDown: true, priorities: [], followDiet: true });
    expect(trainingOf(undefined, null)).toEqual({ minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], warmUp: false, coolDown: false, priorities: [], followDiet: true });
    // Saved with no equipment: a plan needs some, so it falls back.
    expect(trainingOf({ ...mine, equipment: [] }, null).equipment).toEqual(["gym"]);
  });

  it("fills a new plan's answers and leaves the goal and days", () => {
    const answers = withTraining({ ...defaultAnswers(), goal: "strength", weekdays: [1, 3] }, mine);
    expect(answers).toMatchObject({ goal: "strength", weekdays: [1, 3], minutes: 45, experience: "new", equipment: ["dumbbells", "kettlebells"], goEasy: ["shoulders", "knees"], warmUp: true, coolDown: false, easeIn: null, split: null });
  });

  it("says what a plan will use", () => {
    expect(usingLine(trainingOf(null, null))).toBe("Full gym · 60 min · Some experience");
    expect(usingLine(mine)).toBe("Dumbbells, Kettlebells · 45 min · New to training");
    expect(usingLine({ ...mine, priorities: ["muscle:biceps", "group:chest"] })).toBe("Dumbbells, Kettlebells · 45 min · New to training · Grow chest and biceps");
  });

  it("compares without caring about order", () => {
    expect(trainingChanges(mine, { ...mine, equipment: ["kettlebells", "dumbbells"] })).toEqual([]);
    expect(trainingChanges(mine, { ...mine, minutes: 50 })).toHaveLength(1);
  });
});

describe("priorities in Your training", () => {
  const base: TrainingSettings = { minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], warmUp: false, coolDown: false, priorities: [] };

  it("keeps the picks in the lists' order and drops ones it doesn't know", () => {
    expect(trainingFrom({ ...base, priorities: ["muscle:biceps", "group:chest", "muscle:neck"] }).priorities).toEqual(["group:chest", "muscle:biceps"]);
  });

  it("is a change to update a plan with, but not for one that doesn't grow", () => {
    const next = { ...base, priorities: ["group:chest"] };
    expect(trainingChanges(base, next)).toEqual([{ label: "Priorities", now: "Balanced", next: "Chest" }]);
    expect(trainingChanges(base, next, false)).toEqual([]);
    expect(planBehindLine(trainingChanges(base, { ...base, priorities: ["group:chest", "muscle:biceps"] }), "Upper / Lower")).toBe("Upper / Lower doesn't grow chest and biceps yet.");
    expect(planBehindLine(trainingChanges(next, base))).toBe("Your plan still grows chest.");
    expect(planBehindLine(trainingChanges(next, { ...base, minutes: 45 }))).toBe("Your plan was made with 60 min and chest first.");
  });
});
