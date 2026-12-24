import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";

// Stuck lifts (docs/training.md → Stuck lifts; #330): a lift that hasn't got stronger for six weeks of training is said
// so on Home's Strength chart, the lift's page, Progress's Strength list and Train's Up next.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const BENCH = "barbell-bench-press-medium-grip";
const BENCH_NAME = "Barbell Bench Press - Medium Grip";

interface Person {
  /** Each lift's kg a number of weeks back (1 is last week). */
  kg: (weeksAgo: number) => { bench: number; squat: number; row: number };
  /** How many weeks of training there are, up to last week. */
  weeks?: number;
  /** Weeks with no workout. */
  off?: number[];
  /** Losing weight since before the first workout, so the whole time is a cut. */
  cut?: boolean;
}

/** Bench has been the same for ten weeks; squat and row go on climbing. */
const flat: Person["kg"] = (weeksAgo) => ({ bench: 80 - Math.max(0, weeksAgo - 10) * 1.5, squat: 120 - weeksAgo * 1.5, row: 80 - weeksAgo });

/** A workout on the Monday and the Thursday of each week, and a plan with the bench in its next workout. */
async function setup(page: Page, { kg, weeks = 16, off = [], cut = false }: Person) {
  await page.goto("/");
  const oid = `e2e-plateau-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate((count) => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const today = format(new Date());
    const at = new Date(`${today}T12:00:00Z`);
    const monday = at.getTime() - ((at.getUTCDay() + 6) % 7) * 86_400_000;
    const day = (weeksAgo: number, weekday: number) => new Date(monday + (weekday - weeksAgo * 7) * 86_400_000).toISOString().slice(0, 10);
    return { zone, today, weeks: Array.from({ length: count }, (_, index) => ({ weeksAgo: count - index, days: [day(count - index, 0), day(count - index, 3)] })) };
  }, weeks);
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: cut ? "lose" : "maintain",
      rateKgPerWeek: cut ? 0.5 : 0, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  if (cut) {
    // The diet phases come from the targets' own days, so setup moves back past the first workout.
    execFileSync("psql", [
      "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
      "-c", `UPDATE profiles SET created_at = created_at - interval '${weeks * 7 + 7} days' WHERE user_id = '${oid}'`,
      "-c", `UPDATE target_history SET effective_date = effective_date - ${weeks * 7 + 7} WHERE user_id = '${oid}'`,
    ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  }
  for (const week of when.weeks.filter((item) => !off.includes(item.weeksAgo))) {
    const load = kg(week.weeksAgo);
    const lift = (exerciseId: string, weight: number) =>
      Array.from({ length: 3 }, () => ({ exerciseId, block: 0, type: "working", kg: weight, reps: 6, rir: 2, doneAt: new Date().toISOString() }));
    for (const date of week.days) {
      const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
        headers: headers(oid),
        data: {
          date, timeZone: when.zone, kind: "strength", status: "done",
          sets: [...lift(BENCH, load.bench), ...lift("barbell-squat", load.squat), ...lift("bent-over-barbell-row", load.row)],
        },
      });
      expect(saved.ok(), await saved.text()).toBeTruthy();
    }
  }
  const plan = await page.request.put("/api/plan", {
    headers: headers(oid),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: when.zone },
  });
  expect(plan.ok(), await plan.text()).toBeTruthy();
  const next = (await plan.json()).workouts[0] as { exercises: { exerciseId: string }[] };
  expect(next.exercises.map((exercise) => exercise.exerciseId)).toContain(BENCH);
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

const homeCard = async (page: Page) => {
  await page.goto("/today");
  const strength = page.locator('[data-home-training] [data-page="strength"]');
  await expect(strength.locator("[data-strength-summary] [data-num]")).not.toHaveText("–");
  return strength;
};

const strengthList = async (page: Page) => {
  await page.goto("/progress");
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Strength" }).click();
  const list = page.locator("[data-strength-lifts]");
  await expect(list.locator(`[data-lift="${BENCH}"]`)).toBeVisible();
  return list;
};

/** The bench's own page, from its row on Progress. */
const benchPage = async (page: Page) => {
  const list = await strengthList(page);
  await list.locator(`[data-lift="${BENCH}"] [data-lift-open]`).click();
  const numbers = page.locator("[data-exercise-numbers]");
  // Est. max is the first page. A level line has no height, so it's there rather than "visible".
  await expect(numbers.locator("[data-series-line]").first()).toBeAttached();
  return numbers;
};

/** Up next on Train, come to with the numbers loaded: it says a lift is stuck only when it knows as it's drawn. */
const upNext = async (page: Page) => {
  await strengthList(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Train" }).click();
  const row = page.locator("[data-up-next-plan]");
  await expect(row.locator("[data-next-line]")).toBeVisible();
  return row;
};

async function axe(page: Page, selector: string) {
  // The diet ribbon under Home's chart names itself on a plain div, which axe refuses; it isn't this feature's.
  const found = await new AxeBuilder({ page }).include(selector).exclude("[data-phases]").analyze();
  expect(found.violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
}

/** At the largest text size nothing runs past the screen's edge. */
async function largestText(page: Page, place: Locator) {
  await page.addStyleTag({ content: "html { font-size: 30px }" });
  await page.setViewportSize({ width: 390, height: 1400 });
  await expect(page.locator("html")).toHaveClass(/dt-xl/);
  const box = (await place.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await place.evaluate((el) => [...el.querySelectorAll("*")].filter((node) => !node.closest("svg, .sr-only") && node.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
}

test("a lift flat for two months is said so on Home, its page, Progress and Up next", async ({ page }) => {
  await setup(page, { kg: flat });

  // Home: the chest hatched and named beside the map, to a screen reader too.
  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note]")).toHaveText(/^Chest flat \d+ weeks$/);
  await expect(strength.locator('[data-stalled="chest"]')).toBeAttached();
  await expect(strength.locator('[data-stalled="quadriceps"]')).toHaveCount(0);
  await expect(strength.locator("[data-strength-stalled]")).toHaveText(/^Chest flat \d+ weeks$/);
  await expect(strength.locator("[data-series-mark]")).toHaveCount(0);
  await axe(page, '[data-home-training] [data-page="strength"]');

  // The chest picked: its stretch under the line, its own line and lift, and a number rather than "Steady".
  await strength.locator('[data-muscle="chest"]').first().click();
  await expect(strength.locator("[data-series-mark]")).toHaveText(/^flat \d+ weeks$/);
  await expect(strength.locator("[data-strength-best]")).toHaveText(/^Flat for about \d+ weeks$/);
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText(/^([+−]\d+|0)%$/);
  await expect(strength.locator(`[data-lift-row="${BENCH}"]`)).toContainText(/est\. max · flat \d+ weeks/);
  await axe(page, '[data-home-training] [data-page="strength"]');
  await largestText(page, strength);
  await page.setViewportSize({ width: 390, height: 844 });

  // Progress: the flat one first, the climbing ones under Moving up.
  const list = await strengthList(page);
  await expect(list.locator("[data-lift-group]")).toHaveCount(2);
  const stuck = list.locator('[data-lift-group="Flat"]');
  await expect(stuck.locator(`[data-lift="${BENCH}"]`)).toContainText(/about \d+ weeks/);
  await expect(list.locator('[data-lift-group="Moving up"] [data-lift="barbell-squat"]')).toContainText(/\+\d+% in 6 weeks/);
  await list.getByRole("button", { name: "How flat is worked out" }).click();
  await expect(list.getByRole("note")).toContainText("rose less than 1% over 6 weeks of training");
  await page.keyboard.press("Escape");
  await axe(page, "[data-strength-lifts]");
  await largestText(page, list);
  await page.setViewportSize({ width: 390, height: 844 });

  // The lift's page: the bracket on the chart and the line under it.
  const numbers = await benchPage(page);
  const line = numbers.locator("[data-flat-line]");
  await expect(line).toContainText(/Flat for about \d+ weeks/);
  await expect(line).toContainText(/\d+ workouts, no new best/);
  await expect(numbers.locator("[data-series-mark]")).toHaveText(/^flat \d+ weeks$/);
  await axe(page, "[data-exercise-numbers]");
  await largestText(page, numbers.locator("[data-flat-line]"));
  await page.setViewportSize({ width: 390, height: 844 });

  // Up next: the workout with the bench says so.
  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck]")).toHaveText(/^\s*Bench Press flat for about \d+ weeks$/);
  await axe(page, "[data-up-next-plan]");
  await largestText(page, row);
});

test("a lift that stands still on a cut is holding, not flagged", async ({ page }) => {
  await setup(page, { kg: flat, cut: true });

  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note], [data-stalled]")).toHaveCount(0);
  await strength.locator('[data-muscle="chest"]').first().click();
  await expect(strength.locator("[data-strength-best]")).toHaveText("Holding on your cut");
  await expect(strength.locator("[data-series-mark]")).toHaveCount(0);

  const list = await strengthList(page);
  await expect(list.locator(`[data-lift-group="Holding on your cut"] [data-lift="${BENCH}"]`)).toContainText(/no change since \d+ \w+/);
  await expect(list.locator('[data-lift-group="Flat"]')).toHaveCount(0);
  await axe(page, "[data-strength-lifts]");

  const numbers = await benchPage(page);
  await expect(numbers.locator("[data-flat-line]")).toContainText("Holding on your cut");
  await expect(numbers.locator("[data-flat-line]")).toContainText("Keeping your strength is the goal while you lose weight.");
  await expect(numbers.locator("[data-series-mark]")).toHaveCount(0);
  await axe(page, "[data-exercise-numbers]");
  await largestText(page, numbers.locator("[data-flat-line]"));
  await page.setViewportSize({ width: 390, height: 844 });

  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck]")).toHaveCount(0);
});

test("a lift done again after a month off says where it is against before, not that it's flat", async ({ page }) => {
  // Away from 7 to 3 weeks ago, and 6% lighter since.
  await setup(page, { kg: (weeksAgo) => (weeksAgo > 7 ? { bench: 80, squat: 120, row: 80 } : { bench: 75, squat: 112.5, row: 75 }), off: [3, 4, 5, 6, 7] });

  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note], [data-stalled]")).toHaveCount(0);

  const list = await strengthList(page);
  await expect(list.locator(`[data-lift="${BENCH}"]`)).toContainText(/9\d% of before/);
  // Every lift is catching up, and that heading still says something.
  await expect(list.locator('[data-lift-group="Catching up after your break"] [data-lift]')).toHaveCount(3);
  await axe(page, "[data-strength-lifts]");

  const numbers = await benchPage(page);
  await expect(numbers.locator("[data-flat-line]")).toContainText(/At 9\d% of before your break/);
  await expect(numbers.locator("[data-flat-line]")).toContainText("It isn't called flat while you catch up.");
  await axe(page, "[data-exercise-numbers]");

  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck]")).toHaveCount(0);
});

test("a light week in the middle neither hides a flat lift nor makes one", async ({ page }) => {
  await setup(page, {
    kg: (weeksAgo) => {
      const usual = flat(weeksAgo);
      return weeksAgo === 3 ? { bench: usual.bench * 0.8, squat: usual.squat * 0.8, row: usual.row * 0.8 } : usual;
    },
  });

  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note]")).toHaveText(/^Chest flat \d+ weeks$/);
  await expect(strength.locator("[data-stalled]")).toHaveCount(await strength.locator('[data-stalled="chest"]').count());

  const list = await strengthList(page);
  await expect(list.locator(`[data-lift-group="Flat"] [data-lift="${BENCH}"]`)).toBeVisible();
  await expect(list.locator('[data-lift-group="Flat"] [data-lift]')).toHaveCount(1);
  await expect(list.locator('[data-lift-group="Moving up"] [data-lift]')).toHaveCount(2);

  // Its two days are pale dots off the line.
  const numbers = await benchPage(page);
  await expect(numbers.locator("[data-series-light]")).toHaveCount(2);
  await expect(numbers.locator("[data-flat-line]")).toContainText(/Flat for about \d+ weeks/);
  await axe(page, "[data-exercise-numbers]");
});

test("numbers that land after the page is drawn wait for the next load, so nothing moves", async ({ page }) => {
  await setup(page, { kg: flat });
  let land = () => {};
  const landing = new Promise<void>((done) => { land = done; });
  await page.route("**/api/workouts/numbers?**", async (route) => { await landing; await route.continue(); });

  const list = await strengthList(page);
  await list.locator(`[data-lift="${BENCH}"] [data-lift-open]`).click();
  const numbers = page.locator("[data-exercise-numbers]");
  await expect(numbers.locator("[data-series-line]").first()).toBeAttached();
  await expect(numbers.locator("[data-flat-line]")).toHaveCount(0);
  await expect(list.locator("h3")).toHaveCount(0);

  // The card under the lifts fills in from the same answer, so it has landed by then.
  await expect(page.locator("[data-behind-card] [role=status]")).toBeAttached();
  land();
  await expect(page.locator("[data-behind-card] [role=status]")).toHaveCount(0);
  await expect(numbers.locator("[data-flat-line], [data-series-mark]")).toHaveCount(0);
  await expect(list.locator("h3")).toHaveCount(0);

  const again = await benchPage(page);
  await expect(again.locator("[data-flat-line]")).toContainText(/Flat for about \d+ weeks/);
});

test("someone new sees no headings and no flag anywhere", async ({ page }) => {
  await setup(page, { kg: () => ({ bench: 60, squat: 80, row: 50 }), weeks: 3 });

  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note], [data-stalled], [data-strength-stalled]")).toHaveCount(0);

  const list = await strengthList(page);
  await expect(list.locator("[data-lift]")).toHaveCount(3);
  await expect(list.locator("h3")).toHaveCount(0);
  await expect(list.getByRole("button", { name: "How flat is worked out" })).toHaveCount(0);
  await expect(list.locator(`[data-lift="${BENCH}"]`)).toContainText("No change since");
  await axe(page, "[data-strength-lifts]");

  const numbers = await benchPage(page);
  await expect(numbers.locator("[data-flat-line], [data-series-mark]")).toHaveCount(0);

  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck]")).toHaveCount(0);
});
