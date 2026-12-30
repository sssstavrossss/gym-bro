import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Finished workouts waiting on the phone (state/workout.ts): when they go, what the server says, and changing one before it has.
vi.mock("../src/device/restCue", () => ({ prepareRestCue: () => {}, restEndCue: () => {}, scheduleRestEnd: () => {}, cancelRestEnd: () => {} }));

type Body = { effort: number | null; sets: { reps: number | null }[] };
const server = vi.hoisted(() => ({
  /** What it says to a workout, or with "delete" before the id only to its delete; none: it does it. */
  answers: {} as Record<string, Error>,
  asked: [] as string[],
  saved: new Map<string, unknown>(),
  /** While set, an answer waits for it. */
  hold: null as Promise<void> | null,
  /** While set, a delete's answer waits for it. */
  holdDelete: null as Promise<void> | null,
  /** What the next answers about the history wait for, one each. */
  holdHistory: [] as Promise<void>[],
  /** The history: what it has saved. */
  rows: () => [] as unknown[],
  noHistory: false,
}));
vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  putWorkout: async (id: string, body: unknown) => {
    server.asked.push(id);
    await server.hold;
    if (server.answers[id]) throw server.answers[id];
    server.saved.set(id, body);
  },
  deleteWorkout: async (id: string) => {
    server.asked.push(`delete ${id}`);
    await server.holdDelete;
    const answer = server.answers[`delete ${id}`] ?? server.answers[id];
    if (answer) throw answer;
    server.saved.delete(id);
  },
  getPreviousSets: async () => null,
  getWorkout: async () => { throw new Error("A waiting workout opens from the phone."); },
  listWorkouts: async () => {
    const rows = server.rows();
    await server.holdHistory.shift();
    if (server.noHistory) throw new Error("No history now.");
    return rows;
  },
}));
vi.mock("../src/state/plan", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/state/plan")>()), loadPlan: async () => {} }));

const kept = new Map<string, string>();
const tab = { storage: (_event: { key: string }) => {} };
// Before there's a document here: Vue would draw in it.
await import("vue");
vi.stubGlobal("document", { addEventListener: () => {} });
vi.stubGlobal("window", {
  addEventListener: (type: string, listener: () => void) => { if (type === "storage") tab.storage = listener; },
});
vi.stubGlobal("localStorage", {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
});

const { ApiError, ServerUnreachable } = await import("../src/api");
const { connection } = await import("../src/state/connection");
const { changeDone, deletePast, doneWorkouts, loadHistory, openPast, PAST_OFFLINE, restorePast, savePast, sendPendingWorkouts, sendWaitingNow, uncounted, unlogSession, useWorkoutAccount, waitingWorkout, workout, workoutHistory } = await import("../src/state/workout");

const set = (reps: number) => ({ type: "working", kg: 100, reps, rir: null, seconds: null, metres: null, doneAt: "2026-12-29T10:00:00.000Z" });
const finished = (id: string) => ({
  id, date: "2026-12-29", startedAt: null, endedAt: null, name: null, restEndsAt: null, restFor: 0,
  exercises: [{ key: "e1", exerciseId: "squat", sets: [set(5)] }],
});
/** The history as the server has it. */
server.rows = () => [...server.saved].map(([id, body]) => {
  const { date, planWorkoutId } = body as { date: string; planWorkoutId: string | null };
  return { id, date, planWorkoutId, name: null, status: "done", exercises: ["squat"] };
});
const waiting = () => (JSON.parse(kept.get("gymbro-workouts-pending:ann") ?? "[]") as { id: string }[]).map((each) => each.id);
const reps = (id: string) => (server.saved.get(id) as Body | undefined)?.sets.map((each) => each.reps);
const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

const broken = new ApiError("Something went wrong.", 500);
const tooMany = new ApiError("A set has too many reps.", 400);

function holdAnswers() {
  let release = () => {};
  server.hold = new Promise((resolve) => { release = () => { server.hold = null; resolve(); }; });
  return release;
}
/** Holds the next answer about the history that isn't held yet. */
function holdHistory() {
  let release = () => {};
  server.holdHistory.push(new Promise((resolve) => { release = resolve; }));
  return release;
}
const listed = () => doneWorkouts.value.map((each) => each.id);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-30T12:00:00Z") });
  Object.assign(server, { answers: {}, asked: [], saved: new Map(), hold: null, holdDelete: null, holdHistory: [], noHistory: false });
  connection.offline = false;
  workout.past = null;
  workoutHistory.rows = [];
  kept.set("gymbro-workouts-pending:ann", JSON.stringify([finished("push"), finished("pull")]));
  useWorkoutAccount("ann");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("finished workouts waiting on the phone", () => {
  it("go when the server answers", async () => {
    await sendPendingWorkouts();
    expect(server.asked).toEqual(["push", "pull"]);
    expect(waiting()).toEqual([]);
  });

  it("all wait while it can't be reached, and don't ask again by themselves", async () => {
    server.answers = { push: new ServerUnreachable() };
    await sendPendingWorkouts();
    await minutes(120);
    expect(server.asked).toEqual(["push"]);
    expect(waiting()).toEqual(["push", "pull"]);
  });

  it.each([500, 401, 429])("keep one it can't take now (%i), and the next one still goes", async (status) => {
    server.answers = { push: new ApiError("Not now.", status) };
    await sendPendingWorkouts();
    expect(waiting()).toEqual(["push"]);

    server.answers = {};
    await minutes(1);
    expect(waiting()).toEqual([]);
  });

  it("try again after 1, 5, 15 and 60 minutes while the app stays open", async () => {
    server.answers = { push: broken };
    await sendPendingWorkouts();
    server.asked = [];
    for (const [wait, tries] of [[1, 1], [5, 2], [15, 3], [60, 4], [60, 5]]) {
      await minutes(wait - 0.5);
      expect(server.asked).toHaveLength(tries - 1);
      await minutes(0.5);
      expect(server.asked).toHaveLength(tries);
    }
  });

  it("don't go before their time, however often the app looks", async () => {
    server.answers = { push: broken };
    for (let i = 0; i < 5; i++) await sendPendingWorkouts();
    expect(server.asked).toEqual(["push", "pull"]);
  });

  it("all go when the server is back, but the one it refused", async () => {
    server.answers = { push: tooMany, pull: broken };
    await sendPendingWorkouts();
    server.asked = [];
    server.answers = {};
    await sendWaitingNow();
    expect(server.asked).toEqual(["pull"]);
    expect(waiting()).toEqual(["push"]);
  });

  it("keep one it refuses, with why, and don't send it again before the next start", async () => {
    server.answers = { push: tooMany };
    await sendPendingWorkouts();
    await minutes(24 * 60);
    expect(server.asked).toEqual(["push", "pull"]);
    expect(waiting()).toEqual(["push"]);
    expect(workout.tries.push).toEqual({ kind: "refused", reason: "A set has too many reps." });

    server.answers = {};
    useWorkoutAccount("ann");
    await sendPendingWorkouts();
    expect(waiting()).toEqual([]);
  });

  it("go on past one the app can't read", async () => {
    kept.set("gymbro-workouts-pending:ann", JSON.stringify([{ id: "push", date: "2026-12-29" }, finished("pull")]));
    useWorkoutAccount("ann");
    await sendPendingWorkouts();
    expect(server.asked).toEqual(["pull"]);
    expect(waiting()).toEqual(["push"]);
  });

  it("are sent one at a time, once each, when asked twice", async () => {
    const release = holdAnswers();
    const both = [sendPendingWorkouts(), sendPendingWorkouts()];
    await minutes(0);
    release();
    await Promise.all(both);
    expect(server.asked).toEqual(["push", "pull"]);
  });

  it("go at once with Send now, which doesn't make the next wait longer", async () => {
    server.answers = { push: broken };
    await sendPendingWorkouts();
    server.asked = [];
    await sendWaitingNow("push");
    await sendWaitingNow("push");
    expect(server.asked).toEqual(["push", "push"]);
    expect(workout.tries.push).toMatchObject({ next: Date.now() + 60_000 });
  });
});

describe("a waiting workout, opened from the phone", () => {
  /** Opens it and changes its set. */
  async function edit(id: string, count: number) {
    expect(await openPast(id)).toBe(true);
    workout.past!.draft.exercises[0].sets[0].reps = count;
  }

  /** Its change waits: the server has it as it was. */
  async function savedBefore(id: string) {
    server.saved.set(id, { date: "2026-12-29", planWorkoutId: null });
    await loadHistory();
  }

  it("changes nothing on the phone until it's saved", async () => {
    await edit("push", 8);
    expect(kept.get("gymbro-workouts-pending:ann")).toContain('"reps":5');
    expect(workout.pending[0].exercises[0].sets[0].reps).toBe(5);
  });

  it("is sent at once when saved", async () => {
    server.answers = { push: broken };
    await sendPendingWorkouts();
    server.answers = {};
    await edit("push", 8);
    expect(await savePast()).toBeNull();
    expect(workout.past).toBeNull();
    expect(waiting()).toEqual([]);
    expect(reps("push")).toEqual([8]);
  });

  it("stays on the phone as edited when it can't go", async () => {
    connection.offline = true;
    server.answers = { push: new ServerUnreachable() };
    await edit("push", 8);
    expect(await savePast()).toBeNull();
    expect(workout.past).toBeNull();

    server.answers = {};
    useWorkoutAccount("ann");
    await sendPendingWorkouts();
    expect(reps("push")).toEqual([8]);
  });

  it("stays open with the reason when the server refuses the edit, which is kept", async () => {
    server.answers = { push: tooMany };
    await edit("push", 900);
    expect(await savePast()).toBe("A set has too many reps.");
    expect(workout.past).not.toBeNull();
    expect(kept.get("gymbro-workouts-pending:ann")).toContain('"reps":900');

    workout.past!.draft.exercises[0].sets[0].reps = 10;
    expect(workout.pending[0].exercises[0].sets[0].reps).toBe(900);
  });

  it("goes when back online once a refused one is changed offline", async () => {
    server.answers = { push: tooMany };
    await sendPendingWorkouts();
    server.answers = { push: new ServerUnreachable() };
    await edit("push", 8);
    await savePast();
    server.answers = {};
    await sendWaitingNow();
    expect(reps("push")).toEqual([8]);
  });

  it("isn't lost when it changes while the old one is on its way", async () => {
    const release = holdAnswers();
    const first = sendPendingWorkouts();
    await minutes(0);
    await edit("push", 8);
    const saved = savePast();
    release();
    await Promise.all([first, saved]);
    expect(reps("push")).toEqual([8]);
    expect(waiting()).toEqual([]);
  });

  it("goes at once when how it felt changes", async () => {
    server.answers = { push: broken };
    await sendPendingWorkouts();
    server.answers = {};
    await openPast("push", true);
    await changeDone(workout.past!.draft, { effort: 5 });
    await minutes(0);
    expect(server.saved.get("push")).toMatchObject({ effort: 5 });
    expect(waiting()).toEqual([]);
  });

  it("is deleted from the phone offline, and comes back with Undo", async () => {
    connection.offline = true;
    await openPast("push");
    const deleted = await deletePast();
    expect(waiting()).toEqual(["pull"]);
    expect(server.asked).toEqual([]);

    if (typeof deleted === "string") throw new Error(deleted);
    server.answers = { push: new ServerUnreachable() };
    expect(await restorePast(deleted)).toBe(true);
    expect(waiting()).toEqual(["pull", "push"]);
  });

  it("is deleted from the account too when it had got there after all", async () => {
    const release = holdAnswers();
    const sent = sendPendingWorkouts();
    await minutes(0);
    await openPast("push");
    const deleted = deletePast();
    release();
    await Promise.all([sent, deleted]);
    expect(server.saved.has("push")).toBe(false);
    expect(waiting()).toEqual([]);
  });

  it("saved before its change waited, is deleted only when the server deleted it", async () => {
    await savedBefore("push");
    connection.offline = true;
    server.answers = { push: new ServerUnreachable() };
    await openPast("push");
    expect(await deletePast()).toBe(PAST_OFFLINE);
    expect(waiting()).toContain("push");

    server.answers = {};
    expect(await deletePast()).toMatchObject({ waiting: true });
    expect(server.asked).toEqual(["delete push", "delete push"]);
    expect(waiting()).toEqual(["pull"]);
  });

  /** A saved workout changed with no server, from its own page. */
  async function changedOffline(before: object, change: Parameters<typeof changeDone>[1]) {
    connection.offline = true;
    server.answers = { legs: new ServerUnreachable() };
    expect(await changeDone({ ...finished("legs"), ...before } as Parameters<typeof changeDone>[0], change)).toBeNull();
    expect(waiting()).toContain("legs");
  }
  /** The app starts again on a new day, with no history kept. */
  function startAgain() {
    workoutHistory.rows = [];
    useWorkoutAccount("ann");
  }

  it("saved before its change waited, is deleted only when the server deleted it after a restart too", async () => {
    await changedOffline({}, { effort: 5 });
    startAgain();
    await openPast("legs");
    workout.past!.draft.exercises[0].sets[0].reps = 8;
    expect(await savePast()).toBeNull();
    await openPast("legs");
    expect(await deletePast()).toBe(PAST_OFFLINE);
    expect(waiting()).toContain("legs");
  });

  it.each([false, true])("changed while the server took it, is deleted only when the server deleted it after a restart too (edited again: %s)", async (again) => {
    server.noHistory = true;
    const release = holdAnswers();
    const sent = sendPendingWorkouts();
    await minutes(0);
    await openPast("push");
    await changeDone(workout.past!.draft, { effort: 5 });
    release();
    const releaseChanged = holdAnswers();
    await minutes(0);
    expect(server.saved.has("push")).toBe(true);
    server.answers = { push: new ServerUnreachable() };
    releaseChanged();
    await sent;
    connection.offline = true;
    if (again) await savePast();
    startAgain();
    await openPast("push");
    expect(await deletePast()).toBe(PAST_OFFLINE);
    expect(waiting()).toContain("push");
  });

  it("back with Undo after the account's was deleted, is the phone's again", async () => {
    await changedOffline({}, { effort: 5 });
    server.answers = {};
    await openPast("legs");
    const deleted = await deletePast();
    if (typeof deleted === "string") throw new Error(deleted);
    server.answers = { legs: new ServerUnreachable() };
    await restorePast(deleted);
    await openPast("legs");
    expect(await deletePast()).toMatchObject({ waiting: true });
    expect(waiting()).not.toContain("legs");
  });

  it.each([
    ["how it felt", { plan: { workoutId: "upper", position: 4 } }, { effort: 5 as const }, []],
    ["its plan", {}, { plan: { workoutId: "upper", position: 4 } }, ["legs"]],
  ])("counts for its plan's week once, with no history and a change to %s waiting", async (_what, before, change, counted) => {
    await changedOffline(before, change);
    startAgain();
    expect(uncounted.value.filter((each) => each.plan).map((each) => each.id)).toEqual(counted);
  });

  it("goes on waiting as it did when it couldn't be deleted, and is sent at its time", async () => {
    await savedBefore("push");
    server.answers = { push: broken };
    await sendPendingWorkouts();
    await openPast("push");
    expect(await deletePast()).toBe("Something went wrong.");
    await minutes(0.5);
    expect(server.asked).toEqual(["push", "pull", "delete push"]);

    server.answers = {};
    await minutes(0.5);
    expect(server.saved.has("push")).toBe(true);
    expect(waiting()).toEqual([]);
  });

  it("isn't sent while it's being deleted, and goes when its time came meanwhile but the delete failed", async () => {
    await savedBefore("push");
    server.answers = { push: broken };
    await sendPendingWorkouts();
    let release = () => {};
    server.holdDelete = new Promise((resolve) => { release = resolve; });
    await openPast("push");
    const deleted = deletePast();
    await minutes(2);
    await sendWaitingNow();
    expect(server.asked).toEqual(["push", "pull", "delete push"]);

    server.answers = { "delete push": broken };
    release();
    expect(await deleted).toBe("Something went wrong.");
    await minutes(0);
    expect(server.asked).toEqual(["push", "pull", "delete push", "push"]);
    expect(waiting()).toEqual([]);
  });

  it("stays refused, with why, when it couldn't be deleted", async () => {
    await savedBefore("push");
    server.answers = { push: tooMany };
    await sendPendingWorkouts();
    await openPast("push");
    await deletePast();
    expect(workout.tries.push).toEqual({ kind: "refused", reason: "A set has too many reps." });
    expect(server.asked).toEqual(["push", "pull", "delete push"]);
  });

  it.each([true, false])("isn't lost when its send gets there first and then it can't be deleted (offline: %s)", async (offline) => {
    const release = holdAnswers();
    const sent = sendPendingWorkouts();
    await minutes(0);
    await openPast("push");
    connection.offline = offline;
    server.answers = { "delete push": broken };
    const deleted = deletePast();
    release();
    await sent;
    expect(await deleted).toBe("Something went wrong.");
    await minutes(0);
    expect(server.saved.has("push")).toBe(true);
    expect(listed()).toContain("push");
  });

  it("goes with Undo for Log it, on the phone and in the account", async () => {
    server.saved.set("push", {});
    expect(await unlogSession("push")).toBe(true);
    expect(waiting()).toEqual(["pull"]);
    expect(server.saved.has("push")).toBe(false);
  });
});

describe("a workout the server has just taken", () => {
  it("stays listed, once, until the history has it too", async () => {
    const release = holdHistory();
    await sendPendingWorkouts();
    expect(waiting()).toEqual([]);
    expect(waitingWorkout("push")).toBeUndefined();
    expect(listed()).toEqual(["pull", "push"]);

    release();
    await minutes(0);
    expect(workout.pending).toEqual([]);
    expect(listed().sort()).toEqual(["pull", "push"]);
  });

  it("isn't sent again meanwhile, nor taken for one that waits", async () => {
    holdHistory();
    await sendPendingWorkouts();
    await sendWaitingNow();
    await minutes(60);
    expect(server.asked).toEqual(["push", "pull"]);
  });

  it("is looked for in the history again when the server is back, when that couldn't be loaded", async () => {
    server.noHistory = true;
    await sendPendingWorkouts();
    await minutes(0);
    expect(workout.pending).toHaveLength(2);

    server.noHistory = false;
    await sendWaitingNow();
    await minutes(0);
    expect(workout.pending).toEqual([]);
    expect(server.asked).toEqual(["push", "pull"]);
    expect(listed().sort()).toEqual(["pull", "push"]);
  });

  it("isn't gone when the history that comes was asked for before it was sent", async () => {
    const [older] = [holdHistory(), holdHistory()];
    const first = loadHistory();
    await sendPendingWorkouts();
    older();
    await first;
    expect(workoutHistory.rows).toEqual([]);
    expect(listed()).toEqual(["pull", "push"]);
  });

  it("isn't gone when an older answer about the history comes last", async () => {
    const older = holdHistory();
    const first = loadHistory();
    await sendPendingWorkouts();
    await minutes(0);
    expect(workout.pending).toEqual([]);
    older();
    await first;
    expect(listed().sort()).toEqual(["pull", "push"]);
  });

  it("counts once for its plan's week, waiting or saved", async () => {
    const inPlan = { ...finished("push"), plan: { workoutId: "upper", position: 4 } };
    kept.set("gymbro-workouts-pending:ann", JSON.stringify([inPlan]));
    useWorkoutAccount("ann");
    server.answers = { push: broken };
    await sendPendingWorkouts();
    expect(uncounted.value.map((each) => each.id)).toEqual(["push"]);

    // Saved after all, with a change that waits.
    workoutHistory.rows = [{ id: "push", date: "2026-12-29", planWorkoutId: "upper", status: "done" }] as typeof workoutHistory.rows;
    expect(uncounted.value).toEqual([]);
    expect(listed()).toEqual(["push"]);
  });
});

describe("two tabs", () => {
  const other = (items: unknown[]) => {
    kept.set("gymbro-workouts-pending:ann", JSON.stringify(items));
    tab.storage({ key: "gymbro-workouts-pending:ann" });
  };

  it("don't send what the other one deleted or changed", async () => {
    server.answers = { push: broken, pull: broken };
    await sendPendingWorkouts();
    server.answers = {};
    const changed = finished("pull");
    changed.exercises[0].sets[0].reps = 12;
    other([changed]);
    await sendWaitingNow();
    expect(server.saved.has("push")).toBe(false);
    expect(reps("pull")).toEqual([12]);
  });

  it("send one refused here that the other one changed, and leave alone one it didn't", async () => {
    server.answers = { push: tooMany, pull: tooMany };
    await sendPendingWorkouts();
    server.answers = {};
    const changed = finished("pull");
    changed.exercises[0].sets[0].reps = 12;
    other([finished("push"), changed]);
    await sendPendingWorkouts();
    expect(reps("pull")).toEqual([12]);
    expect(waiting()).toEqual(["push"]);
    expect(workout.tries.push).toMatchObject({ kind: "refused" });
  });

  it("show what the other one sent", async () => {
    server.answers = { push: broken, pull: broken };
    await sendPendingWorkouts();
    server.saved.set("push", { date: "2026-12-29", planWorkoutId: null });
    other([finished("pull")]);
    await minutes(0);
    expect(listed()).toEqual(["pull", "push"]);
  });

  it("keep listing one this one has just sent", async () => {
    holdHistory();
    await sendPendingWorkouts();
    other([]);
    expect(listed()).toEqual(["pull", "push"]);
  });
});
