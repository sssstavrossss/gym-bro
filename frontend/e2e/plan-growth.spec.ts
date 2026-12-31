import { expect, settled, test, type Page } from "./base";
import { openPlanView } from "./planView";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

/** A user with a 4-day Upper / Lower plan, Balanced unless told otherwise, at maintenance (on a cut the steps would hold). */
async function setup(page: Page, priorities: string[] = []): Promise<string> {
  const oid = `e2e-plan-growth-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "maintain",
      rateKgPerWeek: null, goalWeightKg: 83.6, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  const plan = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], priorities, timeZone: when.zone },
  });
  expect(plan.ok(), await plan.text()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

test("Priorities: picked in Your training, then the plan grows them after Update plan", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");

  await page.locator("[data-training-card] [data-training-open]").click();
  const sheet = page.getByRole("dialog", { name: "Your training" });
  await settled(sheet);
  await expect(sheet.locator("[data-priorities-summary]")).toHaveText("Balanced");
  await sheet.locator("[data-priorities-row]").click();

  // Its own screen: Balanced, or picks. Pick priorities with none picked can't be kept.
  const screen = page.getByRole("dialog", { name: "Priorities" });
  await expect(screen.locator("[data-priorities]")).toBeVisible();
  await expect(screen.locator("[data-priorities-done]")).toBeEnabled();
  await screen.getByRole("radio", { name: "Pick priorities" }).click();
  await expect(screen.locator("[data-priorities-done]")).toBeDisabled();
  await expect(screen.locator("[data-priorities-head]")).toHaveText("Pick up to 2 groups");

  // The box keeps its height, so picking moves nothing under it.
  const box = await screen.locator("[data-priorities-effect]").boundingBox();
  await screen.locator('[data-priority="group:chest"]').click();
  await screen.locator('[data-priority="group:arms"]').click();
  await screen.locator('[data-priority="group:legs"]').click();
  await expect(page.getByText("Up to 2 groups. Tap one off first.")).toBeVisible();
  await screen.locator('[data-priority="group:arms"]').click();
  await screen.getByRole("radio", { name: "Muscles" }).click();
  // Chest is in the Chest group already: shown on, not pickable.
  await screen.locator('[data-priority="muscle:chest"]').click();
  await expect(page.getByText("Chest is already picked, as a group.")).toBeVisible();
  await screen.locator('[data-priority="muscle:biceps"]').click();
  await expect(screen.locator("[data-priorities-head]")).toHaveText("Growing chest and biceps");
  expect((await screen.locator("[data-priorities-effect]").boundingBox())?.y).toBe(box?.y);
  await expect(screen.locator("[data-priorities-done]")).toBeEnabled();
  await screen.locator("[data-priorities-done]").click();

  await expect(sheet.locator("[data-priorities-summary]")).toHaveText("Chest, Biceps");
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.training.priorities)
    .toEqual(["group:chest", "muscle:biceps"]);

  // The plan doesn't grow them until it's updated; Update plan keeps the workouts.
  await expect(sheet.locator("[data-training-plan-note]")).toContainText("doesn't grow chest and biceps yet.");
  await sheet.locator("[data-training-update]").click();
  const update = page.getByRole("dialog", { name: "Update plan" });
  await settled(update);
  await expect(update.locator("[data-plan-update]")).toContainText("Priorities change only sets and order. The workouts stay, with your edits.");
  await expect(update.locator("[data-plan-update-answers]")).toContainText("PrioritiesBalancedChest, Biceps");
  await expect(update.locator('[data-plan-volume="Chest"]')).toContainText("→");
  await expect(update.locator('[data-plan-volume="Biceps"]')).toBeVisible();
  await expect(update.locator("[data-plan-update-workout]").first()).toContainText("Steps up:");
  await update.locator("[data-plan-update-save]").click();
  await expect(update).toBeHidden();
  await expect(page.getByText("Plan updated")).toBeVisible();
  const saved = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan;
  expect(saved.priorities).toEqual(["group:chest", "muscle:biceps"]);

  // Your plans says so; the plan's sheet says how, and each workout's exercises by week.
  await expect(page.locator("[data-plan-card]")).toContainText("grows chest, biceps");
  const view = await openPlanView(page);
  await expect(view.locator("[data-plan-grows]")).toContainText("Grows chest and biceps: sets step up in weeks 3 and 5.");
  await expect(view.locator("[data-plan-steps]").first()).toContainText("→");
});

test("Priorities: leaving Pick priorities with nothing picked keeps what was saved", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");

  await page.locator("[data-training-card] [data-training-open]").click();
  const sheet = page.getByRole("dialog", { name: "Your training" });
  await settled(sheet);
  await sheet.locator("[data-priorities-row]").click();
  const screen = page.getByRole("dialog", { name: "Priorities" });
  await expect(screen.locator("[data-priorities]")).toBeVisible();
  await screen.getByRole("radio", { name: "Pick priorities" }).click();
  await screen.locator("[data-priorities-back]").click();
  await expect(sheet.locator("[data-priorities-summary]")).toHaveText("Balanced");
  expect((await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.training?.priorities ?? []).toEqual([]);
});

test("Priorities: an exercise they brought in stays swapped, and stays out once removed", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page, ["muscle:traps", "muscle:biceps"]);
  const planned = async (name: string): Promise<string[]> => {
    const { plan } = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
    return plan.workouts.find((item: { name: string }) => item.name === name).exercises.map((item: { exerciseId: string }) => item.exerciseId).sort();
  };
  const [upperA, upperB] = [await planned("Upper A"), await planned("Upper B")];
  expect(upperA).toEqual(expect.arrayContaining(["dumbbell-shrug", "dumbbell-bicep-curl"]));
  await page.goto("/train");

  await openPlanView(page);
  await page.getByRole("button", { name: "Edit Upper A" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit Upper A" });
  const shrug = sheet.locator('[data-plan-exercise="dumbbell-shrug"]');
  const line = await shrug.locator("[data-plan-exercise-line]").innerText();
  await shrug.getByRole("button", { name: /Dumbbell Shrug/ }).first().click();
  await shrug.locator("[data-plan-swap]").click();
  await page.getByRole("dialog", { name: "Swap Dumbbell Shrug" }).getByRole("button", { name: "Swap to Barbell Shrug", exact: true }).click();
  await expect(sheet.locator('[data-plan-exercise="barbell-shrug"] [data-plan-exercise-line]')).toHaveText(line);
  const curl = sheet.locator('[data-plan-exercise="dumbbell-bicep-curl"]');
  await curl.getByRole("button", { name: /Dumbbell Bicep Curl/ }).first().click();
  await curl.getByRole("button", { name: "Remove Dumbbell Bicep Curl" }).click();
  await sheet.locator("[data-plan-workout-save]").click();
  await expect(page.getByText("Saved Upper A")).toBeVisible();

  const edited = upperA.filter((id) => id !== "dumbbell-bicep-curl").map((id) => (id === "dumbbell-shrug" ? "barbell-shrug" : id)).sort();
  await expect((await openPlanView(page)).locator('[data-plan-workout="Upper A"]')).toContainText("Barbell Shrug");
  expect(await planned("Upper A")).toEqual(edited);
  expect(await planned("Upper B")).toEqual(upperB);
});
