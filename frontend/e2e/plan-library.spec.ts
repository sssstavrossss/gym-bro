import { expect, test, type Locator, type Page } from "@playwright/test";

// The plan library (docs/training.md → The plan library): written plans, fitted to Your training, from Add a plan
// → Pick a plan or Explore → Plans; Use this plan starts one, and its toast's Undo puts back what it replaced.
function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-library-${Date.now()}-${test.info().project.name}`;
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
  // A Full body plan on Mon Wed Fri; then Your training is a home gym, 45 minutes, easy on knees.
  const plan = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: when.zone },
  });
  expect(plan.ok(), await plan.text()).toBeTruthy();
  const settings = await page.request.put("/api/profile/settings", {
    headers: headers(oid),
    data: { training: { minutes: 45, experience: "some", equipment: ["home"], goEasy: ["knees"], warmUp: false, coolDown: false, priorities: [] } },
  });
  expect(settings.ok(), await settings.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

/** The plans on Train's card, by name. */
const planNames = (card: Locator) => card.locator("[data-plan-open]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-plan-open")));

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

test("Pick a plan: one height for every kind, a written plan fitted to you, started, then undone", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");
  await expect.poll(() => planNames(card)).toEqual(["Full body"]);

  // Add a plan keeps one height: Gym's four ways and Cardio's three take the same room.
  await card.locator("[data-plan-add]").click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await add.getByRole("radio", { name: "Gym" }).click();
  await expect(add.locator("[data-plan-add-way]")).toHaveCount(4);
  await expect(add.locator('[data-plan-add-way="pick"]')).toContainText("5 written plans, fitted to your kit and time");
  const tall = await add.locator("[data-plan-add-sheet]").evaluate((el) => el.getBoundingClientRect().height);
  for (const kind of ["Hybrid", "Cardio", "Mobility"]) {
    await add.getByRole("radio", { name: kind }).click();
    expect(await add.locator("[data-plan-add-sheet]").evaluate((el) => el.getBoundingClientRect().height)).toBe(tall);
  }
  await expect(add.locator("[data-plan-add-way]")).toHaveCount(3);
  await add.getByRole("radio", { name: "Gym" }).click();
  await add.locator('[data-plan-add-way="pick"]').click();

  // The library on Gym, from Add: no splits built from your answers, and ‹ goes back to Add a plan.
  const sheet = page.getByRole("dialog", { name: "Plans" });
  await settled(sheet);
  await expect(sheet.locator("[data-library-plan]")).toHaveCount(5);
  await expect(sheet.locator("[data-plan-kind]")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Back to Add a plan" }).click();
  await settled(add);
  await add.locator('[data-plan-add-way="pick"]').click();
  await settled(sheet);

  // First steps, fitted: the leg press is a machine and loads the knees; the days are Full body's.
  await sheet.locator('[data-library-plan="first-steps"]').click();
  const first = page.getByRole("dialog", { name: "First steps" });
  await expect(first.locator("[data-library-detail]")).toBeVisible();
  await expect(first.locator("[data-library-fit]")).toContainText("Fitted to you");
  await expect(first.locator("[data-library-fit]")).toContainText("easy on knees");
  await expect(first.locator("[data-library-workout]")).toHaveCount(2);
  await expect(first.locator('[data-library-days] [aria-pressed="true"]')).toHaveCount(3);
  await expect(first.locator("[data-library-days-note]")).toHaveText("Made for 3 days.");
  await expect(first.locator("[data-plan-using]")).toContainText("Home gym · 45 min");
  await expect(first.locator("[data-library-note]")).toContainText("It takes over from Full body");

  // A fourth day: the workouts keep taking turns.
  await first.getByRole("button", { name: "Sunday", exact: true }).click();
  await expect(first.locator("[data-library-days-note]")).toContainText("With 4, the workouts keep taking turns");
  await first.getByRole("button", { name: "Sunday", exact: true }).click();

  // Use this plan: it replaces Full body, from the library; Undo puts Full body back.
  await first.locator("[data-library-use]").click();
  await expect(first).toBeHidden();
  await expect(page.getByText(/^First steps starts .* · Full body is under Past plans$/)).toBeVisible();
  await expect.poll(() => planNames(card)).toEqual(["First steps"]);
  await expect(card).toContainText("Muscle · 3 days · 45 min · from the library");
  const started = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plans;
  expect(started.map((item: { source: string; library: string }) => [item.source, item.library])).toEqual([["library", "first-steps"]]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => planNames(card)).toEqual(["Full body"]);
  const back = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plans;
  expect(back.map((item: { split: string }) => item.split)).toEqual(["full_body"]);
});

test("Explore → Plans → Mobility: a written plan starts beside the gym plan, a workout a day", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");
  const card = page.locator("[data-plan-card]");

  await page.locator("[data-explore-plans]").click();
  const sheet = page.getByRole("dialog", { name: "Plans" });
  await settled(sheet);
  await sheet.getByRole("radio", { name: "Mobility" }).click();
  await expect(sheet.locator("[data-library-plan]")).toHaveCount(2);
  await expect(sheet.locator('[data-library-plan="desk-reset"]')).toContainText("~10 min · Fits: no kit needed");
  await sheet.locator('[data-library-plan="desk-reset"]').click();

  const desk = page.getByRole("dialog", { name: "Desk reset" });
  await expect(desk.locator("[data-library-fit]")).toContainText("Nothing to change");
  await expect(desk.locator('[data-library-days] [aria-pressed="true"]')).toHaveCount(5);
  await expect(desk.locator('[data-library-days] button[aria-label$="Full body\'s day"]')).toHaveCount(3);
  await expect(desk.locator("[data-library-days-note]")).toContainText("Mon, Wed, Fri would have both");
  // Two days: the one workout comes twice a week.
  for (const day of ["Monday", "Tuesday", "Wednesday"]) await desk.getByRole("button", { name: new RegExp(`^${day}`) }).click();
  await expect(desk.locator("[data-library-days-note]")).toHaveText("Made for 5 days. With 2, Desk reset comes twice a week. Fri would have both: fine, if you have the time.");
  await desk.locator("[data-library-use]").click();
  await expect(desk).toBeHidden();

  await expect.poll(() => planNames(card)).toEqual(["Full body", "Desk reset"]);
  await expect(card).toContainText("Mobility · 2 days · ~10 min · from the library");
  const plans = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plans;
  const mobility = plans.find((item: { kind: string }) => item.kind === "mobility");
  expect([mobility.weekdays, mobility.workouts.length, mobility.source]).toEqual([[3, 4], 2, "library"]);
});
