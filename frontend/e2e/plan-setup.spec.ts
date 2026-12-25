import { expect, settled, test, type Page } from "./base";
import { addPlan, openPlanView, editPlan } from "./planView";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 } });

async function setup(page: Page): Promise<string> {
  const oid = `e2e-plan-setup-${Date.now()}-${test.info().project.name}`;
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

test("A plan: answer the questions, see the preview, create it, edit it and end it", async ({ page }) => {
  await page.goto("/");
  const oid = await setup(page);
  await page.goto("/train");

  // No plan: one row, Make a plan. The rest is Your training, in its own card.
  const make = page.locator("[data-plan-card]");
  await expect(make).toContainText("Make a plan");
  await expect(make.locator("[data-plan-days]")).toHaveCount(0);
  await page.locator("[data-training-open]").click();
  const training = page.getByRole("dialog", { name: "Your training" });
  await settled(training);
  await training.getByRole("button", { name: "5 minutes less" }).click();
  await expect(training.locator("[data-training-minutes]")).toHaveText("55 min");
  await training.getByRole("button", { name: "Knees" }).click();
  await training.getByRole("button", { name: "Dumbbells" }).click();
  await training.getByRole("button", { name: "Full gym" }).click();
  await training.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("[data-training-card]")).toContainText("Dumbbells · 55 min · Some experience");

  // Make one: goal and days in the sheet, then the plan before it starts, with its week and each workout's days.
  // Three days make a full-body plan, a fourth makes it Upper / Lower.
  // Make one opens Add a plan: Gym, Build it for me.
  const sheet = await addPlan(page, make.getByRole("button", { name: "Make one" }));
  const preview = sheet.locator("[data-plan-preview]");
  await expect(preview).toContainText("Full body");
  await sheet.getByRole("button", { name: "Thursday" }).click();
  await expect(sheet.getByRole("button", { name: "Thursday" })).toHaveAttribute("aria-pressed", "true");
  await expect(preview).toContainText("Upper / Lower");
  await expect(sheet.locator("[data-plan-new-workout]")).toHaveCount(4);
  // The days they come on, starting on the first to come (#503): Upper A first, then the others in turn.
  const weekday = await page.evaluate(() => (new Date().getDay() + 6) % 7);
  const wait = (day: number) => (day - weekday + 7) % 7;
  const coming = [0, 2, 3, 4].sort((a, b) => wait(a) - wait(b)).map((day) => "Mon Tue Wed Thu Fri Sat Sun".split(" ")[day]);
  for (const [at, name] of ["Upper A", "Lower A", "Upper B", "Lower B"].entries()) {
    await expect(sheet.locator(`[data-plan-new-workout="${name}"] [data-plan-new-days]`)).toHaveText(at ? coming[at] : new RegExp(`^${coming[0]} · First, `));
  }
  const starts = (await sheet.locator("[data-plan-new-first]").textContent())!.split("First, ")[1];
  await expect(sheet.locator('[data-plan-days] [aria-pressed="true"]')).toHaveCount(4);
  await expect(sheet.locator("[data-plan-week]")).toHaveCount(0);
  // Going easy on an area eases in.
  await expect(sheet.locator("[data-plan-block-note]")).toContainText("The first 2 weeks ease in.");
  await expect(sheet.getByText("check with them before you start")).toBeVisible();

  // Finishing at the top: Start this plan sits in the top bar before ×; Build your own stays at the bottom, by the thumb.
  const start = sheet.getByRole("button", { name: "Start this plan" });
  await expect(sheet.locator(".hdr").getByRole("button", { name: "Start this plan" })).toBeVisible();
  const startBox = (await start.boundingBox())!;
  const closeBox = (await sheet.getByRole("button", { name: "Close", exact: true }).boundingBox())!;
  expect(startBox.x + startBox.width).toBeLessThanOrEqual(closeBox.x);
  expect(Math.abs(startBox.y + startBox.height / 2 - (closeBox.y + closeBox.height / 2))).toBeLessThan(2);
  await expect(sheet.locator(".sheet-foot").getByRole("button", { name: "Build your own" })).toBeVisible();
  await expect(sheet.locator(".sheet-foot [data-plan-save]")).toHaveCount(0);

  await sheet.locator("[data-plan-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Plan made")).toBeVisible();
  const card = page.locator("[data-plan-card]");
  await expect(card).toContainText("Muscle · Upper / Lower · 4 days · 55 min");
  await expect(page.locator("[data-up-next] [data-next-day]")).toHaveText(new RegExp(`^${starts}$`, "i"));
  // The workouts are in the plan's own sheet, from Your plans.
  const view = await openPlanView(page);
  await expect(view.locator("[data-plan-workout]")).toHaveCount(4);
  await expect(view.locator('[data-plan-workout="Upper A"]')).toContainText("exercises");

  const saved = await (await page.request.get("/api/plan", { headers: headers(oid) })).json();
  expect(saved.plan.equipment).toEqual(["dumbbells"]);
  expect(saved.plan.goEasy).toEqual(["knees"]);
  expect(saved.plan.weekdays).toEqual([0, 2, 3, 4]);

  // Edit: the plan's own answers come back, the rest is Your training, and a new split remakes the workouts.
  await editPlan(page);
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);
  await expect(edit.getByRole("radio", { name: "Muscle" })).toHaveAttribute("aria-checked", "true");
  await expect(edit.getByRole("button", { name: "Thursday" })).toHaveAttribute("aria-pressed", "true");
  await expect(edit.locator("[data-plan-using]")).toContainText("Dumbbells · 55 min · Some experience");
  await expect(edit.locator("[data-plan-training-changed]")).toHaveCount(0);
  // Edit plan has nothing to do at the bottom, so it has no bottom bar: Save plan is in the top bar.
  await expect(edit.locator(".hdr").getByRole("button", { name: "Save plan" })).toBeVisible();
  await expect(edit.locator(".sheet-foot")).toHaveCount(0);
  await edit.getByRole("button", { name: "Change split" }).click();
  await edit.getByRole("radio", { name: "Full body" }).click();
  await expect(edit.locator("[data-plan-preview]")).toContainText("Full body, 2 workouts in turn");
  await edit.locator("[data-plan-save]").click();
  await expect(page.getByText("Plan saved")).toBeVisible();
  await expect(card).toContainText("Muscle · Full body · 4 days · 55 min");
  // Saving goes back to the plan's sheet.
  await expect(view.locator("[data-plan-workout]")).toHaveCount(2);

  // Ending asks first.
  await editPlan(page);
  await settled(edit);
  await edit.getByRole("button", { name: "End plan" }).click();
  const confirm = edit.getByRole("alertdialog", { name: "End your plan?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "End plan" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByText("Plan ended")).toBeVisible();
  await expect(page.locator("[data-see-plan]")).toBeVisible();
  expect((await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan).toBeNull();
});
