import { beforeEach, expect, it, vi } from "vitest";

// Which answers api.ts cachedJson keeps on the phone for offline.
const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/offline/cache", () => ({
  rememberAnswer: async (path: string, body: unknown) => { kept.set(path, body); },
  recallAnswer: async (path: string) => kept.get(path) ?? null,
}));
vi.mock("../src/state/connection", () => ({ noteAnswer: () => {}, noteNoAnswer: () => {} }));
vi.mock("../src/auth/e2e", () => ({ e2eSession: () => ({ oid: "kept-answers" }) }));

const { listRecentFoods } = await import("../src/api");

/** Requests on their way, in the order they were sent. */
let sent: { answer: (revision: number) => void; fail: () => void }[] = [];

beforeEach(() => {
  kept.clear();
  sent = [];
  vi.stubGlobal("fetch", () => new Promise((resolve, reject) => {
    sent.push({
      answer: (revision) => resolve(new Response(JSON.stringify({ foods: [], revision }))),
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
