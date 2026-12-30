import { describe, expect, it } from "vitest";
import { failedTry, isDue, keptToast, waitingLine, waitingLines, waitingNote, type SendTry } from "../src/lib/waitingWorkouts";

const minutes = (count: number) => count * 60_000;
const at = (hour: number, minute: number) => new Date(2026, 11, 30, hour, minute).getTime();
const failed: SendTry = { kind: "failed", count: 2, at: at(11, 59), next: at(12, 4) };
const refused: SendTry = { kind: "refused", reason: "A set has too many reps." };

describe("the wait between tries", () => {
  it("grows from 1 to 60 minutes, each try made on time", () => {
    const waits: number[] = [];
    let tried: SendTry | undefined;
    let now = 0;
    for (let i = 0; i < 6; i++) {
      tried = failedTry(tried, now);
      if (tried.kind !== "failed") throw new Error("not refused");
      waits.push((tried.next - now) / minutes(1));
      now = tried.next;
    }
    expect(waits).toEqual([1, 5, 15, 60, 60, 60]);
  });

  it("starts again, no longer, after a try ahead of its time", () => {
    const second = failedTry(failedTry(undefined, 0), minutes(1));
    expect(failedTry(second, minutes(3))).toEqual({ kind: "failed", count: 2, at: minutes(3), next: minutes(8) });
  });

  it("is over at its time, and never for one the server refused", () => {
    expect(isDue(undefined, 0)).toBe(true);
    expect(isDue(failed, at(12, 3))).toBe(false);
    expect(isDue(failed, at(12, 4))).toBe(true);
    expect(isDue(refused, at(23, 0))).toBe(false);
  });
});

describe("what a waiting workout says", () => {
  it.each([
    ["not tried yet", undefined, false, "Only on this phone. It goes in a moment."],
    ["offline", undefined, true, "Only on this phone. It goes when you're back online."],
    ["failed", failed, false, "Only on this phone. Couldn't send it at 11:59, tries again at 12:04."],
    ["failed, now offline", failed, true, "Only on this phone. It goes when you're back online."],
    ["refused", refused, false, "Only on this phone. Couldn't send: a set has too many reps. Edit lets you fix it or delete it."],
    ["refused, now offline", refused, true, "Only on this phone. Couldn't send: a set has too many reps. Edit lets you fix it or delete it."],
  ] as const)("%s", (_name, tried, offline, says) => {
    expect(waitingNote(tried, offline)).toBe(says);
  });

  it("after an edit that is still on the phone", () => {
    expect(keptToast(true)).toBe("Saved on this phone. It goes when you're back online");
    expect(keptToast(false)).toBe("Saved on this phone. Couldn't send it yet");
  });
});

describe("a waiting workout's line where a saved one has its time and sets", () => {
  it.each<[string, SendTry | undefined]>([
    ["Waiting to send", undefined],
    ["Waiting to send", { kind: "failed", count: 1, at: 0, next: 1 }],
    ["Couldn't send", { kind: "refused", reason: "A set has too many reps." }],
    ["Sent", { kind: "sent", history: 1, plans: 1 }],
  ])("is %s", (line, tried) => {
    expect(waitingLine(tried)).toBe(line);
  });
});

describe("Train's lines over History", () => {
  const later: SendTry = { kind: "failed", count: 3, at: at(12, 1), next: at(12, 16) };
  it.each([
    ["one", [failed], false, "1 workout is waiting to send.", "Couldn't send it at 11:59, tries again at 12:04."],
    ["one, offline", [failed], true, "1 workout is waiting to send.", "It goes when you're back online."],
    ["one not tried yet", [undefined], false, "1 workout is waiting to send.", "It goes in a moment."],
    ["two", [failed, later], false, "2 workouts are waiting to send.", "Couldn't send them at 12:01, the next try is at 12:04."],
    ["two, offline", [failed, undefined], true, "2 workouts are waiting to send.", "They go when you're back online."],
    ["two, one not tried yet", [failed, undefined], false, "2 workouts are waiting to send.", "They go in a moment."],
    ["one refused", [refused], false, "1 workout couldn't send.", "Open it to see why."],
    ["two refused, offline", [refused, refused], true, "2 workouts couldn't send.", "Open them to see why."],
    ["one refused, one waiting", [refused, failed], false, "1 workout is waiting to send, 1 couldn't.", "Couldn't send it at 11:59, tries again at 12:04."],
  ] as const)("%s", (_name, tries, offline, first, second) => {
    expect(waitingLines(tries, offline)).toEqual([first, second]);
  });

  it("say so once nothing waits any more", () => {
    expect(waitingLines([], false)).toEqual(["Nothing is waiting to send.", "Your workouts are all on your account."]);
  });
});
