import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LifeEntry } from "../src/lib/life";
import type { Plan, PlanAnswers } from "../src/lib/plan";
import { easyOn, trainingAfter, type TrainingSettings } from "../src/lib/training";

// Your training (README → Your training) changed from three places over a bad connection, in orders nobody would think
// to write down: taps, plans and Go easy for good, with answers that come late, in another order or never.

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
const { answerLifeEvent, life } = await import("../src/state/life");

const RUNS = 1000;
const START: TrainingSettings = {
  followDiet: true, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], warmUp: false, coolDown: false, priorities: [],
};
const SORE = { id: "sore", kind: "sore", joints: ["knees"] } as unknown as LifeEntry;

/** What the server has. */
let account: TrainingSettings;
/** The longest the server took, and the ones it took whose answer got lost. */
let longest: number;
let lost: Set<number>;
/** The requests on their way. `reach` has the server take it; `answer` and `fail` are what the app hears. */
let requests: { reach: () => void; answer: () => void; fail: () => void }[];

const request = (write: (was: TrainingSettings) => TrainingSettings, answer: () => unknown) => new Promise((resolve, reject) => {
  requests.push({
    reach: () => { account = write(account); longest = Math.max(longest, account.minutes); },
    answer: () => resolve(answer()),
    fail: () => reject(new ServerUnreachable()),
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  plan.plans = [];
  life.events = [SORE];
  api.getPlans.mockResolvedValue({ plans: [] });
  api.getProfile.mockImplementation(async () => ({ profile: { training: { ...account } } }));
  api.putSettings.mockImplementation((body: { training: TrainingSettings }) => request(() => body.training, () => ({ training: body.training })));
  api.putPlan.mockImplementation((answers: PlanAnswers) => request((was) => trainingAfter(answers, was), () => ({ ...answers, id: "plan", kind: "gym", workouts: [] }) as unknown as Plan));
  api.answerLife.mockImplementation(() => request((was) => easyOn(was, SORE.joints), () => [SORE]));
});
afterEach(() => { vi.useRealTimers(); });

/** The same numbers for the same seed (mulberry32). */
function dice(seed: number) {
  return (sides: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % sides;
  };
}

/** One run: what was done, and what's wrong at the end of it. */
async function run(seed: number): Promise<string[]> {
  const roll = dice(seed);
  const did: string[] = [];
  const wrong: string[] = [];
  const said: Promise<unknown>[] = [];
  account = { ...START };
  profile.saved = { training: { ...account } } as unknown as typeof profile.saved;
  lost = new Set();
  longest = 0;
  // Each change of the length is a minute longer, so what the server took last can be told.
  let length = 100;
  // Taps less than 400 ms apart are saved together and share one answer, which is about all of them: a plan can have
  // brought one of two lengths, or the length and not the hips.
  let together = { taps: 0 };
  let tappedAt = -Infinity;
  const tap = (next: Partial<TrainingSettings>) => {
    if (Date.now() - tappedAt >= 400) together = { taps: 0 };
    tappedAt = Date.now();
    together.taps++;
    return saveTraining({ ...training.value, ...next });
  };
  const listen = (minutes: number, save: Promise<string | null>, excused: () => boolean) => said.push(save.then((error) => {
    if (!error && longest < minutes) wrong.push(`${minutes} min never reached the server, and nothing was said`);
    if (error && !excused() && account.minutes === minutes && !lost.has(minutes)) wrong.push(`${minutes} min is on the server, but "${error}"`);
  }));
  const acts: [string, () => void][] = [
    ["length", () => { length += 1; const save = tap({ minutes: length }), shared = together; listen(length, save, () => shared.taps > 1); }],
    ["hips", () => { said.push(tap({ goEasy: training.value.goEasy.includes("hips") ? training.value.goEasy.filter((joint) => joint !== "hips") : [...training.value.goEasy, "hips"] })); }],
    ["plan", () => {
      if (plan.saving) return;
      // A plan starts from what Your training shows, and its length may be changed.
      const minutes = roll(2) ? ++length : training.value.minutes;
      // One that couldn't be saved says so, even when a change after it took its answers along.
      listen(minutes, savePlan({ ...training.value, minutes, goal: "muscle", weekdays: [0, 2], easeIn: null, split: null }, null), () => true);
    }],
    ["knees", () => { said.push(answerLifeEvent("sore", "keep")); }],
  ];
  const settle = async () => {
    const at = roll(requests.length);
    const [one] = requests.splice(at, 1);
    const how = roll(4);
    if (how > 1) { did.push(`answer ${at}`); one.reach(); one.answer(); }
    // With none beside it there's nothing to tell the app that it was taken after all.
    else if (how && requests.length) { did.push(`lose ${at}`); one.reach(); lost.add(account.minutes); one.fail(); }
    else { did.push(`fail ${at}`); one.fail(); }
    await vi.advanceTimersByTimeAsync(0);
  };
  for (let step = 0; step < 14; step++) {
    const [name, act] = acts[roll(acts.length)];
    if (roll(2)) { did.push(name); act(); }
    const wait = [0, 100, 500, 11_000][roll(4)];
    did.push(`${wait} ms`);
    await vi.advanceTimersByTimeAsync(wait);
    if (requests.length && roll(2)) await settle();
  }
  while (await vi.advanceTimersByTimeAsync(11_000), requests.length) await settle();
  await Promise.all(said);
  await vi.advanceTimersByTimeAsync(0);
  const [shown, has] = [training.value, account].map((each) => JSON.stringify(each, Object.keys(START).sort()));
  if (shown !== has) wrong.push(`shown ${shown}\nserver ${has}`);
  return wrong.length ? [`seed ${seed}: ${did.join(", ")}`, ...wrong] : [];
}

it("shows what the server has in the end, and says so when it hasn't taken a change, whatever the order", async () => {
  const wrong: string[][] = [];
  for (let seed = 1; seed <= RUNS; seed++) {
    const found = await run(seed);
    if (found.length) wrong.push(found);
  }
  expect(wrong.length, `${wrong.length} went wrong\n${wrong.sort((a, b) => a[0].length - b[0].length).slice(0, 4).map((each) => each.join("\n")).join("\n\n")}`).toBe(0);
});
