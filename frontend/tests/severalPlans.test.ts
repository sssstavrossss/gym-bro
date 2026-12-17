import { describe, expect, it } from "vitest";
import { besidePlans, defaultAnswers, kindNote, kindOfPlan, planBadgeKind, planKindOf, sharedDaysNote, sortPlans, withSaved, type Plan } from "../src/lib/plan";
import { behindNames, planBehindLine, plansBehind, trainingFrom, type TrainingSettings } from "../src/lib/training";

// Several plans at once, one of each kind (docs/training.md → Several plans).
const make = (over: Partial<Plan>): Plan => ({
  ...defaultAnswers(),
  id: "p",
  split: "upper_lower",
  blockWeeks: 6,
  startDate: "2026-12-01",
  updatedAt: "2026-12-01T00:00:00Z",
  workouts: [],
  lastPosition: null,
  warmUp: false,
  coolDown: false,
  ...over,
} as Plan);

const gym = make({ id: "gym", split: "upper_lower", weekdays: [0, 2, 4], kind: "gym" });
const hyrox = make({ id: "hyrox", split: "hyrox", weekdays: [1, 5], kind: "hybrid" });

describe("plan kinds", () => {
  it("reads Hyrox as hybrid and every other split as gym, older plans by their split", () => {
    expect(planKindOf("hyrox")).toBe("hybrid");
    expect(planKindOf("full_body")).toBe("gym");
    expect(kindOfPlan({ split: "hyrox" })).toBe("hybrid");
    expect(kindOfPlan({ split: "hyrox", kind: "weird" })).toBe("hybrid");
    expect(kindOfPlan({ split: "custom", kind: "mobility" })).toBe("mobility");
    expect(planBadgeKind("gym")).toBe("strength");
    expect(planBadgeKind("hybrid")).toBe("hybrid");
  });

  it("sorts Gym first, as the server lists them", () => {
    expect(sortPlans([hyrox, gym]).map((item) => item.id)).toEqual(["gym", "hyrox"]);
  });
});

describe("withSaved", () => {
  it("adds a plan of another kind beside the others", () => {
    expect(withSaved([gym], hyrox).map((item) => item.id)).toEqual(["gym", "hyrox"]);
  });

  it("puts a changed plan in its place", () => {
    const changed = { ...gym, minutes: 45 };
    const after = withSaved([gym, hyrox], changed);
    expect(after.map((item) => item.id)).toEqual(["gym", "hyrox"]);
    expect(after[0].minutes).toBe(45);
  });

  it("drops the plan of the same kind it takes over from, and the one it started over from", () => {
    const strength = make({ id: "new", split: "full_body", kind: "gym" });
    expect(withSaved([gym, hyrox], strength).map((item) => item.id)).toEqual(["new", "hyrox"]);
    const afresh = make({ id: "again", split: "hyrox", kind: "hybrid" });
    expect(withSaved([gym, hyrox], afresh, "hyrox").map((item) => item.id)).toEqual(["gym", "again"]);
  });
});

describe("kindNote", () => {
  it("says nothing with no other plan", () => {
    expect(kindNote("hyrox", [], null)).toBe("");
    expect(kindNote("upper_lower", [gym], "gym")).toBe("");
  });

  it("runs beside a plan of another kind", () => {
    expect(kindNote("hyrox", [gym], null)).toBe("A Hybrid plan. It runs beside Upper / Lower, on the same week.");
  });

  it("takes over from the plan of its kind", () => {
    expect(kindNote("full_body", [gym, hyrox], null)).toBe("A Gym plan. It takes over from Upper / Lower, which moves to Past plans with its history.");
    // Editing a plan into another kind takes over from that kind's plan.
    expect(kindNote("hyrox", [gym, hyrox], "gym")).toBe("A Hybrid plan. It takes over from Hyrox, which moves to Past plans with its history.");
  });
});

describe("besidePlans and sharedDaysNote", () => {
  it("marks the days of the plans that stay beside it", () => {
    expect(besidePlans("hybrid", [gym, hyrox], null).map((item) => item.id)).toEqual(["gym"]);
    expect(besidePlans("gym", [gym, hyrox], "gym").map((item) => item.id)).toEqual(["hyrox"]);
    expect(besidePlans("gym", [gym], null)).toEqual([]);
  });

  it("names their days, and a day both would have", () => {
    expect(sharedDaysNote([1, 5], [])).toBe("");
    expect(sharedDaysNote([1, 5], [gym])).toBe("Mon Wed Fri are Upper / Lower's.");
    expect(sharedDaysNote([4, 1], [gym])).toBe("Mon Wed Fri are Upper / Lower's. Fri would have both: fine. With legs that day, lift first, or 6 hours apart.");
    expect(sharedDaysNote([0, 4], [gym])).toBe("Mon Wed Fri are Upper / Lower's. Mon and Fri would have both: fine. With legs that day, lift first, or 6 hours apart.");
    expect(sharedDaysNote([0], [make({ id: "x", split: "hyrox", weekdays: [0] })])).toBe("Mon is Hyrox's. Mon would have both: fine. With legs that day, lift first, or 6 hours apart.");
  });
});

describe("plans behind Your training", () => {
  it("lists each plan made from older answers, in order, and names them", () => {
    const now: TrainingSettings = { ...trainingFrom(gym), minutes: 45 };
    const behind = plansBehind([gym, { ...hyrox, minutes: 45 }], now);
    expect(behind.map((item) => item.plan.id)).toEqual(["gym"]);
    expect(planBehindLine(behind[0].changes)).toBe("Your plan was made with 60 min.");
    expect(planBehindLine(behind[0].changes, "Upper / Lower")).toBe("Upper / Lower was made with 60 min.");
    expect(behindNames(["Upper / Lower"])).toBe("Upper / Lower was made from older answers");
    expect(behindNames(["Upper / Lower", "Hyrox"])).toBe("Upper / Lower and Hyrox were made from older answers");
    expect(behindNames([])).toBe("");
  });
});
