import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Loaded before the page below is there: Vue takes one for a real one.
import "vue";
import type { Plan, PlanAnswers } from "../src/lib/plan";
import type { TrainingSettings } from "../src/lib/training";

// Saving Your training (README → Your training) while the profile loads again and while saves overlap.

const api = vi.hoisted(() => ({ putSettings: vi.fn(), putPlan: vi.fn(), getPlans: vi.fn() }));
vi.mock("../src/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/api")>()), ...api }));
vi.stubGlobal("window", {
  addEventListener() {},
  setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  clearTimeout: (timer: number) => clearTimeout(timer),
});
vi.stubGlobal("document", { addEventListener() {}, visibilityState: "visible" });

const { ServerUnreachable } = await import("../src/api");
const { profile } = await import("../src/state/profile");
const { savePlan } = await import("../src/state/plan");
const { saveTraining, training } = await import("../src/state/training");

const OLD: TrainingSettings = {
  followDiet: false, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], warmUp: false, coolDown: false, priorities: [],
};
const minutes = (value: number): TrainingSettings => ({ ...OLD, minutes: value });

/** What the server has, as a load of the profile brings it. */
let account: TrainingSettings;
const reload = () => { profile.saved = { training: { ...account } } as unknown as typeof profile.saved; };

/** Saves on their way, in the order they were sent. */
let sent: { minutes: number; answer: () => void; fail: () => void }[];
/** The moment after the last tap, when a change is sent. */
const waited = () => vi.advanceTimersByTimeAsync(400);

beforeEach(() => {
  vi.useFakeTimers();
  account = { ...OLD };
  reload();
  sent = [];
  api.putSettings.mockImplementation((body: { training: TrainingSettings }) => new Promise((resolve, reject) => {
    sent.push({
      minutes: body.training.minutes,
      answer: () => { account = body.training; resolve({ training: body.training }); },
      fail: () => reject(new ServerUnreachable()),
    });
  }));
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

it("keeps Growth follows your diet off when a plan is saved, which doesn't ask it", async () => {
  const answers: PlanAnswers = {
    goal: "muscle", weekdays: [0, 2], minutes: 45, experience: "some", equipment: ["gym"], goEasy: [], easeIn: null, split: null, warmUp: false, coolDown: false, priorities: [],
  };
  api.putPlan.mockResolvedValue({ ...answers, id: "plan", kind: "gym", workouts: [] } as unknown as Plan);
  expect(await savePlan(answers, null)).toBeNull();
  expect(training.value).toEqual({ ...OLD, minutes: 45 });
});
