import { expect, test, type Page } from "@playwright/test";
import { editPlan, openPlanView } from "./planView";

// A plan's own sheet and Past plans (docs/training.md, Plan history): Your plans on Train opens the plan's workouts
// and its history; a version opens as it was; ending a plan moves it to Past plans, where it can be used again
// (asking first when a plan is running) or deleted.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-history-${Date.now()}-${test.info().project.name}`;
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
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

test("Your plans opens the plan's workouts and history; ended, it's under Past plans to use again or delete", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: "UTC" },
  });
  expect(made.status(), await made.text()).toBe(201);
  // One workout changed by hand: a second version.
  const plan = await made.json() as { workouts: { id: string; exercises: { exerciseId: string }[] }[] };
  const upperA = plan.workouts[0];
  const edited = await page.request.put(`/api/plan/workouts/${upperA.id}`, { headers: headers(oid), data: { exercises: upperA.exercises.slice(0, -1) } });
  expect(edited.ok(), await edited.text()).toBeTruthy();
  await page.goto("/train");

  // Train: the plan as one row, where it is; no workout list, and no Past plans yet.
  const card = page.locator("[data-plan-card]");
  await expect(card.locator("h2")).toHaveText("Your plans");
  await expect(card.locator("[data-plan-where]")).toHaveText("Block 1 · week 1 of 6 · Upper A next");
  await expect(card).toContainText("Muscle · Upper / Lower · 4 days · 60 min");
  await expect(card.locator("[data-plan-workout]")).toHaveCount(0);
  await expect(card.locator("[data-past-plans]")).toHaveCount(0);

  // Its sheet: the workouts, the next one marked.
  const view = await openPlanView(page);
  const sheet = page.getByRole("dialog", { name: "Upper / Lower" });
  await expect(sheet.locator("[data-plan-view-sub]")).toContainText("Muscle · Upper / Lower · 4 days · 60 min · since");
  await expect(view.locator("[data-plan-workout]")).toHaveCount(4);
  await expect(view.locator('[data-plan-workout="Upper A"]')).toHaveAttribute("aria-current", "step");
  await expect(view.locator('[data-plan-workout="Upper A"] [data-plan-edited]')).toHaveText("Edited by you");

  // History: where it is now, the change, the start; each version opens as it was.
  await view.getByRole("radio", { name: "History" }).click();
  await expect(view.locator("[data-plan-stats]")).toContainText("2 versions");
  const rows = view.locator("[data-plan-history-row]");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Block 1 · week 1 of 6");
  await expect(rows.nth(0)).toContainText("Upper A next");
  await expect(rows.nth(1)).toContainText("You changed Upper A");
  await expect(rows.nth(1)).toContainText("No workouts with it yet");
  await expect(rows.nth(2)).toContainText("Started");
  await view.locator('[data-plan-see="1"]').click();
  await expect(sheet.locator("[data-plan-view-sub]")).toContainText("Version 1 · from");
  const first = view.locator('[data-plan-version] [data-plan-workout="Upper A"]');
  await expect(first).toContainText(`${upperA.exercises.length} exercises`);
  await expect(sheet.getByRole("button", { name: "Edit plan" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Back to History" }).click();
  await expect(rows).toHaveCount(3);

  // Edit plan opens over it and Back comes back to it, on the same tab.
  await editPlan(page);
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await edit.locator("[data-plan-back]").click();
  await expect(edit).toBeHidden();
  await expect(rows).toHaveCount(3);

  // End the plan: it moves to Past plans.
  await editPlan(page);
  await edit.getByRole("button", { name: "End plan" }).click();
  await expect(edit.getByRole("alertdialog", { name: "End your plan?" })).toContainText("It moves to Past plans with its history");
  await edit.getByRole("alertdialog").getByRole("button", { name: "End plan" }).click();
  await expect(page.getByText("Plan ended · it's under Past plans")).toBeVisible();
  await expect(card.locator("[data-see-plan]")).toBeVisible();
  await expect(card.locator("[data-past-plans]")).toContainText("Past plans · 1");

  // Past plans: when, how much, how it ended. Its workouts are read only.
  await card.locator("[data-past-plans]").click();
  const past = page.getByRole("dialog", { name: "Past plans" });
  await expect(past.locator('[data-past-plan="Upper / Lower"] [data-past-plan-end]')).toHaveText("Ended by you");
  await past.locator('[data-past-plan="Upper / Lower"]').click();
  await expect(view.locator("[data-plan-workout]")).toHaveCount(4);
  await expect(view.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await view.getByRole("radio", { name: "History" }).click();
  await expect(rows.first()).toContainText("Ended by you");

  // Use again, with nothing running: it starts at once, from week 1.
  await sheet.locator("[data-plan-again]").click();
  await expect(page.getByText("Upper / Lower starts again from week 1")).toBeVisible();
  await expect(card.locator("[data-plan-where]")).toHaveText("Block 1 · week 1 of 6 · Upper A next");
  await expect(card.locator("[data-past-plans]")).toContainText("Past plans · 1");

  // Use the same past plan again while one runs: it asks, then the running one is replaced.
  await card.locator("[data-past-plans]").click();
  await past.locator('[data-past-plan="Upper / Lower"]').click();
  await sheet.locator("[data-plan-again]").click();
  await expect(sheet.locator("[data-plan-again-confirm]")).toContainText("This ends Upper / Lower. It moves to Past plans with its history.");
  await sheet.locator("[data-plan-again-yes]").click();
  await expect(card.locator("[data-past-plans]")).toContainText("Past plans · 2");
  await card.locator("[data-past-plans]").click();
  await expect(past.locator("[data-past-plan-end]")).toHaveText(["Replaced by Upper / Lower", "Ended by you"]);

  // Delete one: it asks, and Past plans has one left.
  await past.locator("[data-past-plan]").first().click();
  await view.locator("[data-plan-delete]").click();
  await view.locator("[data-plan-delete-yes]").click();
  await expect(page.getByText("Upper / Lower deleted · its workouts stay in History")).toBeVisible();
  await expect(past.locator("[data-past-plan]")).toHaveCount(1);
  const left = await (await page.request.get("/api/plans/past", { headers: headers(oid) })).json() as unknown[];
  expect(left).toHaveLength(1);
});
