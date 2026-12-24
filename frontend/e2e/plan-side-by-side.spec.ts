import { expect, settled, test, type Page } from "./base";

// Plans side by side (docs/training.md → Plans side by side): a gym plan's heavy legs and a run plan's key run on the
// same day clash. Train marks the day and lists the clash; Fix offers lighter legs from the main plan, or Keep both,
// just for this week, with Undo. The plan's sheet has the Main plan switch and each workout's tag.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** A gym plan and a Cardio plan, both training today or on the `days` given for today's weekday: the gym's first workout heavy legs, the run a key run. */
async function setup(page: Page, days = (today: number) => ({ gym: [today], run: [today] })) {
  const oid = `e2e-plan-side-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today, weekday: (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7 };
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
  const gym = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: days(when.weekday).gym, minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "full_body", timeZone: when.zone },
  });
  expect(gym.status(), await gym.text()).toBe(201);
  const made = await gym.json();
  const first = made.workouts[0];
  // Heavy legs, by hand if the rules read it otherwise; its squats, hinges and lunges are what lighter legs eases.
  const tagged = await page.request.put(`/api/plan/workouts/${first.id}/load`, { headers: headers(oid), data: { load: "legs" } });
  expect(tagged.ok(), await tagged.text()).toBeTruthy();
  expect(((await tagged.json()).loads[first.id].legs ?? []).length).toBeGreaterThan(0);
  const run = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { kind: "cardio", name: "Running", log: "session", weekdays: days(when.weekday).run, workouts: [{ id: null, name: "Long run", minutes: 70 }], timeZone: when.zone, add: true },
  });
  expect(run.status(), await run.text()).toBe(201);
  return { oid, lift: first.name as string, workouts: made.workouts as { id: string; name: string }[], when };
}

test("a clash on Train, fixed with lighter legs or kept, just this week", async ({ page }) => {
  const { lift } = await setup(page);
  await page.goto("/train");

  // The day is marked on the strip and the clash is listed, with Fix.
  await expect(page.locator("[data-clash-day]")).toHaveCount(1);
  const line = page.locator("[data-clash]");
  await expect(line).toHaveCount(1);
  await expect(line.locator("[data-clash-pair]")).toContainText(`${lift} and Long run`);
  await expect(line).toContainText("Heavy legs and a key run on one day");
  // The first plan started is the main one.
  await expect(page.locator("[data-plan-main]")).toHaveCount(1);

  // Fix: the run plan gives way first; the main plan offers lighter legs; Keep both is last.
  await line.locator("[data-clash-fix]").click();
  const fix = page.getByRole("dialog", { name: "Fix a clash" });
  await settled(fix);
  await expect(fix.locator("[data-fix-who]")).toContainText("Running gives way first");
  await expect(fix.locator("[data-fix-option]").last()).toHaveAttribute("data-fix-option", "keep");
  await fix.locator('[data-fix-option="lighter"]').click();
  await expect(fix.locator("[data-fix-apply]")).toHaveText(/^Lighter legs on /);
  await fix.locator("[data-fix-apply]").click();
  await expect(fix).toBeHidden();

  // Lighter legs: no clash, and the workout says so. Undo brings the clash back.
  const toast = page.locator(".toast").filter({ hasText: "done" });
  await expect(toast).toContainText(/Lighter legs on \w+: done/);
  await expect(line).toHaveCount(0);
  await expect(page.locator("[data-clash-day]")).toHaveCount(0);
  await expect(page.getByText("lighter legs").first()).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(line).toHaveCount(1);

  // Keep both: the line goes for this week, and stays gone after a reload.
  await line.locator("[data-clash-fix]").click();
  await settled(fix);
  await fix.locator('[data-fix-option="keep"]').click();
  await fix.locator("[data-fix-apply]").click();
  await expect(page.locator(".toast").filter({ hasText: "Kept both, this week" })).toBeVisible();
  await expect(line).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-plan-open]").first()).toBeVisible();
  await expect(page.locator("[data-clash]")).toHaveCount(0);
});

test("the plan's sheet has Main plan and each workout's tag; the editor sets a tag by hand", async ({ page }) => {
  const { lift } = await setup(page);
  await page.goto("/train");

  // Running: not main; making it main moves the Main tag to it.
  const rows = page.locator("[data-plan-open]");
  await rows.filter({ hasText: "Running" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Running" });
  await settled(sheet);
  const main = sheet.locator("[data-plan-main-switch]");
  await expect(main).toHaveAttribute("aria-checked", "false");
  await expect(sheet.locator("[data-plan-load]").first()).toContainText("Key run");
  await main.click();
  await expect(page.locator(".toast").filter({ hasText: "Running is your main plan" })).toBeVisible();
  await expect(main).toHaveAttribute("aria-checked", "true");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(rows.filter({ hasText: "Running" }).locator("[data-plan-main]")).toHaveCount(1);

  // The gym workout: tagged heavy legs by hand; the editor says so, and Not heavy takes the clash away.
  await rows.filter({ hasNotText: "Running" }).first().click();
  const gym = page.getByRole("dialog").filter({ has: page.locator("[data-plan-main-switch]") });
  await settled(gym);
  await expect(gym.locator("[data-plan-load]").first()).toContainText("Heavy legs");
  await gym.getByRole("button", { name: `Edit ${lift},` }).first().click();
  const editor = page.getByRole("dialog", { name: `Edit ${lift}` });
  await settled(editor);
  const tag = editor.locator("[data-plan-workout-load]");
  await expect(tag.getByRole("radio", { name: "Heavy legs" })).toHaveAttribute("aria-checked", "true");
  await tag.getByRole("radio", { name: "Not heavy" }).click();
  await expect(tag.locator("[data-plan-workout-load-read]")).toContainText("Read from the workout");
  await editor.locator("[data-plan-workout-save]").click();
  await expect(editor).toBeHidden();
  await expect(page.locator(".toast").filter({ hasText: `Saved ${lift}` })).toBeVisible();
});

test("Edit plan's days clash as the workouts come on Train, not as the plan first had them", async ({ page }) => {
  // Mondays and Thursdays, and the run on Fridays. The heavy legs start on the Monday.
  const { oid, lift, workouts, when } = await setup(page, () => ({ gym: [0, 3], run: [4] }));
  const other = await page.request.put(`/api/plan/workouts/${workouts[1].id}/load`, { headers: headers(oid), data: { load: "none" } });
  expect(other.ok(), await other.text()).toBeTruthy();
  // As many done before today as leave the heavy legs coming on the Thursday, as a missed day does.
  const count = when.weekday >= 1 && when.weekday <= 3 ? 2 : 1;
  for (let place = 0; place < count; place++) {
    const date = new Date(`${when.today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - count + place);
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date: date.toISOString().slice(0, 10), timeZone: when.zone, name: workouts[place].name, status: "done", planWorkoutId: workouts[place].id, sequencePosition: place },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.goto("/train");
  await page.locator("[data-plan-open]").filter({ hasNotText: "Running" }).first().click();
  await page.locator("[data-plan-edit]").click();
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);

  await expect(edit.locator("[data-days-clash-line]")).toContainText(`Thu ${lift} → Fri Long run`);
  // The days it offers have none.
  await edit.locator("[data-days-clash-use]").click();
  await expect(edit.locator("[data-days-clash-none]")).toContainText("No clashes with Running");
});

test("a run plan gets days beside two plans whose heavy legs clash with each other", async ({ page }) => {
  // The gym plan's two workouts and the run each come every week on the same days, one of them today.
  const { oid, lift, when } = await setup(page, (today) => ({ gym: [today, (today + 3) % 7].sort(), run: [today] }));
  // A Hybrid plan with heavy legs today too.
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", kind: "hybrid", split: "custom", weekdays: [when.weekday], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: when.zone, add: true },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { workouts } = await made.json();
  const tagged = await page.request.put(`/api/plan/workouts/${workouts[0].id}/load`, { headers: headers(oid), data: { load: "legs" } });
  expect(tagged.ok(), await tagged.text()).toBeTruthy();
  await page.goto("/train");

  // Train lists the run's two clashes; the one between the two legs workouts is the third.
  await expect(page.locator("[data-clash]").last()).toContainText("and 1 more");
  await page.locator("[data-clash]").filter({ hasText: `${lift} and Long run` }).locator("[data-clash-fix]").click();
  const fix = page.getByRole("dialog", { name: "Fix a clash" });
  await settled(fix);
  // The nearest day for the run that has no legs on it or the day before.
  const day = (at: number) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][at];
  const better = day(when.weekday ? when.weekday - 1 : 2);
  await expect(fix.locator("[data-fix-usual]")).toContainText(`Running on ${better} instead of ${day(when.weekday)} has no clash at all.`);

  // Change days opens Edit plan, which offers the same day.
  await fix.locator("[data-fix-days]").click();
  const edit = page.getByRole("dialog", { name: "Edit plan" });
  await settled(edit);
  await expect(edit.locator("[data-days-clash-line]")).toContainText(`and 1 more. ${better} has none.`);
  await edit.locator("[data-days-clash-use]").click();
  await expect(edit.locator("[data-days-clash-none]")).toContainText("No clashes with");
  // The other two still clash, so the line is about this plan's days alone.
  await expect(edit.locator("[data-days-clash-none]")).toContainText("These days put no heavy legs the day before a key run.");
});
