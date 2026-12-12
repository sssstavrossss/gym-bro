import { expect, test, type Page } from "@playwright/test";

// Back after a break, Up next asks once how the plan goes on (docs/training.md → Long breaks). A real break needs a
// plan older than weeks of history, which the server's rules and tests cover (PlanReturnTests); here the plan comes
// back with the break added, and the answers go to the real API where it can take them.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

type Back = { days: number; lastWorkout: string; choice: string | null } | null;

async function setup(page: Page) {
  const oid = `e2e-plan-return-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  const state = { back: { days: 35, lastWorkout: "2026-10-28", choice: null } as Back };
  const withBack = async (body: unknown) => ({ ...(body as object), back: state.back });
  await page.route("**/api/plan", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json() as { plan: unknown; plans: unknown[] };
    const plans = state.back ? await Promise.all(json.plans.map(withBack)) : json.plans;
    await route.fulfill({ response, json: { ...json, plan: plans[0] ?? null, plans } });
  });
  // The server would say there's no break to answer for; it answers here as it would after one. The plan it's about
  // comes as ?planId=.
  await page.route("**/api/plan/return?*", async (route) => {
    const plan = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan;
    state.back = state.back && { ...state.back, choice: route.request().method() === "PUT" ? route.request().postDataJSON().choice : null };
    await route.fulfill({ json: await withBack(plan) });
  });
  return { oid, state };
}

test("Back after a break: Up next asks, Start the block again with Change, and End the plan confirms", async ({ page }) => {
  await setup(page);
  await page.goto("/train");

  const next = page.locator("[data-up-next]");
  await expect(next.locator("[data-plan-return-title]")).toHaveText("Back to your plan?");
  await expect(next).toContainText("5 weeks since your last workout · you were at week 1 of 6");
  const choices = next.locator("[data-return-choice]");
  await expect(choices).toHaveCount(4);
  await expect(choices.first()).toContainText("Start the block again");
  await expect(choices.nth(1)).toContainText("Week 1 of 6 · Full body A");
  await expect(next).toContainText("Lifts ease in either way");
  // No Start or Skip while it asks.
  await expect(next.getByRole("button", { name: "Start Full body A" })).toHaveCount(0);

  await choices.first().click();
  await expect(next.locator("[data-plan-return]")).toHaveCount(0);
  await expect(next.getByRole("button", { name: "Start Full body A" })).toBeVisible();
  // Change asks again, until the first workout back.
  await next.locator("[data-plan-return-change]").click();
  await expect(next.locator("[data-plan-return]")).toBeVisible();

  // End the plan asks first; Keep leaves it.
  await next.locator('[data-return-choice="end"]').click();
  const confirm = next.locator("[data-plan-return-end]");
  await expect(confirm).toContainText("End your plan?");
  await confirm.getByRole("button", { name: "Keep" }).click();
  await expect(confirm).toHaveCount(0);
  await next.locator('[data-return-choice="end"]').click();
  await next.locator("[data-plan-return-end-confirm]").click();
  await expect(page.locator("[data-up-next]")).toHaveCount(0);
  await expect(page.locator("[data-plan-card]")).toContainText("Make a plan");
});

test("Back after a break: Make a new plan opens New plan filled in from this one and starts over", async ({ page }) => {
  const { state } = await setup(page);
  await page.goto("/train");

  const next = page.locator("[data-up-next]");
  await next.locator('[data-return-choice="new"]').click();
  const sheet = page.getByRole("dialog", { name: "New plan" });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("[data-plan-new]")).toBeVisible();
  // A plan made now is made during the break: nothing more to ask.
  state.back = null;
  const saved = page.waitForRequest((request) => request.url().endsWith("/api/plan") && request.method() === "PUT");
  await sheet.locator("[data-plan-save]").click();
  expect((await saved).postDataJSON()).toMatchObject({ goal: "muscle", weekdays: [0, 2, 4], easeIn: true, startOver: true });
  await expect(sheet).toBeHidden();
  await expect(next.locator("[data-plan-return]")).toHaveCount(0);
  await expect(next).toContainText("Full body A");
});
