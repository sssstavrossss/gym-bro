import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Loaded before the page below is there: Vue takes one for a real one.
import "vue";
import type { LifeEntry } from "../src/lib/life";
import type { Plan, PlanAnswers } from "../src/lib/plan";
import type { TrainingSettings } from "../src/lib/training";

// Saving Your training (README → Your training) while the profile loads again and while saves overlap.

const api = vi.hoisted(() => ({ putSettings: vi.fn(), putPlan: vi.fn(), getPlans: vi.fn(), getProfile: vi.fn(), answerLife: vi.fn() }));
vi.mock("../src/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/api")>()), ...api }));
vi.stubGlobal("window", {
  addEventListener() {},
  setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  clearTimeout: (timer: number) => clearTimeout(timer),
});
vi.stubGlobal("document", { addEventListener() {}, visibilityState: "visible" });

const { ServerUnreachable } = await import("../src/api");
const { profile } = await import("../src/state/profile");
const { plan, savePlan } = await import("../src/state/plan");
const { saveTraining, training } = await import("../src/state/training");
const { answerLifeEvent } = await import("../src/state/life");

const OLD: TrainingSettings = {
  followDiet: false, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], warmUp: false, coolDown: false, priorities: [],
};
const minutes = (value: number): TrainingSettings => ({ ...OLD, minutes: value });
const ANSWERS: PlanAnswers = {
  goal: "muscle", weekdays: [0, 2], minutes: 90, experience: "some", equipment: ["gym"], goEasy: [], easeIn: null, split: null, warmUp: false, coolDown: false, priorities: [],
};

/** What the server has, as a load of the profile brings it. */
let account: TrainingSettings;
const reload = () => { profile.saved = { training: { ...account } } as unknown as typeof profile.saved; };

/** Saves on their way, in the order they were sent. */
let sent: { minutes: number; goEasy: string[]; answer: () => void; fail: () => void; late: () => void }[];
/** The moment after the last tap, when a change is sent. */
const waited = () => vi.advanceTimersByTimeAsync(400);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  account = { ...OLD };
  reload();
  sent = [];
  api.putSettings.mockImplementation((body: { training: TrainingSettings }) => new Promise((resolve, reject) => {
    sent.push({
      minutes: body.training.minutes,
      goEasy: body.training.goEasy,
      answer: () => { account = body.training; resolve({ training: body.training }); },
      fail: () => reject(new ServerUnreachable()),
      // The server took this one before what it has by now.
      late: () => resolve({ training: body.training }),
    });
  }));
  plan.plans = [];
  api.getPlans.mockResolvedValue({ plans: [] });
  api.getProfile.mockImplementation(async () => ({ profile: { training: { ...account } } }));
  api.putPlan.mockImplementation(async (answers: PlanAnswers) => {
    account = { ...account, minutes: answers.minutes };
    return { ...answers, id: "plan", kind: "gym", workouts: [] } as unknown as Plan;
  });
});
afterEach(() => { vi.useRealTimers(); });

it("sends quick taps once, as they ended", async () => {
  const saves = [saveTraining(minutes(45)), saveTraining(minutes(30))];
  expect(training.value.minutes).toBe(30);
  await waited();
  expect(sent.map((save) => save.minutes)).toEqual([30]);
  sent[0].answer();
  expect(await Promise.all(saves)).toEqual(["", ""]);
});

it("sends and keeps a change the profile loads over before it's sent", async () => {
  const save = saveTraining(minutes(45));
  reload();
  expect(training.value.minutes).toBe(45);
  await waited();
  expect(sent.map((each) => each.minutes)).toEqual([45]);
  reload();
  expect(training.value.minutes).toBe(45);
  sent[0].answer();
  expect(await save).toBe("");
  expect([training.value.minutes, profile.saved?.training?.minutes]).toEqual([45, 45]);
});

it("goes back to the account's when the save fails", async () => {
  const save = saveTraining(minutes(45));
  await waited();
  account = minutes(90);
  reload();
  sent[0].fail();
  expect(await save).toBe("You're offline, so Your training wasn't changed.");
  expect(training.value.minutes).toBe(90);
});

it("still sends a change made while one that fails was on its way", async () => {
  const first = saveTraining(minutes(45));
  await waited();
  const second = saveTraining(minutes(30));
  sent[0].fail();
  expect(await first).not.toBe("");
  expect(training.value.minutes).toBe(30);
  await waited();
  expect(sent.map((each) => each.minutes)).toEqual([45, 30]);
  sent[1].answer();
  expect([await second, training.value.minutes]).toEqual(["", 30]);
});

it("sends a change once the one before it is answered, so the server can't take them the other way round", async () => {
  const first = saveTraining(minutes(45));
  await waited();
  const second = saveTraining(minutes(30));
  await waited();
  expect(sent.map((each) => each.minutes)).toEqual([45]);
  sent[0].answer();
  expect([await first, training.value.minutes]).toEqual(["", 30]);
  await vi.waitFor(() => expect(sent.map((each) => each.minutes)).toEqual([45, 30]));
  sent[1].fail();
  await second;
  expect(training.value.minutes).toBe(45);
});

it("sends two changes in two when a third tap comes while both are under way", async () => {
  const first = saveTraining(minutes(45));
  await waited();
  const second = saveTraining(minutes(30));
  await waited();
  const third = saveTraining(minutes(20));
  sent[0].answer();
  await first;
  await vi.waitFor(() => expect(sent.map((each) => each.minutes)).toEqual([45, 20]));
  await waited();
  sent[1].answer();
  expect([await second, await third, training.value.minutes]).toEqual(["", "", 20]);
  await waited();
  expect(sent).toHaveLength(2);
});

it("sends a waiting change before a plan saved after it, so Your training ends on the plan's answers", async () => {
  const first = saveTraining(minutes(45));
  await waited();
  const second = saveTraining({ ...minutes(45), warmUp: true });
  await waited();
  const saving = savePlan(ANSWERS, null);
  sent[0].answer();
  await first;
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(api.putPlan).not.toHaveBeenCalled();
  sent[1].answer();
  expect([await second, await saving]).toEqual(["", null]);
  expect([account.minutes, training.value.minutes]).toEqual([90, 90]);
});

it("keeps the plan's answers under a change made while the plan was being saved", async () => {
  let made = () => {};
  api.putPlan.mockImplementation((answers: PlanAnswers) => new Promise((resolve) => { made = () => resolve({ ...answers, id: "plan", kind: "gym", workouts: [] }); }));
  const saving = savePlan(ANSWERS, null);
  await waited();
  const change = saveTraining({ ...OLD, experience: "new" });
  await waited();
  expect(sent).toHaveLength(0);
  made();
  await saving;
  await vi.waitFor(() => expect(sent.map((each) => each.minutes)).toEqual([90]));
  sent[0].answer();
  await change;
  expect(training.value).toMatchObject({ minutes: 90, experience: "new" });
});

it("holds a change back ten seconds at most behind one that hangs, and its late answer puts nothing older back", async () => {
  const first = saveTraining(minutes(45));
  await waited();
  const second = saveTraining(minutes(30));
  await vi.advanceTimersByTimeAsync(9_000);
  expect(sent.map((each) => each.minutes)).toEqual([45]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent.map((each) => each.minutes)).toEqual([45, 30]);
  sent[1].answer();
  await second;
  sent[0].late();
  await first;
  await vi.waitFor(() => expect(api.getProfile).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(0);
  expect(training.value.minutes).toBe(30);
});

it("keeps Growth follows your diet off when a plan is saved, which doesn't ask it", async () => {
  expect(await savePlan(ANSWERS, null)).toBeNull();
  expect(training.value).toEqual({ ...OLD, minutes: 90 });
});

describe("Go easy for good", () => {
  const SORE = { id: "sore", kind: "sore", joints: ["knees"] } as unknown as LifeEntry;
  /** Its answer, when the server gives it. */
  let eased: () => void;
  beforeEach(() => {
    api.answerLife.mockImplementation(() => new Promise((resolve) => {
      eased = () => { account = { ...account, goEasy: ["knees"] }; resolve([SORE]); };
    }));
    // The profile hasn't loaded again yet.
    api.getProfile.mockImplementation(() => new Promise(() => {}));
  });

  it("stays when Your training is changed before the profile is back", async () => {
    const answering = answerLifeEvent("sore", "keep");
    await vi.waitFor(() => expect(api.answerLife).toHaveBeenCalled());
    eased();
    await answering;
    expect(training.value.goEasy).toEqual(["knees"]);
    const change = saveTraining({ ...training.value, minutes: 45 });
    await waited();
    expect(sent).toMatchObject([{ minutes: 45, goEasy: ["knees"] }]);
    sent[0].answer();
    await change;
  });

  it("stays when Your training is changed while it's being answered", async () => {
    const answering = answerLifeEvent("sore", "keep");
    const change = saveTraining(minutes(45));
    await waited();
    expect(sent).toHaveLength(0);
    eased();
    await answering;
    await vi.waitFor(() => expect(sent).toMatchObject([{ minutes: 45, goEasy: ["knees"] }]));
    sent[0].answer();
    await change;
  });

  it("goes again with Undo before the profile is back", async () => {
    const was = { ...training.value };
    const answering = answerLifeEvent("sore", "keep");
    await vi.waitFor(() => expect(api.answerLife).toHaveBeenCalled());
    eased();
    await answering;
    const undo = saveTraining(was);
    await waited();
    expect(sent).toMatchObject([{ goEasy: [] }]);
    sent[0].answer();
    await undo;
  });
});
