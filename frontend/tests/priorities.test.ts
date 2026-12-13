import { describe, expect, it } from "vitest";
import {
  canSave,
  choicesOf,
  countLine,
  coveredBy,
  effectLine,
  headLine,
  pickOf,
  picksOf,
  prioritiesSummary,
  picksText,
  samePriorities,
  togglePick,
  volumeAim,
  weeksText,
  type PriorityPick,
} from "../src/lib/priorities";

const tap = (values: string[], value: string) => togglePick(values, pickOf(value)!);
const ok = (result: ReturnType<typeof togglePick>) => {
  if ("error" in result) throw new Error(result.error);
  return result.values;
};
const refused = (result: ReturnType<typeof togglePick>) => ("error" in result ? result.error : "");

describe("priority picks", () => {
  it("reads only the lists' picks", () => {
    expect(pickOf("group:chest")).toEqual({ kind: "group", id: "chest" });
    expect(pickOf("muscle:lower-back")).toEqual({ kind: "muscle", id: "lower-back" });
    expect(pickOf("group:biceps")).toBeNull();
    expect(pickOf("chest")).toBeNull();
    expect(pickOf("area:upper:x")).toBeNull();
  });

  it("orders picks as the lists do: areas, groups, then muscles", () => {
    expect(picksOf(["muscle:calves", "group:arms", "muscle:chest", "area:lower"]).map((pick) => `${pick.kind}:${pick.id}`))
      .toEqual(["area:lower", "group:arms", "muscle:chest", "muscle:calves"]);
    expect(choicesOf("area").map((pick) => pick.id)).toEqual(["upper", "lower", "front", "rear"]);
    expect(choicesOf("muscle")).toHaveLength(13);
  });

  it("toggles on and off", () => {
    const on = ok(tap([], "group:chest"));
    expect(on).toEqual(["group:chest"]);
    expect(ok(tap(on, "group:chest"))).toEqual([]);
  });

  it("keeps to 1 area, 2 groups and 4 muscles", () => {
    expect(refused(tap(["area:upper"], "area:front"))).toBe("One area at a time. Tap Upper body off first.");
    expect(refused(tap(["group:chest", "group:arms"], "group:legs"))).toBe("Up to 2 groups. Tap one off first.");
    const four = ["muscle:chest", "muscle:biceps", "muscle:calves", "muscle:abs"];
    expect(refused(tap(four, "muscle:glutes"))).toBe("Up to 4 muscles. Tap one off first.");
  });

  it("shows a smaller pick inside a bigger one as covered, and won't take it twice", () => {
    const upper: PriorityPick = { kind: "group", id: "chest" };
    expect(coveredBy(["area:upper"], upper)).toEqual({ kind: "area", id: "upper" });
    expect(coveredBy(["group:arms"], { kind: "muscle", id: "biceps" })).toEqual({ kind: "group", id: "arms" });
    expect(coveredBy(["group:arms"], { kind: "group", id: "chest" })).toBeNull();
    expect(refused(tap(["area:upper"], "group:chest"))).toBe("Chest is already in Upper body.");
    expect(refused(tap(["group:arms"], "muscle:biceps"))).toBe("Biceps are already in Arms.");
    expect(refused(tap(["group:chest"], "muscle:chest"))).toBe("Chest is already picked, as a group.");
  });

  it("takes in the smaller picks a bigger one covers", () => {
    expect(ok(tap(["muscle:biceps", "muscle:calves"], "group:arms"))).toEqual(["group:arms", "muscle:calves"]);
    expect(ok(tap(["group:chest", "muscle:triceps"], "area:upper"))).toEqual(["area:upper"]);
  });

  it("refuses every muscle: that's Balanced", () => {
    expect(refused(tap(["area:upper"], "area:lower"))).toBe("Upper body and lower body is every muscle: that's Balanced.");
    expect(refused(tap(["area:front"], "area:rear"))).toBe("Front of body and back of body is every muscle: that's Balanced.");
    // Upper body with legs and core is every muscle.
    expect(refused(tap(["area:upper", "group:legs"], "group:core"))).toBe("That's every muscle: that's Balanced.");
  });

  it("Done needs a pick in Pick priorities", () => {
    expect(canSave("balanced", [])).toBe(true);
    expect(canSave("pick", [])).toBe(false);
    expect(canSave("pick", ["muscle:chest"])).toBe(true);
  });

  it("compares picks whatever the order", () => {
    expect(samePriorities(["muscle:biceps", "group:chest"], ["group:chest", "muscle:biceps"])).toBe(true);
    expect(samePriorities([], undefined)).toBe(true);
    expect(samePriorities(["group:chest"], [])).toBe(false);
  });
});

describe("priority words", () => {
  it("sums the picks up", () => {
    expect(prioritiesSummary([])).toBe("Balanced");
    expect(prioritiesSummary(["muscle:biceps", "group:chest"])).toBe("Chest, Biceps");
    expect(picksText(["area:upper", "group:chest", "muscle:lower-back"])).toBe("upper body, chest and lower back");
    expect(picksText(["area:upper", "group:chest"], ["group", "muscle"])).toBe("chest");
  });

  it("counts and heads the kind on screen", () => {
    expect(countLine(["group:chest"], "group")).toBe("1 of 2 groups");
    expect(countLine([], "area")).toBe("0 of 1 area");
    expect(headLine([], "muscle")).toBe("Pick up to 4 muscles");
    expect(headLine(["group:chest", "muscle:biceps"], "area")).toBe("Growing chest and biceps");
  });

  it("says what the picks do, with the range for the experience", () => {
    expect(effectLine([], "area", "some")).toBe("An area leans the plan toward it: its muscles go up toward 14 sets a week, the rest down toward 10. Nothing is added.");
    expect(effectLine([], "group", "new")).toBe("A group goes up toward 10 sets a week, as your time allows, and steps up in weeks 3 and 5. Others give up sets first, then rests go 15 s shorter, and a workout runs at most 10% over.");
    expect(effectLine(["group:chest", "muscle:biceps"], "muscle", "some")).toBe("Chest and biceps up toward 14, a step more in weeks 3 and 5, their exercises earlier.");
    expect(effectLine(["area:upper", "muscle:calves"], "area", "experienced"))
      .toBe("Upper body up toward 18 sets a week, the rest down toward 14; calves up toward 18, a step more in weeks 3 and 5, their exercises earlier.");
    expect(effectLine(["group:chest"], "group", "some")).toBe("Chest up toward 14, a step more in weeks 3 and 5, its exercises earlier.");
  });

  it("has the server's ranges and words for weeks", () => {
    expect(volumeAim("new")).toEqual({ low: 8, high: 10 });
    expect(volumeAim(null)).toEqual({ low: 10, high: 14 });
    expect(weeksText([3, 5])).toBe("weeks 3 and 5");
    expect(weeksText([3, 4, 5])).toBe("weeks 3, 4 and 5");
    expect(weeksText([4])).toBe("week 4");
    expect(weeksText([])).toBe("");
  });
});
