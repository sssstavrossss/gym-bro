import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "./base";
import { execFileSync } from "node:child_process";
import { setRow } from "./dial";
import { closeMenu, dragMode, exerciseMenu } from "./timeline";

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
  /** Reps in reserve on every set. */
  rir?: number;
}

/** Bench has been the same for a number of weeks; squat and row go on climbing. */
const flatFor = (weeks: number): Person["kg"] => (weeksAgo) =>
  ({ bench: 80 - Math.max(0, weeksAgo - weeks) * 1.5, squat: 120 - weeksAgo * 1.5, row: 80 - weeksAgo });
const flat = flatFor(10);

/** A workout on the Monday and the Thursday of each week, and a plan with the bench in its next workout. */
async function setup(page: Page, { kg, weeks = 16, off = [], cut = false, rir = 2 }: Person) {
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
      Array.from({ length: 3 }, () => ({ exerciseId, block: 0, type: "working", kg: weight, reps: 6, rir, doneAt: new Date().toISOString() }));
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
  return oid;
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
  // Over 7 workouts it's flat from the first day, so its line is on the chart's floor: there's room made under it.
  await page.locator("[data-home-training] .ranges").getByText("7 workouts", { exact: true }).click();
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText("0%");
  const dot = (await strength.locator('svg.fig circle[r="4"]').boundingBox())!;
  const bracket = (await strength.locator("[data-series-mark] path").boundingBox())!;
  expect(bracket.y + bracket.height).toBeGreaterThan(dot.y + dot.height);
  await page.locator("[data-home-training] .ranges").getByText("30", { exact: true }).click();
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

/** What a connected AI is told by get_strength. */
async function askStrength<T>(page: Page, key: string, exercise?: string) {
  const answer = await page.request.post("/mcp", {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_strength", arguments: { exercise } } },
  });
  expect(answer.ok(), await answer.text()).toBeTruthy();
  const body = await answer.text();
  return JSON.parse(JSON.parse(body.slice(body.indexOf("{"))).result.content[0].text) as T;
}

test("a connected AI is told what the app says of a stuck lift", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const { key } = await (await page.request.post("/api/ai/connections", { headers: headers(oid), data: {} })).json();
  const all = await askStrength<{ lifts: { name: string; read: string; says: string }[] }>(page, key);
  const bench = await askStrength<{
    read: string; says: string; workoutsSince: number;
    estimatedMax: { nowKg: number; plusMinusKg: number }; couldTry: string[];
  }>(page, key, BENCH_NAME);
  expect(bench.read).toBe("flat");
  expect(all.lifts.find((lift) => lift.name === BENCH_NAME)).toMatchObject({ read: "flat", says: bench.says });

  const list = await strengthList(page);
  const squat = all.lifts.find((lift) => lift.name === "Barbell Squat")!;
  await expect(list.locator(`[data-lift-group="Moving up"] [data-lift="barbell-squat"]`)).toContainText(squat.says);

  const sheet = await whatToTry(page);
  const options = await sheet.locator('[data-try]:not([data-try="leave"])').allInnerTexts();
  expect(bench.couldTry).toHaveLength(options.length);
  for (const [index, option] of bench.couldTry.entries()) expect(options[index]).toContain(option.split(":")[0]);

  const numbers = page.locator("[data-exercise-numbers]");
  await expect(numbers.locator("[data-flat-line]")).toContainText(bench.says);
  await expect(numbers.locator("[data-flat-line]")).toContainText(`${bench.workoutsSince} workouts, no new best`);
  // The page shows a max to half a kilo, and its range to a whole one.
  const { nowKg, plusMinusKg } = bench.estimatedMax;
  await expect(numbers).toContainText(`${Math.round(nowKg * 2) / 2} kg`);
  await expect(numbers).toContainText(`${Math.round(nowKg - plusMinusKg)}–${Math.round(nowKg + plusMinusKg)}`);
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
      // The light week makes the app look a week further back: from a Monday to a Wednesday, past ten weeks.
      const usual = flatFor(12)(weeksAgo);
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

// ---- What to try ----

interface PlanAnswer {
  plans: { workouts: { exercises: { exerciseId: string; sets: number; repMin: number | null; repMax: number | null }[] }[] }[];
  tries: { exerciseId: string; kind: string; state: string }[];
}
const planNow = async (page: Page, oid: string) => (await (await page.request.get("/api/plan", { headers: headers(oid) })).json()) as PlanAnswer;
/** Every workout's exercises, sets and ranges: what an answer may change. */
const shape = (answer: PlanAnswer) => answer.plans[0].workouts.map((item) => item.exercises.map((each) => `${each.exerciseId} ${each.sets}×${each.repMin}-${each.repMax}`));

const sheetOf = (page: Page) => page.locator(".sheet-root", { has: page.locator("[data-stuck-sheet]") });
const toastUndo = (page: Page) => page.locator(".toast").getByRole("button", { name: "Undo" });

/** The sheet, from the button under the bench's chart. */
async function whatToTry(page: Page) {
  const numbers = await benchPage(page);
  await numbers.locator("[data-what-to-try]").click();
  const sheet = sheetOf(page);
  await expect(sheet.locator("[data-try], [data-by-hand], [data-tries-failed]").first()).toBeVisible();
  return sheet;
}

/** Confirms the option `kind` from the open sheet. */
async function confirmTry(sheet: Locator, kind: string) {
  await sheet.locator(`[data-try="${kind}"]`).click();
  await sheet.locator("[data-try-it]").click();
  await sheet.locator("[data-advice-confirm]").click();
  await expect(sheet).toHaveCount(0);
}

/** Moves a try's weeks into the past, so they're over. */
function age(oid: string, days: number) {
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
    "-c", `UPDATE lift_tries SET from_date = from_date - ${days}, until_date = until_date - ${days} WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
}

test("What to try shows the log, and the plan changes only on Confirm, with Undo", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const before = await planNow(page, oid);

  const sheet = await whatToTry(page);
  await expect(sheet.locator("[data-stuck-verdict]")).toContainText(/Flat for about \d+ weeks/);
  await expect(sheet.locator('[data-check="trained"]')).toContainText(/\d+ workouts in \d+ weeks/);
  // The workouts were done with no plan, so there's none to hold the effort against.
  await expect(sheet.locator('[data-check="effort"]')).toContainText("2 reps left on your sets");
  await expect(sheet.locator('[data-check="sets"]')).toContainText(/Chest sets\s*[\d.]+ a week, aim \d+–\d+/);
  await expect(sheet.locator('[data-check="weight"]')).toContainText("same");
  // No food logged, so nothing is said about it.
  await expect(sheet.locator('[data-check="food"]')).toHaveCount(0);
  const options = sheet.getByRole("radio");
  await expect(options.first()).toContainText("fits best");
  await expect(options.first()).toHaveAttribute("aria-checked", "true");
  await axe(page, ".sheet-root:has([data-stuck-sheet])");

  const kind = (await options.first().getAttribute("data-try"))!;
  const height = async () => (await sheet.locator(".sheet").boundingBox())!.height;
  const tall = await height();
  await sheet.locator("[data-try-it]").click();
  const advice = sheet.locator(`[data-advice-of="${kind}"]`);
  await expect(advice).toBeVisible();
  await expect(advice).toContainText("What changes");
  await expect(advice).toContainText("Starts");
  await expect(advice).toContainText(/keep it or go back/);
  // One height for both steps.
  expect(await height()).toBeCloseTo(tall, 0);
  await axe(page, ".sheet-root:has([data-stuck-sheet])");

  await sheet.locator("[data-advice-cancel]").click();
  expect(shape(await planNow(page, oid))).toEqual(shape(before));
  await sheet.locator("[data-try-it]").click();
  await sheet.locator("[data-advice-confirm]").click();
  // Back on the lift's page, which now says what's being tried.
  await expect(sheet).toHaveCount(0);
  const line = page.locator("[data-exercise-numbers] [data-flat-line]");
  await expect(line).toContainText("Trying");
  await expect(line).toContainText(/From \w{3} \d+ \w{3} · result on \d+ \w{3}/);
  const tried = await planNow(page, oid);
  expect(tried.tries).toMatchObject([{ exerciseId: BENCH, kind, state: "trying" }]);
  expect(shape(tried)).not.toEqual(shape(before));

  await toastUndo(page).click();
  await expect(line).toContainText(/Flat for about \d+ weeks/);
  const undone = await planNow(page, oid);
  expect(undone.tries).toEqual([]);
  expect(shape(undone)).toEqual(shape(before));

  // Up next opens the same sheet, and the largest text fits both steps.
  const row = await upNext(page);
  await row.locator("[data-next-try]").click();
  await expect(sheet.locator("[data-try]").first()).toBeVisible();
  await largestText(page, sheet.locator("[data-stuck-sheet]"));
  await sheet.locator("[data-try-it]").click();
  await largestText(page, sheet.locator(`[data-advice-of="${kind}"]`));
});

test("Leave it be is quiet everywhere", async ({ page }) => {
  const oid = await setup(page, { kg: flat });

  const sheet = await whatToTry(page);
  await sheet.locator("[data-leave]").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText("Quiet about Bench Press for 8 weeks");
  await expect(page.locator("[data-exercise-numbers] [data-flat-line], [data-exercise-numbers] [data-series-mark]")).toHaveCount(0);

  const strength = await homeCard(page);
  await expect(strength.locator("[data-stall-note], [data-stalled]")).toHaveCount(0);
  const list = await strengthList(page);
  await expect(list.locator(`[data-lift-group="Quiet for now"] [data-lift="${BENCH}"]`)).toBeVisible();
  await expect(list.locator('[data-lift-group="Flat"]')).toHaveCount(0);
  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck], [data-next-try]")).toHaveCount(0);

  expect((await planNow(page, oid)).tries).toMatchObject([{ kind: "leave", state: "quiet" }]);
});

test("Undo takes back Leave it be", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const sheet = await whatToTry(page);
  await sheet.locator("[data-leave]").click();
  await toastUndo(page).click();
  await expect(page.locator("[data-exercise-numbers] [data-what-to-try]")).toBeVisible();
  expect((await planNow(page, oid)).tries).toEqual([]);
});

test("after four weeks the lift asks, and Go back and Keep it each answer", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const before = await planNow(page, oid);
  const sheet = await whatToTry(page);
  const kind = (await sheet.getByRole("radio").first().getAttribute("data-try"))!;
  await confirmTry(sheet, kind);
  age(oid, 35);

  const numbers = await benchPage(page);
  const line = numbers.locator("[data-flat-line]");
  await expect(line).toContainText(/4 weeks with /);
  await expect(line).toContainText(/(No change|Up \d+%|Down \d+%) since\. Keep it, or go back to how it was\?/);
  await axe(page, "[data-exercise-numbers]");
  await largestText(page, line);
  await page.setViewportSize({ width: 390, height: 844 });
  // Over, it asks first: Up next's button opens no options.
  await line.locator("[data-go-back]").click();
  await expect(page.locator(".toast")).toContainText("Bench Press: back to how it was");
  await expect.poll(async () => shape(await planNow(page, oid))).toEqual(shape(before));

  await toastUndo(page).click();
  await expect(line).toContainText(/4 weeks with /);
  const tall = (await line.boundingBox())!.height;
  await line.locator("[data-keep]").click();
  // The toast before it may still be leaving.
  await expect(page.locator(".toast", { hasText: /stays? in your plan/ })).toBeVisible();
  // It says so in the same room, so what's under it stays where it is, and nothing is left there the next time.
  await expect(line).toContainText(/stays? in your plan/);
  await expect(line.locator("[data-keep], [data-go-back]").filter({ visible: true })).toHaveCount(0);
  expect((await line.boundingBox())!.height).toBeCloseTo(tall, 0);
  await expect((await benchPage(page)).locator("[data-flat-line]")).toHaveCount(0);
  const kept = await planNow(page, oid);
  expect(shape(kept)).not.toEqual(shape(before));
  expect(kept.tries).toMatchObject([{ state: "quiet" }]);
});

test("trying something else says what ends, and takes only that back", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const before = await planNow(page, oid);
  await confirmTry(await whatToTry(page), "reps");
  const reps = (await planNow(page, oid)).plans[0].workouts.flatMap((item) => item.exercises).find((item) => item.exerciseId === BENCH)!;

  await page.locator("[data-exercise-numbers] [data-flat-line]").getByRole("button", { name: "Change" }).click();
  const sheet = sheetOf(page);
  await sheet.locator('[data-try="swap"]').click();
  await sheet.locator("[data-try-it]").click();
  await expect(sheet.locator('[data-advice-of="swap"]')).toContainText(`The ${reps.repMin}–${reps.repMax} reps you're trying go back to what they were.`);
  await sheet.locator("[data-advice-confirm]").click();
  await expect(sheet).toHaveCount(0);
  const swapped = await planNow(page, oid);
  expect(swapped.tries).toMatchObject([{ exerciseId: BENCH, kind: "swap", state: "trying" }]);

  // Stopped, the plan is as it was before either.
  await page.locator("[data-exercise-numbers] [data-flat-line]").getByRole("button", { name: "Change" }).click();
  await sheet.locator("[data-stop]").click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => shape(await planNow(page, oid))).toEqual(shape(before));
});

test("an answer that comes late doesn't close the sheet opened since", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/api/plan/tries/**", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  const sheet = await whatToTry(page);
  await sheet.locator('[data-try="reps"]').click();
  await sheet.locator("[data-try-it]").click();
  await sheet.locator("[data-advice-confirm]").click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);

  await page.locator("[data-exercise-numbers] [data-what-to-try]").click();
  await expect(sheet.getByRole("radio").first()).toBeVisible();
  release();
  await expect(toastUndo(page)).toBeVisible();
  await expect(sheet.locator('[data-try="reps"]')).toContainText("trying");
  await expect(sheet.locator("[data-stop]")).toBeVisible();
  expect((await planNow(page, oid)).tries).toMatchObject([{ kind: "reps", state: "trying" }]);
});

test("a swap can be stopped from Up next's Change", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  const before = await planNow(page, oid);
  await confirmTry(await whatToTry(page), "swap");

  const row = await upNext(page);
  await expect(row.locator("[data-next-stuck]")).toContainText(/Bench Press: trying a swap, from \w{3} \d+ \w{3}/);
  await row.locator("[data-next-try]").click();
  const sheet = sheetOf(page);
  await expect(sheet.locator('[data-try="swap"]')).toContainText("trying");
  await expect(sheet.locator('[data-try="swap"]')).toHaveAttribute("aria-checked", "true");
  // Running: nothing to try again, but it can be kept.
  await expect(sheet.locator("[data-try-it]")).toHaveCount(0);
  await expect(sheet.locator("[data-keep-it]")).toBeVisible();
  await sheet.locator("[data-stop]").click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => shape(await planNow(page, oid))).toEqual(shape(before));
});

/** The bench has lost 2.5 kg a week for five weeks. */
const slipping = (weeksAgo: number) => ({ bench: weeksAgo > 6 ? 80 : 80 - (6 - weeksAgo) * 2.5, squat: 120 - weeksAgo * 1.5, row: 80 - weeksAgo });

test("a lighter week undone in Up next is no longer being tried", async ({ page }) => {
  await setup(page, { kg: slipping });
  await confirmTry(await whatToTry(page), "lighter");

  const row = await upNext(page);
  await expect(row).toContainText("lighter week, early");
  await expect(row.locator("[data-next-stuck]")).toHaveCount(0);
  await page.locator("[data-undo-lighter]").click();
  await expect(row).not.toContainText("lighter week, early");
  await expect(row.locator("[data-next-stuck]")).toHaveText(/^\s*Bench Press down \d+% in \d+ weeks$/);
});

test("the options follow a plan that changes while the sheet is open", async ({ page }) => {
  const oid = await setup(page, { kg: slipping });
  // Taken by hand from the next workout on, so there's no lighter week left to try.
  expect((await page.request.put("/api/plan/lighter", { headers: headers(oid), data: { position: 0 } })).ok()).toBeTruthy();
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/api/plan/lighter?**", async (route) => { await held; await route.continue(); });
  await upNext(page);
  await page.locator("[data-undo-lighter]").click();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Progress" }).click();
  await page.locator(`[data-strength-lifts] [data-lift="${BENCH}"] [data-lift-open]`).click();
  await page.locator("[data-exercise-numbers] [data-what-to-try]").click();
  const sheet = sheetOf(page);
  await sheet.locator('[data-try="reps"]').click();
  await expect(sheet.locator('[data-try="lighter"]')).toHaveCount(0);
  release();
  await expect(sheet.locator('[data-try="lighter"]')).toBeVisible();
  await expect(sheet.locator('[data-try="reps"]')).toHaveAttribute("aria-checked", "true");
});

test("a lift going down starts lighter in the next workout", async ({ page }) => {
  await dragMode(page); // The exercise's menu, which says why the weight is what it is.
  await setup(page, { kg: slipping, rir: 0 }); // Nothing left in reserve.
  const sheet = await whatToTry(page);
  await expect(sheet.locator("[data-stuck-verdict]")).toContainText(/Down \d+% in \d+ weeks/);
  await expect(sheet.locator('[data-check="effort"]')).toContainText("0 reps left on your sets");
  await expect(sheet.locator('[data-check="weight"]')).toContainText("down");
  await expect(sheet.getByRole("radio").first()).toHaveAttribute("data-try", "easier");
  await confirmTry(sheet, "easier");

  await page.goto("/train");
  await page.locator("[data-up-next]").getByRole("button", { name: /^Start / }).click();
  const workout = page.getByRole("dialog", { name: "Upper A" });
  await expect(setRow(workout, BENCH, 0).getByLabel("Set 1, kg")).toBeVisible();
  const menu = await exerciseMenu(page, BENCH);
  await expect(menu.locator('[data-load-suggestion="start"]')).toHaveText(/^Starting lighter to climb again: [\d.]+ kg for /);
  await expect(menu.locator('[data-load-suggestion="start"]')).toHaveAttribute("data-advice-icon", "feather");
  await closeMenu(page);
  await expect(workout).toBeVisible();
});

test("a lift in no plan gets ideas to try by hand, and can still be left be", async ({ page }) => {
  const oid = await setup(page, { kg: flat });
  expect((await page.request.delete("/api/plan", { headers: headers(oid) })).ok()).toBeTruthy();

  const sheet = await whatToTry(page);
  await expect(sheet.locator("[data-by-hand] li")).toHaveCount(3);
  await expect(sheet).toContainText("It's not in your plan, so try it by hand.");
  await expect(sheet.getByRole("radio")).toHaveCount(0);
  await expect(sheet.locator("[data-try-it]")).toHaveCount(0);
  await expect(sheet.locator("[data-leave]")).toBeVisible();
  await axe(page, ".sheet-root:has([data-stuck-sheet])");
});

test("opened again, the sheet waits for its options and never shows what's left from before", async ({ page }) => {
  await setup(page, { kg: flat });
  const sheet = await whatToTry(page);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);

  let answer = () => {};
  const held = new Promise<void>((done) => { answer = done; });
  await page.route("**/api/workouts/numbers?**", async (route) => { await held; await route.continue(); });
  await page.locator("[data-exercise-numbers] [data-what-to-try]").click();
  await expect(sheet.locator("[data-stuck-verdict]")).toBeVisible();
  await expect(sheet.getByRole("status")).toHaveText("Loading…");
  await expect(sheet.locator("[data-by-hand], [data-try]")).toHaveCount(0);
  await expect(sheet.locator("[data-try-it]")).toBeDisabled();
  answer();
  await expect(sheet.getByRole("radio").first()).toBeVisible();
});

test("without a connection the sheet still says why, and can ask again", async ({ page }) => {
  await setup(page, { kg: flat });
  await page.route("**/api/plan/tries/**", (route) => route.abort());
  const sheet = await whatToTry(page);
  await expect(sheet.locator("[data-tries-failed]")).toContainText("What to try needs a connection.");
  await expect(sheet.locator('[data-check="trained"]')).toBeVisible();
  await expect(sheet.locator("[data-try-it]")).toBeDisabled();
  await page.unroute("**/api/plan/tries/**");
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect(sheet.getByRole("radio").first()).toBeVisible();
});
