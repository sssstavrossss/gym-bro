import { expect, test, type Page } from "@playwright/test";
import { addToWorkout } from "./timeline";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<void> {
  const oid = `e2e-system-back-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  const zone = when.zone;
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

test("system Back goes back one screen in the workout sheet, then closes it, then goes back a page", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");
  await page.getByRole("link", { name: "Train" }).click();
  await expect(page).toHaveURL(/\/train$/);

  await page.getByRole("button", { name: "Empty workout" }).click();
  const workout = page.getByRole("dialog", { name: "Workout" });
  await addToWorkout(page, "add-exercise");
  const add = page.getByRole("dialog", { name: "Add exercise" });
  await add.locator("[data-describe-workout]").click();
  await expect(page.getByRole("dialog", { name: "Describe a workout" })).toBeVisible();

  // Describe came from the picker: Back goes to the workout with the picker open again, then closes the picker.
  await page.goBack();
  await expect(add).toBeVisible();
  await expect(workout.locator("[data-timeline] [data-timeline-add]")).toBeVisible();
  await page.goBack();
  await expect(add).toHaveCount(0);
  await expect(workout.locator("[data-timeline] [data-timeline-add]")).toBeVisible();
  await page.goBack();
  await expect(workout).toHaveCount(0);
  await expect(page).toHaveURL(/\/train$/);
  // Nothing open: Back is the browser's own again.
  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
});

test("system Back closes a sheet opened over another first, and × leaves no step behind", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");
  await page.getByRole("link", { name: /Profile/ }).click();
  await expect(page).toHaveURL(/\/profile$/);

  await page.getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.locator("[data-zone-row]").click();
  await expect(page.getByRole("dialog", { name: "Time zone" })).toBeVisible();
  await page.goBack();
  await expect(settings.locator("[data-zone-row]")).toBeVisible();

  // Your training opens over Settings: Back takes it off and leaves Settings as it was.
  await settings.locator("[data-training-row]").click();
  const training = page.getByRole("dialog", { name: "Your training" });
  await expect(training).toBeVisible();
  await page.goBack();
  await expect(training).toHaveCount(0);
  await expect(settings).toBeVisible();
  await page.goBack();
  await expect(settings).toHaveCount(0);
  await expect(page).toHaveURL(/\/profile$/);

  // Closed with ×, Settings leaves nothing for Back to undo: Back goes back a page at once.
  await page.getByRole("button", { name: "Settings" }).click();
  // WebKit can drop a tap while the sheet is still sliding in, so tap until it goes.
  await expect(async () => {
    await settings.getByRole("button", { name: "Close" }).click({ timeout: 2000 });
    await expect(settings).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
});
