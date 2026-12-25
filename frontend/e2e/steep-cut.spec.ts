import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "./base";
import { execFileSync } from "node:child_process";

// Steep cuts (docs/training.md → Steep cuts; #324): how far under your burn you eat, on Home's diet row and its sheet,
// Profile's Rate and Recalculate.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** The cut and its burn are this many days old. */
const DAYS = 28;

/** Losing at `rate` for four weeks on a measured burn, eating `kcal` a day, with a workout each Monday and Thursday. */
async function setup(page: Page, { rate, kcal }: { rate: number; kcal: number }) {
  await page.goto("/");
  const oid = `e2e-cut-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate((count) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const today = format(new Date());
    const at = new Date(`${today}T12:00:00Z`);
    const back = (days: number) => new Date(at.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const monday = (at.getUTCDay() + 6) % 7;
    return {
      zone, today,
      food: Array.from({ length: count - 7 }, (_, index) => back(index + 1)),
      workouts: [1, 2, 3, 4, 5, 6, 7].flatMap((weeks) => [back(monday + weeks * 7), back(monday + weeks * 7 - 3)]),
    };
  }, DAYS);
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: rate, goalWeightKg: 78, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
    "-c", `UPDATE profiles SET created_at = created_at - interval '${DAYS} days' WHERE user_id = '${oid}'`,
    // A burn away from the formula's was measured, and its spread is small.
    "-c", `UPDATE target_history SET effective_date = effective_date - ${DAYS}, burn_sd_kcal = 40, formula_tdee = formula_tdee - 20 WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  await Promise.all(when.food.map(async (date) => {
    const saved = await page.request.post("/api/log-entries", {
      headers: headers(oid),
      data: { idempotencyKey: `${oid}-${date}`, localDate: date, timeZone: when.zone, time: "12:00", name: "Fictional day", kcal, protein: 165, fat: 50, carbs: 150 },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }));
  for (const date of when.workouts) {
    const lift = (exerciseId: string, kg: number) =>
      Array.from({ length: 3 }, () => ({ exerciseId, block: 0, type: "working", kg, reps: 6, rir: 2, doneAt: new Date().toISOString() }));
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: when.zone, kind: "strength", status: "done", sets: [...lift("barbell-squat", 120), ...lift("bent-over-barbell-row", 80)] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return oid;
}

const targetOf = async (page: Page, oid: string) =>
  (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()) as { profile: { rateKgPerWeek: number }; targets: { kcal: number } };

/** Home's diet row, on the Strength page. */
async function dietRow(page: Page) {
  await page.goto("/today");
  const row = page.locator('[data-home-training] [data-page="strength"] button[data-diet-row]');
  await expect(row).toContainText("Cutting since");
  return row;
}

async function axe(page: Page, selector: string) {
  const found = await new AxeBuilder({ page }).include(selector).analyze();
  expect(found.violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
}

/** Nothing in it runs past the screen's edge. */
const fits = async (place: Locator) =>
  expect(await place.evaluate((el) => [...el.querySelectorAll("*")].filter((node) => !node.closest("svg, .sr-only") && node.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);

test("a steep cut is said on Home, and a slower rate from its sheet can be undone", async ({ page }) => {
  const oid = await setup(page, { rate: 0.75, kcal: 1900 });
  const row = await dietRow(page);
  await expect(row).toContainText("kcal a day under your burn");
  await expect(row.locator("[data-steep]")).toHaveText("steep");
  const rowBox = (await row.boundingBox())!;

  await row.click();
  const dialog = page.getByRole("dialog", { name: "Your cut" });
  const sheet = dialog.locator("[data-cut-sheet]");
  await expect(sheet.locator("[data-cut-title]")).toHaveText("Steep for building muscle");
  await expect(dialog).toContainText("last 3 weeks");
  await expect(sheet.locator('[data-cut-line="Target"]')).toContainText("steep");
  await expect(sheet.locator('[data-cut-line="Eaten"]')).toContainText("1,900 a day, 21 of 21 days");
  await expect(sheet.locator('[data-cut-line="Strength"]')).toContainText("Steady since");
  await axe(page, "[data-cut-sheet]");

  // It starts on the quickest rate that isn't steep. Trying others moves nothing, and the rate it has can't be picked.
  const rates = sheet.getByRole("radiogroup", { name: "Rate, kg a week" });
  await expect(rates.getByRole("radio")).toHaveText(["0.25", "0.5", "0.75"]);
  await expect(rates.getByRole("radio", { name: "0.5" })).toBeChecked();
  // The sheet has slid in all the way.
  await expect.poll(async () => { const box = await sheet.boundingBox(); await page.waitForTimeout(50); return (await sheet.boundingBox())!.y === box!.y; }).toBe(true);
  const top = (await sheet.boundingBox())!.y;
  await rates.getByRole("radio", { name: "0.25" }).click();
  expect((await sheet.boundingBox())!.y).toBeCloseTo(top, 0);
  await rates.getByRole("radio", { name: "0.75" }).click();
  await expect(dialog.locator("[data-cut-change]")).toBeDisabled();

  await rates.getByRole("radio", { name: "0.5" }).click();
  await dialog.getByRole("button", { name: "Change to 0.5 kg" }).click();
  await expect(dialog).toBeHidden();
  const after = await targetOf(page, oid);
  expect(after.profile.rateKgPerWeek).toBe(0.5);
  await expect(page.getByText(`0.5 kg a week from today · ${after.targets.kcal.toLocaleString("en-US")} kcal`)).toBeVisible();
  await expect(row).toContainText("kcal a day under planned, from today");
  await expect(row.locator("[data-steep]")).toHaveCount(0);
  expect((await row.boundingBox())!.height).toBeCloseTo(rowBox.height, 0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row.locator("[data-steep]")).toHaveText("steep");
  expect((await targetOf(page, oid)).profile.rateKgPerWeek).toBe(0.75);
});

test("Profile and Recalculate say it too, and keeping it quiets Home and Recalculate", async ({ page }) => {
  await setup(page, { rate: 0.75, kcal: 1900 });
  await page.goto("/profile");
  const goal = page.locator('section[aria-labelledby="goal-h"]');
  const under = goal.locator("[data-rate-under]");
  await expect(under).toContainText(/\d{3} kcal a day under your burn, \d\d%/);
  await expect(under.locator("[data-steep]")).toHaveText("steep");
  await axe(page, 'section[aria-labelledby="goal-h"]');
  const height = (await goal.boundingBox())!.height;
  for (const [rate, steep] of [["0.5", 0], ["1.0", 1], ["0.75", 1]] as const) {
    await goal.getByRole("radiogroup", { name: "Rate" }).getByRole("radio", { name: rate, exact: true }).click();
    await expect(under.locator("[data-steep]")).toHaveCount(steep);
    expect((await goal.boundingBox())!.height).toBeCloseTo(height, 0);
  }

  await page.goto("/today?recalculate=1");
  const recalculate = page.getByRole("dialog", { name: "Recalculate" });
  await expect(recalculate.locator("[data-steep]")).toHaveText("Steep for building muscle. Slower rates are in Profile.");

  const row = await dietRow(page);
  await row.click();
  await page.getByRole("dialog", { name: "Your cut" }).getByRole("button", { name: "Keep 0.75 kg" }).click();
  await expect(page.getByText("Kept at 0.75 kg a week for this cut")).toBeVisible();
  await expect(row.locator("[data-steep]")).toHaveCount(0);
  // It's kept on the account, and the sheet still says how it is and offers the slower rates.
  await page.reload();
  await expect(row).toContainText("kcal a day under your burn");
  await expect(row.locator("[data-steep]")).toHaveCount(0);
  await row.click();
  const dialog = page.getByRole("dialog", { name: "Your cut" });
  await expect(dialog.locator("[data-cut-title]")).toHaveText("Steep for building muscle");
  await expect(dialog.locator("[data-cut-keep]")).toHaveCount(0);
  await expect(dialog.locator("[data-cut-change]")).toBeEnabled();
  await page.goto("/today?recalculate=1");
  await expect(recalculate.locator("[data-derivation]")).toContainText(/− [\d,]+ \(\d+%\) to lose 0\.75 kg a week/);
  await expect(recalculate.locator("[data-steep]")).toHaveCount(0);
});

test("eating well under a target that's fine points at the food, not the rate", async ({ page }) => {
  await setup(page, { rate: 0.5, kcal: 1850 });
  const row = await dietRow(page);
  await expect(row.locator("[data-steep]")).toHaveText("steep");
  await row.click();
  const dialog = page.getByRole("dialog", { name: "Your cut" });
  await expect(dialog.locator('[data-cut-line="Eaten"]')).toContainText("short");
  await expect(dialog.locator("[data-cut-short]")).toContainText("Eat to your target.");
  await expect(dialog.locator("[data-cut-pace]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Leave it be" }).click();
  await expect(page.getByText("Left as it is for this cut")).toBeVisible();
  await expect(row.locator("[data-steep]")).toHaveCount(0);
});

test("a change that can't be saved says so and changes nothing", async ({ page }) => {
  await setup(page, { rate: 0.75, kcal: 1900 });
  const row = await dietRow(page);
  await row.click();
  const dialog = page.getByRole("dialog", { name: "Your cut" });
  await page.route("**/api/profile", (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
  await dialog.locator("[data-cut-change]").click();
  await expect(dialog.getByRole("alert")).toHaveText("That needs a connection. Try again.");
  await expect(row.locator("[data-steep]")).toHaveCount(1);
});

/** The app reads the text size again when the window changes. */
async function largestText(page: Page) {
  await page.addStyleTag({ content: "html { font-size: 30px }" });
  await page.evaluate(() => dispatchEvent(new Event("resize")));
  await expect(page.locator("html")).toHaveClass(/dt-xl/);
}

test("the largest text fits", async ({ page }) => {
  await setup(page, { rate: 0.75, kcal: 1900 });
  const row = await dietRow(page);
  await largestText(page);
  await fits(row);
  await row.click();
  await fits(page.locator("[data-cut-sheet]"));
  await page.goto("/profile");
  await largestText(page);
  await expect(page.locator("[data-rate-under] [data-steep]")).toBeVisible();
  await fits(page.locator('section[aria-labelledby="goal-h"]'));
});
