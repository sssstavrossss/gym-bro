import { expect, settled, test, type Page } from "./base";

// Logging and links (docs/training.md → Logging and links): a plan that logs just the session has Log it in Up next,
// which saves the time and how it felt and moves the plan on; a workout done outside the plan is offered to it on
// Workout done, and History says Link? until it's answered.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const tinyWebp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
test.beforeEach(async ({ page }) => {
  await page.route("**/*.webp", (route) => route.fulfill({ contentType: "image/webp", body: tinyWebp }));
  await page.route(/^https:\/\/(i\.ytimg\.com|www\.youtube-nocookie\.com)\//, (route) => route.abort());
});

async function setup(page: Page) {
  const oid = `e2e-plan-logging-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    return { zone, today: format(new Date()), weekday: (new Date().getDay() + 6) % 7 };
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
  // Today is one of its days, so Up next is due today.
  const made = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4].map((n) => (when.weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "upper_lower", timeZone: when.zone },
  });
  expect(made.status(), await made.text()).toBe(201);
  const plan = (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()).plan;
  return { oid, ...when, plan };
}

test("just the session: the plan's way on its sheet, Log it from Up next, and History says how it felt", async ({ page }) => {
  const { plan } = await setup(page);
  const [first, second] = plan.workouts;
  await page.goto("/train");

  // The plan's sheet: What to log, for every workout unless one logs its own way.
  await page.locator('[data-plan-card] [data-plan-open="Upper / Lower"]').click();
  const view = page.getByRole("dialog", { name: "Upper / Lower" });
  await settled(view);
  const what = view.locator("[data-plan-log]");
  await expect(what).toContainText("For every Upper / Lower workout, unless the workout logs its own way.");
  await expect(what.getByRole("radio", { name: "Every set" })).toHaveAttribute("aria-checked", "true");
  await what.getByRole("radio", { name: "Just the session" }).click();
  await expect(page.getByText(/^Upper \/ Lower logs just the session · v\d+$/)).toBeVisible();
  await expect(view.locator(`[data-plan-workout="${first.name}"] [data-plan-log-tag]`)).toHaveText("Just the session · as the plan");
  await view.getByRole("button", { name: "Close" }).click();
  await expect(view).toBeHidden();

  // Up next: the usual time instead of the exercises, and Log it where Start was.
  const row = page.locator("[data-up-next-plan]").first();
  await expect(row.locator("[data-next-line]")).toHaveText(/^~\d+ min · just the session$/);
  await row.locator("[data-up-next-log]").click();
  const sheet = page.getByRole("dialog", { name: first.name });
  await settled(sheet);
  await expect(sheet.locator("[data-session-day]")).toHaveText(/^Today, /);
  // The note never takes the focus by itself (no keyboard on open).
  await expect(sheet.locator("[data-session-note]")).not.toBeFocused();
  await sheet.locator("[data-session-effort]").getByRole("radio", { name: "Hard" }).click();
  await sheet.locator("[data-session-note]").fill("Legs heavy");
  await sheet.locator("[data-session-save]").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(new RegExp(`^${first.name} done · \\d+ min`))).toBeVisible();

  // The plan moved on, and History has the session with how it felt.
  await expect(row.locator(".t-bodys").first()).toHaveText(second.name);
  const history = page.locator("[data-history-list] [data-workout-row]").first();
  await expect(history).toContainText(first.name);
  await expect(history).toContainText(/\d+ min · just the session · Hard/);
});

test("a workout outside the plan: how it felt and Count it on Workout done, and History's Link? until answered", async ({ page }) => {
  const { oid, zone, today, plan } = await setup(page);
  const bench = "barbell-bench-press-medium-grip";
  const id = crypto.randomUUID();
  const saved = await page.request.put(`/api/workouts/${id}`, {
    headers: headers(oid),
    data: {
      date: today, timeZone: zone, status: "done",
      sets: [{ exerciseId: bench, block: 0, type: "working", kg: 60, reps: 10, rir: 2, doneAt: new Date().toISOString() }],
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.goto("/train");
  const history = page.locator(`[data-workout-row="${id}"]`);
  await expect(history.locator("[data-link-ask]")).toHaveText("Link?");
  await history.click();
  const review = page.getByRole("dialog", { name: "Workout" });
  await settled(review);

  // How it felt: saved on the tap, no keyboard for the note until it's tapped.
  const feel = review.locator("[data-done-feel]");
  await expect(review.locator("[data-done-note]")).not.toBeFocused();
  await feel.getByRole("radio", { name: "Steady" }).click();
  await expect(feel.getByRole("radio", { name: "Steady" })).toHaveAttribute("aria-checked", "true");

  // Count it for the plan: as its next workout, then as an extra instead, with Undo.
  const offer = review.locator("[data-plan-offer]");
  await expect(offer).toContainText("Count it for Upper / Lower?");
  await expect(offer.locator('[data-link="instead"]')).toContainText(`As ${plan.workouts[0].name}`);
  await offer.locator('[data-link="extra"]').click();
  await expect(page.getByText("Counted as an extra for Upper / Lower")).toBeVisible();
  await expect(offer.locator('[data-link="extra"]')).toHaveAttribute("aria-checked", "true");

  const back = await (await page.request.get(`/api/workouts/${id}`, { headers: headers(oid) })).json();
  expect(back).toMatchObject({ effort: 5, planLink: "extra", plan: { id: plan.id } });

  await review.getByRole("button", { name: "Close" }).first().click();
  await expect(review).toBeHidden();
  await expect(history.locator("[data-link-ask]")).toHaveCount(0);
  await expect(history).toContainText("Steady");
});

test("a workout counted as one the plan has dropped since isn't said to be its next one", async ({ page }) => {
  const { oid, zone, today, weekday, plan } = await setup(page);
  const id = crypto.randomUUID();
  const saved = await page.request.put(`/api/workouts/${id}`, {
    headers: headers(oid),
    data: {
      date: today, timeZone: zone, status: "done",
      sets: [{ exerciseId: "barbell-bench-press-medium-grip", block: 0, type: "working", kg: 60, reps: 10, rir: 2, doneAt: new Date().toISOString() }],
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  async function opened() {
    await page.goto("/train");
    await page.locator(`[data-workout-row="${id}"]`).click();
    const review = page.getByRole("dialog").filter({ has: page.locator("[data-plan-offer]") });
    await settled(review);
    return review.locator("[data-plan-offer]");
  }
  const offer = await opened();
  await offer.locator('[data-link="instead"]').click();
  await expect(page.getByText(`Counted as ${plan.workouts[0].name}`)).toBeVisible();

  // A new split: none of the workouts the plan had is left.
  const changed = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 2, 4].map((n) => (weekday + n) % 7).sort((a, b) => a - b), minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "full_body", timeZone: zone },
  });
  expect(changed.ok(), await changed.text()).toBeTruthy();

  const later = await opened();
  const row = later.locator('[data-link="instead"]');
  await expect(row).toHaveAttribute("aria-checked", "true");
  await expect(row).toContainText("As one of its workouts");
});

test("a plan workout logs its own way: What to log and Usual time in its editor", async ({ page }) => {
  const { plan } = await setup(page);
  const first = plan.workouts[0];
  await page.goto("/train");
  await page.locator('[data-plan-card] [data-plan-open="Upper / Lower"]').click();
  const view = page.getByRole("dialog", { name: "Upper / Lower" });
  await settled(view);
  await view.locator(`[data-plan-workout="${first.name}"] button`).first().click();

  const editor = page.getByRole("dialog", { name: `Edit ${first.name}` });
  await settled(editor);
  const what = editor.locator("[data-plan-workout-log]");
  await expect(what.locator("[data-plan-workout-log-note]")).toHaveText("As the plan: Upper / Lower logs every set. It follows the plan if that changes.");
  await expect(editor.locator("[data-plan-workout-minutes]")).toHaveCount(0);
  await what.getByRole("radio", { name: "Just the session" }).click();
  await expect(what.locator("[data-plan-workout-log-note]")).toHaveText("Its own: just the session, whatever Upper / Lower logs.");
  await expect(editor.locator("[data-plan-workout-minutes]")).toBeVisible();
  await editor.locator("[data-plan-workout-save]").click();
  await expect(page.getByText(`Saved ${first.name}`)).toBeVisible();

  await settled(view);
  await expect(view.locator(`[data-plan-workout="${first.name}"] [data-plan-log-tag]`)).toHaveText("Just the session · its own");
  await expect(view.locator(`[data-plan-workout="${plan.workouts[1].name}"] [data-plan-log-tag]`)).toHaveText("Every set · as the plan");
});
