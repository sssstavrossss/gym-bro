import { describe, expect, it } from "vitest";
import { REST_CUE_GRACE_MS, restCueAt, restFill } from "../src/lib/rest";

describe("restFill", () => {
  it("fills the ring over the whole rest and the line over its second half, both full at 0:00", () => {
    expect(restFill(0, 120)).toEqual({ ring: 0, line: 0 });
    expect(restFill(30, 120)).toEqual({ ring: 0.25, line: 0 });
    expect(restFill(60, 120)).toEqual({ ring: 0.5, line: 0 });
    expect(restFill(90, 120)).toEqual({ ring: 0.75, line: 0.5 });
    expect(restFill(120, 120)).toEqual({ ring: 1, line: 1 });
  });

  it("moves a part a second: a 120th of the ring, and past half a 60th of the line", () => {
    expect(restFill(1, 120).ring).toBeCloseTo(1 / 120);
    expect(restFill(61, 120)).toEqual({ ring: 61 / 120, line: expect.closeTo(1 / 60) });
    expect(restFill(61.9, 120)).toEqual(restFill(61, 120));
  });

  it("keeps to 0–1, and a rest with no length is full", () => {
    expect(restFill(-5, 120)).toEqual({ ring: 0, line: 0 });
    expect(restFill(200, 120)).toEqual({ ring: 1, line: 1 });
    expect(restFill(10, 0)).toEqual({ ring: 1, line: 1 });
    expect(restFill(NaN, 120)).toEqual({ ring: 1, line: 1 });
  });
});

describe("restCueAt", () => {
  const end = Date.parse("2026-12-02T10:00:00Z");

  it("waits for a rest still running", () => {
    expect(restCueAt(end, end - 90_000)).toEqual({ kind: "wait", delay: 90_000 });
  });

  it("sounds at the end, and a little late (a busy page)", () => {
    expect(restCueAt(end, end)).toEqual({ kind: "cue" });
    expect(restCueAt(end, end + REST_CUE_GRACE_MS)).toEqual({ kind: "cue" });
  });

  it("ends quietly when the app was away past it", () => {
    expect(restCueAt(end, end + REST_CUE_GRACE_MS + 1)).toEqual({ kind: "quiet" });
    expect(restCueAt(NaN, end)).toEqual({ kind: "quiet" });
  });
});
