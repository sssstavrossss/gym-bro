import { describe, expect, it } from "vitest";
import { REST_CUE_GRACE_MS, restCueAt, restFill } from "../src/lib/rest";

describe("restFill", () => {
  it("fills the ring over the first half and the line over the second", () => {
    expect(restFill(0)).toEqual({ ring: 0, line: 0 });
    expect(restFill(0.25)).toEqual({ ring: 0.5, line: 0 });
    expect(restFill(0.5)).toEqual({ ring: 1, line: 0 });
    expect(restFill(0.75)).toEqual({ ring: 1, line: 0.5 });
    expect(restFill(1)).toEqual({ ring: 1, line: 1 });
  });

  it("keeps to 0–1, and a rest with no length is full", () => {
    expect(restFill(-0.2)).toEqual({ ring: 0, line: 0 });
    expect(restFill(1.4)).toEqual({ ring: 1, line: 1 });
    expect(restFill(NaN)).toEqual({ ring: 1, line: 1 });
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
