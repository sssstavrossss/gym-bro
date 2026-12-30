import { beforeEach, describe, expect, it, vi } from "vitest";

// Finished workouts waiting on the phone (state/workout.ts), and what the server says when they go.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

const server = vi.hoisted(() => ({ answers: {} as Record<string, Error>, asked: [] as string[] }));
vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  putWorkout: async (id: string) => {
    server.asked.push(id);
    if (server.answers[id]) throw server.answers[id];
  },
}));

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});

const { ApiError, ServerUnreachable } = await import("../src/api");
const { sendPendingWorkouts, useWorkoutAccount } = await import("../src/state/workout");

const finished = (id: string) => ({ id, date: "2026-12-29", startedAt: null, endedAt: null, name: null, restEndsAt: null, restFor: 0, exercises: [] });
const waiting = () => (JSON.parse(kept.get("gymbro-workouts-pending:ann") ?? "[]") as { id: string }[]).map((each) => each.id);

describe("finished workouts waiting on the phone", () => {
  beforeEach(() => {
    server.answers = {};
    server.asked = [];
    kept.set("gymbro-workouts-pending:ann", JSON.stringify([finished("push"), finished("pull")]));
    useWorkoutAccount("ann");
  });

  it("go when the server answers", async () => {
    await sendPendingWorkouts();
    expect(server.asked).toEqual(["push", "pull"]);
    expect(waiting()).toEqual([]);
  });

  it("all wait while it can't be reached", async () => {
    server.answers = { push: new ServerUnreachable() };
    await sendPendingWorkouts();
    expect(server.asked).toEqual(["push"]);
    expect(waiting()).toEqual(["push", "pull"]);
  });

  it.each([500, 401, 429])("keep one it can't take now (%i), and the next one still goes", async (status) => {
    server.answers = { push: new ApiError("Not now.", status) };
    await sendPendingWorkouts();
    expect(waiting()).toEqual(["push"]);

    server.answers = {};
    await sendPendingWorkouts();
    expect(waiting()).toEqual([]);
  });

  it("drop one it refuses, so it isn't sent forever", async () => {
    server.answers = { push: new ApiError("A set has too many reps.", 400) };
    await sendPendingWorkouts();
    expect(waiting()).toEqual([]);
  });
});
