import { beforeEach, expect, it, vi } from "vitest";

// Which answers api.ts cachedJson keeps on the phone for offline.
const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/offline/cache", () => ({
  rememberAnswer: async (path: string, body: unknown) => { kept.set(path, body); },
  recallAnswer: async (path: string) => kept.get(path) ?? null,
  updateAnswer: async (path: string, change: (old: unknown) => unknown) => {
    const body = change(kept.get(path) ?? null);
    if (body !== null) kept.set(path, body);
  },
}));
vi.mock("../src/state/connection", () => ({ noteAnswer: () => {}, noteNoAnswer: () => {} }));
vi.mock("../src/auth/e2e", () => ({ e2eSession: () => ({ oid: "kept-answers" }) }));

const { answerLife, getProfile, listRecentFoods, putPlan, putProfile, putSettings } = await import("../src/api");
type ProfileBody = Parameters<typeof putProfile>[0];

/** Requests on their way, in the order they were sent. */
let sent: { answer: (revision: number) => void; reply: (body: object) => void; fail: () => void }[] = [];

beforeEach(() => {
  kept.clear();
  sent = [];
  vi.stubGlobal("fetch", () => new Promise((resolve, reject) => {
    const reply = (body: object) => resolve(new Response(JSON.stringify(body)));
    sent.push({
      reply,
      answer: (revision) => reply({ foods: [], revision }),
      fail: () => reject(new TypeError("Failed to fetch")),
    });
  }));
});

it("doesn't keep an answer that comes in after that of a later request (#537)", async () => {
  const first = listRecentFoods();
  const second = listRecentFoods();
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].answer(11);
  await second;
  sent[0].answer(10);
  expect(await first).toMatchObject({ revision: 10 });

  const offline = listRecentFoods();
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  sent[2].fail();
  expect(await offline).toMatchObject({ revision: 11 });
});

it("keeps an earlier request's answer while a later one has none", async () => {
  const first = listRecentFoods();
  const second = listRecentFoods();
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].fail();
  await expect(second).rejects.toThrow();
  sent[0].answer(10);
  await first;
  expect(kept.get("/api/foods/recents")).toMatchObject({ revision: 10 });
});

it("puts a saved setting in the profile kept for offline, and only that one", async () => {
  kept.set("/api/profile", { profile: { homeHidden: null, macrosHidden: ["fats"] }, citation: "kept" });
  const saving = putSettings({ homeHidden: ["foods"] });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  sent[0].reply({ homeHidden: ["foods"], macrosHidden: null });
  await saving;

  const offline = getProfile();
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].fail();
  expect(await offline).toEqual({ profile: { homeHidden: ["foods"], macrosHidden: ["fats"] }, citation: "kept" });
});

it("puts a saved plan's answers in the profile kept for offline, and a profile asked for before is asked again", async () => {
  const before = { minutes: 60, experience: "some", equipment: ["gym"], goEasy: ["knees"], warmUp: false, coolDown: false, priorities: [], followDiet: false };
  kept.set("/api/profile", { profile: { goal: "lose", training: before } });
  const loading = getProfile();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const saving = putPlan({
    goal: "muscle", weekdays: [0, 2], minutes: 45, experience: "some", equipment: ["gym"], goEasy: [], easeIn: null, split: null, warmUp: true, coolDown: false, priorities: [],
  }, "UTC", null);
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].reply({ id: "plan", workouts: [] });
  await saving;

  sent[0].reply({ profile: { goal: "lose", training: before } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  sent[2].fail();
  expect(await loading).toEqual({ profile: { goal: "lose", training: { ...before, minutes: 45, goEasy: [], warmUp: true } } });
});

it("puts Go easy for good's joints in the profile kept for offline, and a profile asked for before is asked again", async () => {
  const before = { minutes: 60, experience: "some", equipment: ["gym"], goEasy: ["hips"], warmUp: false, coolDown: false, priorities: [], followDiet: false };
  const after = { ...before, goEasy: ["hips", "knees"] };
  kept.set("/api/profile", { profile: { training: before } });
  const loading = getProfile();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const answering = answerLife("sore", "keep");
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].reply({ events: [{ id: "other", joints: ["elbows"] }, { id: "sore", joints: ["knees"] }] });
  await answering;

  sent[0].reply({ profile: { training: before } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(kept.get("/api/profile")).toEqual({ profile: { training: after } });
  sent[2].reply({ profile: { training: after } });
  expect(await loading).toEqual({ profile: { training: after } });
});

it("keeps the profile as it was saved for offline", async () => {
  kept.set("/api/profile", { profile: { goal: "lose" } });
  const saving = putProfile({ goal: "gain" } as ProfileBody);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  sent[0].reply({ profile: { goal: "gain" } });
  await saving;
  expect(kept.get("/api/profile")).toEqual({ profile: { goal: "gain" } });
});

it("asks for the profile again when a setting was saved while the profile was being saved", async () => {
  const saving = putProfile({ goal: "gain" } as ProfileBody);
  const setting = putSettings({ homeHidden: ["foods"] });
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].reply({ homeHidden: ["foods"] });
  await setting;
  sent[0].reply({ profile: { goal: "gain", homeHidden: null } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  sent[2].reply({ profile: { goal: "gain", homeHidden: ["foods"] } });
  expect(await saving).toEqual({ profile: { goal: "gain", homeHidden: ["foods"] } });
  expect(kept.get("/api/profile")).toEqual({ profile: { goal: "gain", homeHidden: ["foods"] } });
});

it("counts the profile as saved when asking for it again fails", async () => {
  const saving = putProfile({ goal: "gain" } as ProfileBody);
  const setting = putSettings({ homeHidden: ["foods"] });
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].reply({ homeHidden: ["foods"] });
  await setting;
  sent[0].reply({ profile: { goal: "gain", homeHidden: null } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  kept.clear();
  sent[2].fail();
  expect(await saving).toMatchObject({ profile: { goal: "gain" } });
});

it("asks for the profile again when a setting was saved while it was on its way", async () => {
  kept.set("/api/profile", { profile: { homeHidden: null } });
  const loading = getProfile();
  const saving = putSettings({ homeHidden: ["foods"] });
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  sent[1].reply({ homeHidden: ["foods"] });
  await saving;
  sent[0].reply({ profile: { homeHidden: null } });
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  expect(kept.get("/api/profile")).toEqual({ profile: { homeHidden: ["foods"] } });
  sent[2].reply({ profile: { homeHidden: ["foods"], weightUnit: "lb" } });
  expect(await loading).toEqual({ profile: { homeHidden: ["foods"], weightUnit: "lb" } });
});
