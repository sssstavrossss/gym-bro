import { expect, test, type Locator, type Page } from "@playwright/test";
import { addPlan } from "./planView";

// Several plans at once, one of each kind (docs/training.md → Several plans): a Hyrox plan runs beside a gym plan,
// each with its own row in Up next; a second gym plan takes over from the first; ending one keeps the other.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-several-${Date.now()}-${test.info().project.name}`;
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
    data: { goal: "muscle", weekdays: [0, 2, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "upper_lower", timeZone: when.zone },
  });
  expect(made.status(), await made.text()).toBe(201);
  return oid;
}

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

/** Picks exactly these days (Monday = 0) on the plan sheet's day picker. */
async function pickDays(sheet: Locator, days: number[]) {
  const buttons = sheet.locator("[data-plan-days] button");
  for (const day of days) {
    if ((await buttons.nth(day).getAttribute("aria-pressed")) !== "true") await buttons.nth(day).click();
  }
  for (let day = 0; day < 7; day++) {
    if (!days.includes(day) && (await buttons.nth(day).getAttribute("aria-pressed")) === "true") await buttons.nth(day).click();
  }
}

test("a Hyrox plan runs beside Upper / Lower, a second gym plan takes over, and ending one keeps the other", async ({ page }) => {
  const oid = await setup(page);
  await page.goto("/train");

  const card = page.locator("[data-plan-card]");
  await expect(card.locator("[data-plan-open]")).toHaveCount(1);

  // + Add: Add a plan opens on Hybrid, the first kind with no plan running, and says it runs beside Upper / Lower.
  await card.locator("[data-plan-add]").click();
  const add = page.getByRole("dialog", { name: "Add a plan" });
  await settled(add);
  await expect(add.getByRole("radio", { name: "Hybrid" })).toHaveAttribute("aria-checked", "true");
  await expect(add.locator("[data-plan-add-note]")).toContainText("Upper / Lower");
  await add.getByRole("radio", { name: "Gym" }).click();
  await expect(add.locator("[data-plan-add-note]")).toContainText("Upper / Lower");
  await add.getByRole("button", { name: "Close" }).click();
  await expect(add).toBeHidden();
  // Hybrid: Hyrox is another kind, so it runs beside, and Upper / Lower's days are marked.
  const sheet = await addPlan(page, card.locator("[data-plan-add]"), "Hybrid");
  await expect(sheet.locator("[data-plan-kind-note]")).toHaveText("A Hybrid plan. It runs beside Upper / Lower, on the same week.");
  await expect(sheet.locator('[data-plan-days] button[aria-label$="Upper / Lower\'s day"]')).toHaveCount(3);
  await pickDays(sheet, [1, 4]);
  await expect(sheet.locator("[data-plan-days-note]")).toHaveText("Mon Wed Fri are Upper / Lower's. Fri would have both: fine. With legs that day, lift first, or 6 hours apart.");
  await sheet.locator("[data-plan-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Plan made", { exact: true })).toBeVisible();

  // Both plans: a row each on Your plans and in Up next, each with its own Start or Add.
  await expect(card.locator("[data-plan-open]")).toHaveCount(2);
  await expect(card.locator('[data-plan-open="Hyrox"]')).toContainText("Hyrox · 2 days · 60 min");
  const next = page.locator("[data-up-next]");
  await expect(next.locator("[data-up-next-plan]")).toHaveCount(2);
  await expect(next.locator('[data-up-next-plan="Upper / Lower"]')).toContainText("Upper / Lower · Week 1 of 6");
  await expect(next.locator('[data-up-next-plan="Hyrox"]')).toContainText("Hyrox · Week 1 of 6");
  await expect(next.locator("[data-week-span]")).toBeVisible();
  let saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(saved.plans.map((item: { split: string }) => item.split)).toEqual(["upper_lower", "hyrox"]);

  // Another gym plan takes over from Upper / Lower, which moves to Past plans; Hyrox stays.
  await addPlan(page, card.locator("[data-plan-add]"), "Gym");
  await expect(sheet.getByRole("radiogroup", { name: "Goal" }).getByRole("radio", { name: "Hyrox" })).toHaveCount(0);
  await sheet.getByRole("radiogroup", { name: "Goal" }).getByRole("radio", { name: "Strength" }).click();
  await expect(sheet.locator("[data-plan-kind-note]")).toHaveText("A Gym plan. It takes over from Upper / Lower, which moves to Past plans with its history.");
  // Hyrox's days are marked now, not the plan it takes over from.
  await expect(sheet.locator('[data-plan-days] button[aria-label$="Hyrox\'s day"]')).toHaveCount(2);
  await pickDays(sheet, [0, 2, 4]);
  await sheet.locator("[data-plan-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Plan made · Upper / Lower is under Past plans")).toBeVisible();
  await expect(card.locator("[data-plan-open]")).toHaveCount(2);
  await expect(card.locator("[data-past-plans]")).toContainText("Past plans · 1");
  saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(saved.plans).toHaveLength(2);
  expect(saved.plans[1].split).toBe("hyrox");

  // Ending Hyrox keeps the gym plan.
  await card.locator('[data-plan-open="Hyrox"]').click();
  const view = page.getByRole("dialog", { name: "Hyrox" });
  await settled(view);
  await view.locator("[data-plan-edit]").click();
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);
  await edit.getByRole("button", { name: "End plan" }).click();
  await edit.getByRole("alertdialog").getByRole("button", { name: "End plan" }).click();
  await expect(page.getByText("Plan ended · it's under Past plans")).toBeVisible();
  await expect(card.locator("[data-plan-open]")).toHaveCount(1);
  await expect(card.locator('[data-plan-open="Hyrox"]')).toHaveCount(0);
  await expect(card.locator("[data-past-plans]")).toContainText("Past plans · 2");
  await expect(next.locator("[data-up-next-plan]")).toHaveCount(1);
  await expect(next.locator("[data-week-span]")).toHaveCount(0);
});
