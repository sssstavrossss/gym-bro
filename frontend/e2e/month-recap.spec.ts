import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "./base";

// Month recap (README → Month recap; #322): last month on one page, from a card on Home in the month's first week or
// from Progress, with the months before it behind ‹ ›.

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const BENCH = "barbell-bench-press-medium-grip";
const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const sql = (text: string) => execFileSync("psql", ["-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1", "-c", text], { env: { ...process.env, PGPASSWORD: "gymbro" } });

/** The last two finished months: a cut weighed every other day, bench going up in the second, and heavier weekends in it. */
async function setup(page: Page) {
  await page.goto("/");
  const oid = `e2e-recap-${Date.now()}-${test.info().project.name}`;
  const headers = { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
  const now = new Date();
  const first = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const [older, last, current] = [first(2), first(1), first(0)];
  expect((await page.request.put(`/api/weigh-ins/${iso(now)}`, { headers, data: { kg: 80, timeZone: "UTC" } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers,
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose", rateKgPerWeek: 0.5, goalWeightKg: 76,
      proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  sql(`
    UPDATE profiles SET created_at = '${iso(older)}' WHERE user_id = '${oid}';
    UPDATE target_history SET effective_date = '${iso(older)}' WHERE user_id = '${oid}';
    INSERT INTO weigh_ins (id, user_id, local_date, kg, updated_at)
      SELECT gen_random_uuid(), '${oid}', day::date, round((84 - 0.06 * (day::date - '${iso(older)}'::date))::numeric, 2), now()
      FROM generate_series('${iso(older)}'::date, '${iso(current)}'::date - 1, interval '2 days') day;
    INSERT INTO log_entries (id, user_id, local_date, logged_at, time_zone, source, name, amount, unit, kcal, protein, fat, carbs, idempotency_key, food_owner_key)
      SELECT gen_random_uuid(), '${oid}', day::date, day, 'UTC', 'quick', 'Fictional day', 1, '', CASE WHEN extract(isodow FROM day) > 5 THEN 2600 ELSE 1900 END, 160, 65, 200, gen_random_uuid()::text, ''
      FROM generate_series('${iso(last)}'::date, '${iso(current)}'::date - 3, interval '1 day') day;`);
  for (let day = older.getTime(), index = 0; day < current.getTime(); day += 3 * 86_400_000, index++) {
    const kg = day < last.getTime() ? 80 : 80 + Math.min(10, (index - 10) * 1.25);
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers,
      data: {
        date: iso(new Date(day)), timeZone: "UTC", kind: "strength", status: "done",
        sets: Array.from({ length: 3 }, () => ({ exerciseId: BENCH, block: 0, type: "working", kg: Math.max(80, kg), reps: 6, rir: 2, doneAt: new Date().toISOString() })),
      },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  // Late in a month today's weigh-in comes over 28 days after the one before: a Fresh start, whose card lies on the recap's.
  expect((await page.request.post("/api/weight/fresh-start", { headers, data: { accept: false } })).ok()).toBeTruthy();
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  return { older: NAMES[older.getUTCMonth()], last: NAMES[last.getUTCMonth()], current: NAMES[current.getUTCMonth()], day: (value: number) => iso(new Date(current.getTime() + (value - 1) * 86_400_000)) };
}

const sheetOf = (page: Page) => page.getByRole("dialog", { name: /^Your / });

/** Home on a day of this month: the app takes its day from the profile's answer. */
async function homeOn(page: Page, today: string) {
  await page.route(/\/api\/profile$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, weight: { ...body.weight, asOf: today } } });
  });
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
}

test("Progress opens last month on one page, with the month before behind it", async ({ page }) => {
  const months = await setup(page);
  await page.goto("/progress");
  const row = page.locator("[data-recap-row-open]");
  await expect(row).toContainText(`Your ${months.last}`);
  await row.click();

  const sheet = sheetOf(page);
  const title = sheet.locator("[data-recap-title]");
  await expect(title).toHaveText(`Your ${months.last}`);
  await expect(sheet.locator("[data-recap-headline]")).toHaveText(/^\d\.\d kg lighter, \d+% stronger$/);
  await expect(sheet.locator("[data-recap-sub]")).toHaveText(/^Cut all month · 0\.\d\d kg a week, you aimed for 0\.\d\d$/);
  await expect(sheet.locator("[data-recap-row]")).toHaveCount(6);
  await expect(sheet.locator('[data-recap-row="strength"] td').last()).toHaveText(/^\+\d+%$/);
  await expect(sheet.locator("[data-month-shape]")).toHaveAttribute("aria-label", /^Weight [\d.]+ kg to [\d.]+ kg, \d+ workouts, food logged on \d+ days/);
  expect((await new AxeBuilder({ page }).include("[data-recap]").analyze()).violations).toEqual([]);

  // The newest is the last page that way: ‹ only.
  await expect(sheet.locator("[data-recap-newer]")).toBeDisabled();
  const at = await sheet.locator("[data-recap-older]").boundingBox();
  await sheet.getByRole("button", { name: `Show ${months.older}` }).click();
  await expect(title).toHaveText(`Your ${months.older}`);
  // No food that month and nothing before it: no food rows of its own to show, and the arrows stay where they were.
  await expect(sheet.locator('[data-recap-row="kcal"]')).toHaveCount(0);
  await expect(sheet.locator("[data-recap-older]")).toBeDisabled();
  expect(await sheet.locator("[data-recap-older]").boundingBox()).toEqual(at);
  await sheet.getByRole("button", { name: `Show ${months.last}` }).click();
  await expect(title).toHaveText(`Your ${months.last}`);

  // At the largest text size the small pictures give way, so the numbers and the lifts stay on the page.
  await page.addStyleTag({ content: "html { font-size: 30px }" });
  await page.setViewportSize({ width: 390, height: 1400 });
  await expect(page.locator("html")).toHaveClass(/dt-xl/);
  for (const item of ["[data-recap-table]", "[data-recap-lift]", "[data-recap-look]"]) {
    const box = (await sheet.locator(item).first().boundingBox())!;
    expect(box.x + box.width, item).toBeLessThanOrEqual(390);
  }
});

test("a lift opens its page over the recap, and the tip opens where it can be seen", async ({ page }) => {
  await setup(page);
  await page.goto("/progress");
  await page.locator("[data-recap-row-open]").click();
  const sheet = sheetOf(page);
  await sheet.locator(`[data-recap-lift="${BENCH}"]`).click();
  await expect(page.locator("[data-exercise-numbers]")).toBeVisible();
  await page.goBack();
  await expect(page.locator("[data-exercise-numbers]")).toHaveCount(0);
  await expect(sheet.locator("[data-recap-headline]")).toBeVisible();

  const tip = sheet.locator('[data-recap-look="food"]');
  await expect(tip).toContainText(/Weekends ran 700 kcal over weekdays/);
  await tip.click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Body" })).toBeChecked();
});

test("a month that can't be loaded leaves the one on screen and says so", async ({ page }) => {
  const months = await setup(page);
  await page.route(/\/api\/recap\?month=/, (route) => route.abort());
  await page.goto("/progress");
  await page.locator("[data-recap-row-open]").click();
  const sheet = sheetOf(page);
  await sheet.locator("[data-recap-older]").click();
  await expect(page.getByText(`${months.older} isn't on this phone yet. It loads when you're back online.`)).toBeVisible();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.last}`);
});

/** Holds the answers to `url` until the returned function is called, which waits until each is in and drawn. */
async function hold(page: Page, url: RegExp) {
  let release = () => {};
  const gate = new Promise<void>((done) => { release = done; });
  const answers: Promise<void>[] = [];
  await page.route(url, (route) => {
    const answer = gate.then(async () => route.fulfill({ response: await route.fetch() }));
    answers.push(answer);
    return answer;
  });
  return async () => {
    release();
    await Promise.all(answers);
    await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  };
}

test("a month still on its way when the sheet closed doesn't come up in it later", async ({ page }) => {
  const months = await setup(page);
  const release = await hold(page, /\/api\/recap\?month=/);
  await page.goto("/progress");
  const row = page.locator("[data-recap-row-open]");
  const sheet = sheetOf(page);
  await row.click();
  await sheet.locator("[data-recap-older]").click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await row.click();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.last}`);
  await release();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.last}`);
});

test("the month it opened on stays when a newer one turns out to be there", async ({ page }) => {
  const months = await setup(page);
  let asked = 0;
  await page.route(/\/api\/recap$/, async (route) => {
    if (asked++) return route.fallback();
    const response = await route.fetch();
    const available = (await response.json()).available.slice(1);
    const older = await page.request.get(`/api/recap?month=${available[0]}`, { headers: route.request().headers() });
    await route.fulfill({ response, json: { ...(await older.json()), available } });
  });
  const release = await hold(page, /\/api\/recap\?month=/);
  await page.goto("/progress");
  const sheet = sheetOf(page);
  await page.locator("[data-recap-row-open]").click();
  await expect(sheet.locator("[data-recap-newer]")).toBeEnabled();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.older}`);
  await release();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.older}`);
  await sheet.locator("[data-recap-newer]").click();
  await expect(sheet.locator("[data-recap-title]")).toHaveText(`Your ${months.last}`);
});

test("Home's card has its place before it's loaded, and none again when there was nothing to say", async ({ page }) => {
  const months = await setup(page);
  const release = await hold(page, /\/api\/recap$/);
  await homeOn(page, months.day(3));
  const card = page.locator("[data-recap-prompt]");
  await expect(card).toContainText(`Your ${months.last}`);
  await expect(card.locator("[data-recap-see]")).toBeDisabled();
  const before = await card.boundingBox();
  await release();
  await expect(card.locator("[data-recap-line]")).toHaveText(/^−\d\.\d kg, /);
  await expect(card.locator("[data-recap-see]")).toBeEnabled();
  expect(await card.boundingBox()).toEqual(before);

  // One that failed says nothing of the month, so the next still has its place.
  await page.unroute(/\/api\/recap$/);
  await page.route(/\/api\/recap$/, (route) => route.fulfill({ status: 500, json: { title: "Down" } }));
  const failed = page.waitForResponse(/\/api\/recap$/);
  await page.reload();
  await failed;
  await expect(card).toHaveCount(0);
  await page.unroute(/\/api\/recap$/);
  const later = await hold(page, /\/api\/recap$/);
  await page.reload();
  await expect(card.locator("[data-recap-see]")).toBeDisabled();
  await later();
  await expect(card.locator("[data-recap-see]")).toBeEnabled();

  await page.unroute(/\/api\/recap$/);
  await page.route(/\/api\/recap$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), available: [] } });
  });
  // The card asks for it, so it's up when the answer comes, and goes with it.
  const nothing = page.waitForResponse(/\/api\/recap$/);
  await page.reload();
  await nothing;
  await expect(card).toHaveCount(0);
  await page.unroute(/\/api\/recap$/);
  const again = await hold(page, /\/api\/recap$/);
  // Nor has Progress's row, once it's known that no month has anything.
  const asked = page.waitForRequest(/\/api\/recap$/);
  await page.getByRole("link", { name: "Progress" }).click();
  await asked;
  await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
  await expect(page.locator("[data-recap-row-place]")).toHaveCount(0);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(card).toHaveCount(0);
  await again();
  await expect(card).toBeVisible();
});

test("Home offers it in the month's first week, until it's dismissed", async ({ page }) => {
  const months = await setup(page);
  await homeOn(page, months.day(3));
  const card = page.locator("[data-recap-prompt]");
  await expect(card).toContainText(`Your ${months.last}`);
  await expect(card).toContainText(/−\d\.\d kg, strength \+\d+%, \d+ workouts/);
  await card.getByRole("button", { name: `See your ${months.last}` }).click();
  await expect(sheetOf(page).locator("[data-recap-headline]")).toBeVisible();
  await sheetOf(page).getByRole("button", { name: "Close" }).click();
  await expect(sheetOf(page)).toHaveCount(0);

  await card.getByRole("button", { name: `Dismiss your ${months.last}` }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(card).toHaveCount(0);
  await page.goto("/progress");
  await expect(page.locator("[data-recap-row-open]")).toBeVisible();
});

test("Home leaves it out after the first week", async ({ page }) => {
  const months = await setup(page);
  await homeOn(page, months.day(8));
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-recap-prompt]")).toHaveCount(0);
});
