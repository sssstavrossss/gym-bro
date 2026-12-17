import { expect, test, type Locator, type Page } from "@playwright/test";

// Sets counted across plans (docs/training.md → Plans side by side → Sets counted across plans): an Upper / Lower plan
// next to Hyrox, with Hyrox main. Each muscle's sets a week count across both, and the gym plan gives sets up where
// they're over the aim: its page shows them with Hyrox, its workouts and the editor say what gives way, Up next says
// how many sets fewer, and Hyrox's page has a line that opens it. Nothing is stored: making the gym plan main brings
// the sets back.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const GYM = "Upper / Lower";
const HYROX = "Hyrox on 3 days";

/** Upper / Lower on four days, the library's Hyrox on the other three, Hyrox made main. */
async function setup(page: Page): Promise<void> {
  const oid = `e2e-plan-across-${Date.now()}-${test.info().project.name}`;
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
  const gym = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], split: "upper_lower", timeZone: when.zone },
  });
  expect(gym.status(), await gym.text()).toBe(201);
  const hyrox = await page.request.post("/api/plans/library/hyrox-3", { headers: headers(oid), data: { weekdays: [2, 5, 6] } });
  expect(hyrox.status(), await hyrox.text()).toBe(201);
  const main = await page.request.put("/api/plan/main", { headers: headers(oid), data: { planId: (await hyrox.json()).id } });
  expect(main.ok(), await main.text()).toBeTruthy();
}

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

test("the plan that gives way: Up next, its page, its workouts and the editor; the main plan's line opens it", async ({ page }) => {
  await setup(page);
  await page.goto("/train");

  // Up next: Upper A leaves out the lateral raise while Hyrox runs.
  const next = page.locator(`[data-up-next-plan="${GYM}"]`);
  await expect(next.locator("[data-next-across]")).toHaveText(`3 sets fewer with ${HYROX}`);
  await expect(next).not.toContainText("Side Lateral Raise");

  // The plan's page: each muscle over the aim with Hyrox, what came off, and why it's still over.
  await page.locator(`[data-plan-open="${GYM}"]`).click();
  const sheet = page.getByRole("dialog", { name: GYM });
  await settled(sheet);
  await expect(sheet.locator("[data-plan-main-switch]")).toContainText(`${HYROX} is. On a clash, and for sets a week, this one gives way first.`);
  const panel = sheet.locator("[data-across]");
  await expect(panel).toContainText(`Sets a week, with ${HYROX}`);
  await expect(panel).toContainText("aim 10–14");
  const quads = panel.locator('[data-across-muscle="quads"]');
  await expect(quads.locator("[data-across-changes]")).toContainText("Leg Extensions 3 → 0");
  await expect(quads.locator("[data-across-still]")).toContainText("the least a plan keeps for a muscle. The stations in Hyrox on 3 days count, so legs get a lot.");
  await expect(panel.locator("[data-across-foot]")).toContainText(`${HYROX} is your main plan, so ${GYM} gives the sets up, accessories first`);
  await expect(sheet.locator('[data-across-workout="Lower A"]')).toContainText(`With ${HYROX}:`);
  await expect(sheet.locator('[data-across-workout="Lower A"]')).toContainText("Leg Extensions");

  // The editor: a note, and each exercise that gives way says so; its sets stay as set.
  await sheet.getByRole("button", { name: "Edit Lower A," }).click();
  const editor = page.getByRole("dialog", { name: "Edit Lower A" });
  await settled(editor);
  await expect(editor.locator("[data-plan-workout-across]")).toContainText(`sets fewer while ${HYROX} runs`);
  await expect(editor.locator("[data-plan-workout-across]")).toContainText("its stations work the same legs. What you set here stays");
  const extensions = editor.locator('[data-plan-exercise="leg-extensions"]');
  await expect(extensions.locator("[data-plan-exercise-across]")).toHaveText(`Left out while ${HYROX} runs`);
  await extensions.locator("button.phead").click();
  await expect(extensions.locator("[data-plan-sets]")).toHaveText("3");
  await expect(editor.locator('[data-plan-exercise="barbell-squat"] [data-plan-exercise-across]')).toHaveCount(0);
  await editor.getByRole("button", { name: "Close" }).click();
  await expect(editor).toBeHidden();

  // Hyrox's page: a line that opens the plan giving way.
  await page.locator(`[data-plan-open="${HYROX}"]`).click();
  const hyrox = page.getByRole("dialog", { name: HYROX });
  await settled(hyrox);
  const line = hyrox.locator("[data-across-main]");
  await expect(line).toContainText(`${GYM} gives up`);
  await expect(line).toContainText("aren't counted twice");
  await line.click();
  const back = page.getByRole("dialog", { name: GYM });
  await expect(back.locator("[data-across]")).toBeVisible();
  await back.getByRole("button", { name: "Close" }).click();
  await expect(back).toBeHidden();

  // Start: the workout comes without the lateral raise.
  await next.getByRole("button", { name: "Start Upper A" }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  await expect(workout).toBeVisible();
  await expect(workout.locator("[data-workout-exercise]")).toHaveCount(4);
  await expect(workout.locator('[data-workout-exercise="side-lateral-raise"]')).toHaveCount(0);
});

test("making the gym plan main brings its sets back", async ({ page }) => {
  await setup(page);
  await page.goto("/train");
  const next = page.locator(`[data-up-next-plan="${GYM}"]`);
  await expect(next.locator("[data-next-across]")).toBeVisible();

  await page.locator(`[data-plan-open="${GYM}"]`).click();
  const sheet = page.getByRole("dialog", { name: GYM });
  await settled(sheet);
  await sheet.locator("[data-plan-main-switch]").click();
  await expect(page.locator(".toast").filter({ hasText: `${GYM} is your main plan. On a clash, and for sets a week, ${HYROX} gives way first.` })).toBeVisible();
  await expect(sheet.locator("[data-across]")).toHaveCount(0);
  await expect(sheet.locator('[data-across-workout="Lower A"]')).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(next.locator("[data-next-across]")).toHaveCount(0);
  await expect(next).toContainText("Side Lateral Raise");
});
