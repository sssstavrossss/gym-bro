import { describe, expect, it } from "vitest";
import { ringActs, ringSpots, type RowAct } from "../src/lib/rowActs";

const act = (id: string, away = false): RowAct => ({ id, icon: "x", label: id, about: id, away, run: () => {} });

describe("ringActs", () => {
  it("takes the first four the row has, and puts the one that takes away last", () => {
    const set = [act("delete", true), act("duplicate"), act("warmup"), act("drop"), act("failure"), act("numbers")];
    expect(ringActs(set).map((each) => each.id)).toEqual(["duplicate", "warmup", "failure", "delete"]);
  });
  it("counts an act twice only once (a drop set's two Working)", () => {
    const set = [act("duplicate"), act("working"), act("working"), act("failure"), act("delete", true)];
    expect(ringActs(set).map((each) => each.id)).toEqual(["duplicate", "working", "failure", "delete"]);
  });
  it("an exercise: How to, Swap, Superset, Remove", () => {
    const ex = [act("how-to"), act("swap"), act("superset"), act("rest"), act("add-set"), act("remove", true)];
    expect(ringActs(ex).map((each) => each.id)).toEqual(["how-to", "swap", "superset", "remove"]);
  });
  it("leaves out what can't be done here: the first exercise has no Superset", () => {
    const ex = [act("how-to"), act("swap"), { ...act("superset"), off: true }, act("rest"), act("remove", true)];
    expect(ringActs(ex).map((each) => each.id)).toEqual(["how-to", "swap", "remove"]);
  });
});

describe("ringSpots", () => {
  it("goes out on the side with more room, level with the finger", () => {
    expect(ringSpots(4, 100, 300, 390)).toEqual([{ x: 170, y: 300 }, { x: 228, y: 300 }, { x: 286, y: 300 }, { x: 344, y: 300 }]);
    expect(ringSpots(2, 300, 50, 390).map((spot) => spot.x)).toEqual([230, 172]);
  });
  it("what doesn't fit goes across, the last keeping the near side's end", () => {
    // From the middle of a phone: two fit to the left (125, 67), so one goes there, the last takes the second, and the rest go right.
    const spots = ringSpots(4, 195, 300, 390);
    expect(spots.every((spot) => spot.x > 26 && spot.x < 364)).toBe(true);
    expect(new Set(spots.map((spot) => spot.x)).size).toBe(4);
  });
});
