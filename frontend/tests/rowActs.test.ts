import { describe, expect, it } from "vitest";
import { ARC, arcRow, arcStart, ringActs, ringSpots, type RowAct } from "../src/lib/rowActs";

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
  it("goes out on the side with more room, at the row's height", () => {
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

describe("arcRow", () => {
  it("comes up over the finger, never under the top", () => {
    expect(arcStart(400)).toBe(400 - ARC.lift);
    expect(arcStart(80)).toBe(ARC.top);
  });
  it("the finger moving the row down pulls it along, no farther than far over it", () => {
    expect(arcRow(336, 102, 600, 100)).toBe(600 - ARC.far);
    // A little down, still in reach: it stays.
    expect(arcRow(336, 100, 420, 100)).toBe(336);
  });
  it("moving the row up pushes it ahead, so it stays over the finger", () => {
    expect(arcRow(336, 98, 300, 100)).toBe(300 - ARC.near);
  });
  it("heading sideways for one, it holds still, even level with it", () => {
    expect(arcRow(336, 170, 336, 100)).toBe(336);
    expect(arcRow(336, 40, 700, 100)).toBe(336);
  });
});
