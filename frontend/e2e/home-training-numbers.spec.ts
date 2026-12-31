import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./base";

// Home's Training numbers card (README → Training numbers on Home): hidden until a workout is done, then Strength
// (% of your best by muscle, from a lift's 4th time) and This week (against your usual), with the strip at the bottom and a cog.

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function setup(page: Page) {
  const oid = `e2e-home-numbers-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const day = 86_400_000;
    return { zone, days: [7, 6, 5, 4, 3, 2, 1, 0].map((back) => format(new Date(Date.now() - back * day))) };
  });
  for (const date of when.days) {
    expect((await page.request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  }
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
  return { oid, ...when };
}

const lift = (exerciseId: string, kg: number | null, reps: number) => ({ exerciseId, block: 0, type: "working", kg, reps, rir: 1, doneAt: new Date().toISOString() });
const run = (metres: number, seconds: number) => ({ exerciseId: "run", block: 0, type: "working", metres, seconds, doneAt: new Date().toISOString() });

type Sets = readonly (ReturnType<typeof lift> | ReturnType<typeof run>)[];

async function save(page: Page, { oid, zone }: { oid: string; zone: string }, workouts: readonly (readonly [date: string, sets: Sets])[]) {
  for (const [date, sets] of workouts) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", sets },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
}

/** A week of workouts: squats 5 times and bench 4, so both are on the Strength line (it starts at a lift's 4th time). */
async function seed(page: Page) {
  const user = await setup(page);
  const { oid, days } = user;
  await save(page, user, [
    [days[1], [lift("barbell-squat", 100, 5), lift("barbell-bench-press-medium-grip", 70, 5), lift("barbell-deadlift", 130, 5), lift("pullups", null, 8)]],
    [days[2], [lift("barbell-squat", 100, 5), lift("barbell-bench-press-medium-grip", 70, 5)]],
    [days[3], [lift("barbell-squat", 102.5, 5), lift("barbell-bench-press-medium-grip", 72.5, 5), lift("pullups", null, 9), run(5000, 1500)]],
    [days[5], [lift("barbell-squat", 102.5, 5), lift("barbell-bench-press-medium-grip", 72.5, 5)]],
    [days[6], [lift("barbell-squat", 105, 5), lift("barbell-deadlift", 135, 5), lift("pullups", null, 10)]],
  ]);
  return oid;
}

test("This week's usual is the whole weeks before it, and a week still going is held against them by the same day", async ({ page }) => {
  await page.goto("/");
  const { oid, zone } = await setup(page);
  // A workout on the Monday of each of the last 5 weeks and on today. The first was on a Monday, so its week counts.
  const dates = await page.evaluate((tz) => {
    const format = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const today = format(new Date());
    const at = new Date(`${today}T12:00:00Z`);
    const monday = new Date(at.getTime() - ((at.getUTCDay() + 6) % 7) * 86_400_000);
    return { today, mondays: [5, 4, 3, 2, 1].map((back) => new Date(monday.getTime() - back * 7 * 86_400_000).toISOString().slice(0, 10)), sunday: at.getUTCDay() === 0 };
  }, zone);
  for (const date of [...dates.mondays, dates.today]) {
    const saved = await page.request.put(`/api/workouts/${crypto.randomUUID()}`, {
      headers: headers(oid),
      data: { date, timeZone: zone, kind: "strength", status: "done", sets: [lift("barbell-squat", 100, 5)] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
  }
  const answer = await (await page.request.get("/api/workouts/numbers?range=all", { headers: headers(oid) })).json();
  // Every past week did one workout by today's weekday (their Mondays).
  for (const week of answer.weeks.filter((row: { start: string }) => row.start >= dates.mondays[0])) expect(week.soFar.workouts).toBe(1);

  await page.goto("/today");
  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  await card.getByRole("button", { name: "This week", exact: true }).click();
  // Whatever the range, the usual is the 5 whole weeks there are; mid-week it says which day it's held to.
  await expect(card.locator("[data-range-period]")).toHaveText(dates.sunday ? /· usual: 5 weeks$/ : /· to \w{3}, usual: 5 weeks$/);
  const workouts = card.locator('[data-page="week"] [data-tile="workouts"]');
  await expect(workouts.locator(".tus")).toHaveText("usual 1");
  // The range only changes the chart: 7 workouts reach back 2 weeks, and the usual is still 5.
  await card.locator(".ranges").getByText("7 workouts", { exact: true }).click();
  await expect(card.locator("[data-range-period]")).toHaveText(/usual: 5 weeks$/);
  await expect(workouts.locator(".tus")).toHaveText("usual 1");
});

test("Strength is there from the first lift, and says its line starts at the 4th time on one", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  await save(page, user, [2, 4, 6].map((at) => [user.days[at], [lift("barbell-squat", 100, 5)]] as const));
  await page.goto("/today");
  const strength = page.locator('[data-home-training] [data-page="strength"]');
  await expect(strength).toContainText("Strength starts at your 4th time on an exercise.");
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText("–");
  await expect(strength.locator("[data-strength-summary]")).not.toContainText("since");

  await save(page, user, [[user.days[7], [lift("barbell-squat", 100, 5)]]]);
  await page.reload();
  // One day on the line: nothing has changed, and it's your best.
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText("Steady");
  await expect(strength.locator("[data-strength-best]")).toHaveText("At your best");
  await expect(strength).not.toContainText("Strength starts at");
  // A level line still has 10 points of axis over no change, which is its bottom, so no label repeats.
  const labels = (await strength.locator(".ylab").allTextContents()).filter(Boolean);
  expect(labels.length).toBeGreaterThan(1);
  expect(new Set(labels).size).toBe(labels.length);
  for (const label of labels) expect(label).toMatch(/^(\+[\d.]+|0)%$/);
  const tops = await strength.locator(".ylab").evaluateAll((els) => els.filter((el) => el.textContent).map((el) => ({ text: el.textContent!.trim(), top: el.getBoundingClientRect().top })));
  expect(tops.sort((a, b) => b.top - a.top)[0].text).toBe("0%");
});

test("Strength names a muscle's big lift that's been gone 4 weeks while others go on, in the note's two lines", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  const back = (days: number) => new Date(Date.parse(`${user.days[7]}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  await save(page, user, [
    ...[80, 77, 73, 70, 66, 63].map((days) => [back(days), [lift("barbell-squat", 100, 5), lift("barbell-bench-press-medium-grip", 70, 5)]] as const),
    ...[52, 40, 28, 16, 4].map((days) => [back(days), [lift("leg-extensions", 50, 10), lift("dumbbell-flyes", 16, 10)]] as const),
  ]);
  await page.goto("/today");
  const strength = page.locator('[data-home-training] [data-page="strength"]');
  const note = strength.locator("[data-strength-without]");
  const keyTop = () => strength.locator("[data-map-key]").evaluate((el) => el.getBoundingClientRect().top);

  await strength.locator('[data-muscle="quadriceps"]').first().click();
  await expect(note).toHaveText(new RegExp(`^Without Barbell Squat\\s*since ${Number(back(63).slice(8))} \\w+$`));
  await expect(strength.locator("[data-strength-best]")).toHaveText(/^From\s+Leg Extensions\s+now$/);
  const top = await keyTop();
  const height = (await note.boundingBox())!.height;
  // A name too long for the row is cut short in it, so nothing under it moves.
  await strength.locator('[data-muscle="chest"]').first().click();
  await expect(note).toContainText("Without Barbell Bench Press - Medium Grip");
  await expect(note.getByText(/^since \d+ \w+$/)).toBeVisible();
  expect(await keyTop()).toBeCloseTo(top, 0);
  expect((await note.boundingBox())!.height).toBeCloseTo(height, 0);
  // All muscles have lifts enough: it's a muscle's note only.
  await strength.locator("[data-strength-summary]").click();
  await expect(strength.locator("[data-strength-who]")).toHaveText("All muscles · tap one");
  await expect(note).toHaveCount(0);
  expect(await keyTop()).toBeCloseTo(top, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // At the largest text size the summary goes under the map, and the name is still cut short inside the card.
  await page.addStyleTag({ content: "html { font-size: 30px }" });
  await page.setViewportSize({ width: 390, height: 1400 });
  await expect(page.locator("html")).toHaveClass(/dt-xl/);
  await strength.locator('[data-muscle="chest"]').first().click();
  await expect(note).toContainText("Without Barbell Bench Press - Medium Grip");
  const summary = (await strength.locator("[data-strength-summary]").boundingBox())!;
  const card = (await strength.boundingBox())!;
  expect(summary.x + summary.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
});

test("A light week doesn't dip the Strength line, and holding one of its days says so", async ({ page }) => {
  await page.goto("/");
  const user = await setup(page);
  // Monday and Wednesday for 7 weeks, always the same but for last week, a fifth lighter.
  const today = new Date(`${user.days[7]}T12:00:00Z`);
  const dayOf = (weeksAgo: number, weekday: number) =>
    new Date(today.getTime() + (weekday - ((today.getUTCDay() + 6) % 7) - weeksAgo * 7) * 86_400_000).toISOString().slice(0, 10);
  const sets = (share: number) => [lift("barbell-squat", 100 * share, 5), lift("barbell-bench-press-medium-grip", 70 * share, 5), lift("barbell-deadlift", 130 * share, 5)];
  await save(page, user, [7, 6, 5, 4, 3, 2, 1].flatMap((week) => [0, 2].map((weekday) => [dayOf(week, weekday), sets(week === 1 ? 0.8 : 1)] as const)));
  await page.goto("/today");
  const card = page.locator("[data-home-training]");
  const strength = card.locator('[data-page="strength"]');
  await card.getByRole("radio", { name: "All", exact: true }).click();
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText("Steady");

  // WebKit can't build a Touch.
  if (test.info().project.name === "webkit") return;
  const chart = strength.locator("[data-progress-chart]");
  await chart.scrollIntoViewIfNeeded();
  const touch = (type: string, share: number) => chart.evaluate((el, at) => {
    const box = el.getBoundingClientRect();
    const finger = new Touch({ identifier: 1, target: el, clientX: box.x + box.width * at.share, clientY: box.y + 70 });
    el.dispatchEvent(new TouchEvent(at.type, { bubbles: true, cancelable: true, touches: [finger], changedTouches: [finger] }));
  }, { type, share });
  const readout = strength.locator("[data-progress-readout]");
  await touch("touchstart", 0.5);
  await expect(readout).toBeVisible();
  // The finger goes back over every day of the last weeks, so each one's words are seen, the newest first. Two weeks
  // ago is further left the later in the week it is today.
  const said = new Set<string>();
  for (let share = 1; share >= 0.4; share -= 0.01) {
    await touch("touchmove", share);
    said.add((await readout.textContent())!.trim());
  }
  const word = (date: string) => [...said].find((text) => text.startsWith(`${Number(date.slice(8))} `))?.split(" · ")[1];
  expect(word(dayOf(1, 0))).toBe("light week");
  expect(word(dayOf(1, 1))).toBe("no workout");
  expect(word(dayOf(2, 0))).toMatch(/^[+−]?0%$/);
});

test("Training numbers is hidden with no workouts", async ({ page }) => {
  await page.goto("/");
  await setup(page);
  await page.goto("/today");
  await expect(page.getByRole("region", { name: "Progress", exact: true })).toBeVisible();
  await expect(page.locator("[data-home-training]")).toHaveCount(0);
});

test("Training numbers shows Strength by muscle and This week against your usual, with the strip at the bottom", async ({ page }) => {
  await page.goto("/");
  const oid = await seed(page);
  await page.goto("/today");

  const card = page.getByRole("region", { name: "Training numbers", exact: true });
  const title = card.locator("[data-progress-title]");
  await expect(title).toHaveText("Strength");
  // Two pages.
  await expect(card.locator(".ppage")).toHaveCount(2);

  // Strength: all muscles until one is tapped; the rows are push, pull, legs, the diet and upper/lower.
  const strength = card.locator('[data-page="strength"]');
  await expect(strength.locator("[data-strength-who]")).toHaveText("All muscles · tap one");
  await expect(strength.locator("[data-strength-summary] [data-num]")).toHaveText(/^([+−]\d+%|Steady)$/);
  await expect(strength.locator("[data-strength-summary]")).toContainText(/since \d+ \w+/);
  await expect(strength.locator("[data-strength-rows]")).toContainText(/(steady|[+−]\d+%) · /);
  await expect(strength).not.toContainText(/of your best|% of best|100%/);
  await expect(strength.locator("[data-diet-row]")).toBeVisible();
  await expect(strength.locator("[data-phase]").first()).toBeAttached();
  // The strip is the page's last part, under the rows, so a finger on it doesn't cover them.
  const rowsBottom = await strength.locator("[data-strength-rows]").evaluate((el) => el.getBoundingClientRect().bottom);
  const stripTop = await strength.locator("[data-progress-strip]").evaluate((el) => el.getBoundingClientRect().top);
  expect(stripTop).toBeGreaterThanOrEqual(rowsBottom);
  // The map is centred in its room, and grows into the height This week's grid gives the card.
  const map = strength.locator("[data-strength-map]");
  const figure = await map.locator("svg").first().boundingBox();
  expect(figure!.height).toBeGreaterThan(152);
  const [mapBox, figures] = await map.evaluate((el) => {
    const svgs = [...el.querySelectorAll("svg")].map((svg) => svg.getBoundingClientRect());
    return [el.getBoundingClientRect().toJSON(), { left: svgs[0].left, right: svgs.at(-1)!.right, top: svgs[0].top, bottom: svgs[0].bottom }];
  });
  expect(Math.abs((figures.left - mapBox.left) - (mapBox.right - figures.right))).toBeLessThan(2);
  expect(Math.abs((figures.top - mapBox.top) - (mapBox.bottom - figures.bottom))).toBeLessThan(2);
  await expect(strength.locator('[data-map-key="shades"]')).toBeVisible();
  await strength.locator('[data-muscle="quadriceps"]').first().click();
  await expect(strength.locator("[data-strength-who]")).toHaveText("Quadriceps");
  // The picked muscle takes the accent, the others go pale, and the key says so.
  await expect(strength.locator('[data-muscle="quadriceps"]').first()).toHaveAttribute("style", /fill: var\(--color-hit\)/);
  await expect(strength.locator('[data-muscle="chest"]').first()).toHaveAttribute("style", /fill: color-mix\(in srgb, var\(--color-hit\) 30%/);
  await expect(strength.locator('[data-map-key="picked"]')).toHaveText(/picked\s*others/);
  // Picking doesn't resize the map.
  expect((await map.locator("svg").first().boundingBox())!.height).toBeCloseTo(figure!.height, 0);
  // A muscle's rows are its lifts, each with its best.
  await expect(strength.locator('[data-lift-row="barbell-squat"]')).toContainText(/best \d+(\.5)? kg/);
  await expect(strength.locator('[data-lift-row="barbell-squat"]')).toBeVisible();
  // Outside the map is all of them again.
  await strength.locator("[data-strength-summary]").click();
  await expect(strength.locator("[data-strength-who]")).toHaveText("All muscles · tap one");

  // This week: six tiles, the tapped one's weeks as bars, and the hard sets per muscle under them.
  await card.getByRole("button", { name: "This week", exact: true }).click();
  await expect(title).toHaveText("This week");
  const week = card.locator('[data-page="week"]');
  await expect(week.locator("[data-tile]")).toHaveCount(6);
  // A week of training is too little for a usual: no ups or downs until 3 weeks count.
  await expect(card.locator("[data-range-period]")).toHaveText(/usual: [0-2] of 3 weeks$/);
  await expect(week.locator('[data-tile="workouts"] .tus')).toHaveText("no usual yet");
  await week.locator('[data-tile="workouts"]').click();
  await expect(week.locator('[data-tile="workouts"]')).toHaveAttribute("aria-pressed", "true");
  await expect(week.locator("[data-week-bar]").first()).toBeVisible();
  // Bars stand on the zero line, not below it.
  const zero = await week.locator(".ylab", { hasText: /^0$/ }).evaluate((el) => parseFloat((el as HTMLElement).style.top));
  for (const bottom of await week.locator("[data-week-bar]").evaluateAll((bars) => bars.map((bar) => Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))))) {
    expect(Math.abs(bottom - zero)).toBeLessThan(0.5);
  }
  await expect(week.locator('[data-grid-row="Quads"]')).toBeVisible();
  await expect(week.locator("[data-grid-row]")).toHaveCount(13);
  await expect(week.locator('[data-grid-row="Core"]')).toBeVisible();
  const gridBottom = await week.locator("[data-muscle-grid]").evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await week.locator("[data-progress-strip]").evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(gridBottom);

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("[data-home-training]").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 140)).join(" ;; ")}`)).toEqual([]);

  // The cog: Strength always on, This week can go; no lines to pick.
  await card.getByRole("button", { name: "Choose training pages" }).click();
  const sheet = page.getByRole("dialog", { name: "Training numbers pages" });
  await expect(sheet.getByRole("heading", { level: 3 })).toHaveText(["Training"]);
  await expect(sheet.locator("[data-picks]")).toHaveCount(0);
  await expect(sheet.getByRole("switch", { name: /^Strength/ })).toBeDisabled();
  const weekSwitch = sheet.getByRole("switch", { name: /^This week/ });
  await expect(weekSwitch).toHaveAttribute("aria-checked", "true");
  await weekSwitch.click();
  await expect(weekSwitch).toHaveAttribute("aria-checked", "false");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(card.locator(".ppage")).toHaveCount(1);

  // The choice is on the account.
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).profile.trainingNumbersHidden)
    .toEqual(["week"]);
});
