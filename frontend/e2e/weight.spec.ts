import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Locator, type Page } from "./base";

const widths = [390, 820, 1440] as const;

function headers(oid: string): Record<string, string> {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

async function clock(page: Page) {
  return page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return format.format(date);
    };
    return { zone, today: day(0), yesterday: day(-1), earlier: day(-2), ago: day(-29), ago9: day(-9), minus7: day(-7), minus8: day(-8) };
  });
}

async function sign(page: Page, oid: string) {
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
}

function profileBody(zone: string, goalWeightKg: number) {
  return {
    sex: "male",
    birthYear: 1990,
    heightCm: 180,
    activity: "moderate",
    goal: "lose",
    rateKgPerWeek: 0.5,
    goalWeightKg,
    proteinSetting: "normal",
    proteinGramsPerKg: 2,
    fatSetting: "normal",
    fatPercent: 25,
    timeZone: zone,
  };
}

async function putWeighIn(request: APIRequestContext, oid: string, date: string, kg: number, zone: string, confirm = false) {
  const response = await request.put(`/api/weigh-ins/${date}`, {
    headers: headers(oid),
    data: { kg, timeZone: zone, confirm },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function seedPastWeighIn(request: APIRequestContext, oid: string, date: string, kg: number) {
  if (!/^[\w.-]+$/.test(oid) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Refusing to seed an unexpected id or date.");
  }
  const created = await request.get("/api/me", { headers: headers(oid) });
  expect(created.ok(), await created.text()).toBeTruthy();
  execFileSync("psql", [
    "-h", "127.0.0.1",
    "-U", "gymbro",
    "-d", "gymbro",
    "-v", "ON_ERROR_STOP=1",
    "-c",
    `insert into weigh_ins (id, user_id, local_date, kg, updated_at) values (gen_random_uuid(), '${oid}', '${date}', ${kg.toFixed(1)}, now());`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
}

async function putProfile(request: APIRequestContext, oid: string, zone: string, goalWeightKg: number) {
  const response = await request.put("/api/profile", {
    headers: headers(oid),
    data: profileBody(zone, goalWeightKg),
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function openApp(page: Page, oid: string, width: number) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await sign(page, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
}

async function expectClean(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations, JSON.stringify(results.violations.map((item) => ({
    id: item.id,
    impact: item.impact,
    nodes: item.nodes.slice(0, 3).map((node) => node.html),
  })))).toEqual([]);
}

test("low accuracy dot, sheet, and profile", async ({ page }) => {
  const oid = `e2e-low-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  for (const width of widths) {
    await openApp(page, oid, width);
    await expect(page.getByText("not ready")).toHaveCount(0);
    await expect(page.getByText("provisional")).toHaveCount(0);
    if (width < 600) {
      await expect(page.locator(".wcard")).toHaveCount(0);
      await expect(page.locator("[data-home-summary]")).toContainText("latest 83.6");
    } else {
      const dot = page.getByRole("button", { name: /Low accuracy/ }).first();
      await expect(dot).toBeVisible();
      const box = await dot.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByText(/latest 83\.6 · low accuracy/)).toBeVisible();
      await expectClean(page);
      await dot.click();
      await expect(page.getByRole("heading", { name: "Low accuracy" })).toBeVisible();
      await expect(page.getByText("Only 1 weigh-in this week, so the trend is less accurate.")).toBeVisible();
      await expect(page.getByRole("dialog").getByRole("button", { name: "Log weight", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Got it" })).toBeVisible();
      await expectClean(page);
      await page.getByRole("button", { name: "Got it" }).click();
    }
    await page.getByRole("link", { name: "Profile" }).click();
    const trendButton = page.getByRole("button", { name: /trend · low accuracy/i });
    await expect(trendButton).toContainText("83.6");
    await expect(trendButton).not.toContainText("83.60");
    if (width === 1440) {
      await expect(page.locator("aside.side").getByRole("button", { name: /Low accuracy/ })).toBeVisible();
    }
  }
});

test("fresh start asks, and Not now keeps the targets and is remembered", async ({ page }) => {
  const oid = `e2e-fresh-no-${Date.now()}`;
  const when = await clock(page);
  await seedPastWeighIn(page.request, oid, when.ago, 80);
  await putProfile(page.request, oid, when.zone, 70);
  await putWeighIn(page.request, oid, when.today, 90, when.zone, true);
  const before = await (await page.request.get("/api/profile", { headers: headers(oid) })).json();
  for (const width of widths) {
    await openApp(page, oid, width);
    await expect(page.getByRole("heading", { name: "Fresh start" })).toBeVisible();
    await expect(page.getByText("Recalculate your targets from today's weight?")).toBeVisible();
    await expect(page.getByText(/\d[\d,]* → \d[\d,]* kcal/)).toBeVisible();
    await page.getByRole("button", { name: /Open weight|Weigh in/ }).first().click();
    const sheet = page.getByRole("dialog", { name: "Log weight" });
    await expect(sheet.getByRole("region", { name: "Last 30 days" })).toBeVisible();
    await expect(sheet.locator("[data-trend-line]")).toContainText("Trend 90.0 kg");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Log weight" })).toHaveCount(0);
    await expectClean(page);
  }
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("heading", { name: "Fresh start" })).toHaveCount(0);
  const after = await (await page.request.get("/api/profile", { headers: headers(oid) })).json();
  expect(after.targets.reason).toBe(before.targets.reason);
  expect(after.targets.kcal).toBe(before.targets.kcal);
  expect(after.targets.reason).not.toBe("fresh_start");
  // The answer is kept on the server, so loading the app again does not ask again.
  const settled = await (await page.request.get("/api/profile", { headers: headers(oid) })).json();
  expect(settled.weight.freshStart.recalculatePending).toBe(false);
  await page.reload();
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByText("Recalculate your targets from today's weight?")).toHaveCount(0);
});

test("fresh start Recalculate writes today's fresh_start target", async ({ page }) => {
  const oid = `e2e-fresh-yes-${Date.now()}`;
  const when = await clock(page);
  await seedPastWeighIn(page.request, oid, when.ago, 80);
  await putProfile(page.request, oid, when.zone, 70);
  await putWeighIn(page.request, oid, when.today, 90, when.zone, true);
  await openApp(page, oid, 390);
  // The card shows what accepting saves: the formula at today's weight.
  const card = page.getByRole("region", { name: "Fresh start" });
  const shown = (await card.getByText(/→ [\d,]+ kcal/).textContent())?.match(/→ ([\d,]+) kcal/)?.[1]?.replace(/,/g, "");
  await card.getByRole("button", { name: "Recalculate" }).click();
  await expect(page.getByRole("heading", { name: "Fresh start" })).toHaveCount(0);
  const after = await (await page.request.get("/api/profile", { headers: headers(oid) })).json();
  expect(after.targets.reason).toBe("fresh_start");
  expect(after.targets.reasons).toEqual(["profile_change", "fresh_start"]);
  expect(after.targets.weightKg).toBe(90);
  expect(Number(shown)).toBe(after.targets.kcal);
  await expect(page.getByText(/New target from today/)).toBeHidden({ timeout: 6000 });
  await expectClean(page);
});

test("typo guard asks inline and Fix it saves nothing", async ({ page }) => {
  const oid = `e2e-typo-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.yesterday, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  for (const width of widths) {
    await openApp(page, oid, width);
    await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
    await expect(page.getByRole("heading", { name: "Log weight" })).toBeVisible();
    await expect(page.getByText("Last 30 days")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Log weight" }).getByRole("img", { name: "Weight chart" })).toBeVisible();
    const field = page.getByRole("textbox", { name: "Weight in kilograms" });
    await field.fill("38.6");
    await page.getByRole("button", { name: /^Save( |$)/ }).click();
    await expect(page.getByRole("heading", { name: "Is 38.6 kg right?" })).toBeVisible();
    const guard = page.getByRole("alertdialog");
    await expect(guard).toContainText("83.6 kg");
    await expect(guard).not.toContainText("83.60");
    await expectClean(page);
    await page.getByRole("button", { name: "Fix it" }).click();
    await expect(page.getByRole("heading", { name: "Is 38.6 kg right?" })).toHaveCount(0);
    const listed = await (await page.request.get("/api/weigh-ins", { headers: headers(oid) })).json();
    expect(listed.weighIns.some((row: { kg: number }) => row.kg === 38.6)).toBeFalsy();
    await page.getByRole("button", { name: "Close", exact: true }).click();
  }
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await page.getByRole("textbox", { name: "Weight in kilograms" }).fill("38.6");
  await page.getByRole("button", { name: /^Save( |$)/ }).click();
  await page.getByRole("button", { name: "Yes, save 38.6 kg", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Log weight" })).toHaveCount(0);
  const saved = await (await page.request.get(`/api/weigh-ins?from=${when.today}&to=${when.today}`, { headers: headers(oid) })).json();
  expect(saved.weighIns[0].kg).toBe(38.6);
  const kept = await (await page.request.get(`/api/weigh-ins?from=${when.yesterday}&to=${when.yesterday}`, { headers: headers(oid) })).json();
  expect(kept.weighIns[0].kg).toBe(83.6);
});

test("a number or day changed while the typo guard asks takes the question away, and is asked about itself", async ({ page }) => {
  const oid = `e2e-typo-changed-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.yesterday, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  const saved = async () => (await (await page.request.get(`/api/weigh-ins?from=${when.today}&to=${when.today}`, { headers: headers(oid) })).json())
    .weighIns.map((row: { kg: number }) => row.kg);
  await openApp(page, oid, 1280);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  const field = page.getByRole("textbox", { name: "Weight in kilograms" });
  const save = page.getByRole("button", { name: /^Save( |$)/ });
  const guard = page.getByRole("alertdialog");
  await field.fill("38.6");
  await save.click();
  await expect(guard).toContainText("Is 38.6 kg right?");
  // − changes the number: the question was about 38.6, so its Yes can't save 38.5.
  await page.getByRole("button", { name: "0.1 kg less" }).click();
  await expect(guard).toHaveCount(0);
  await save.click();
  await expect(guard).toContainText("Is 38.5 kg right?");
  // A likely number has nothing to ask about.
  await field.fill("83.2");
  await expect(guard).toHaveCount(0);
  expect(await saved()).toEqual([]);

  // Changed before the server has asked: that question is not shown either.
  const changeWhileAsking = async (change: () => Promise<void>) => {
    await field.fill("38.6");
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/weigh-ins/*", async (route) => {
      await held;
      await route.continue();
    }, { times: 1 });
    const asked = page.waitForRequest((request) => request.method() === "PUT" && request.url().includes("/api/weigh-ins/"));
    const answered = page.waitForResponse((response) => response.url().includes("/api/weigh-ins/") && response.status() === 409);
    await save.click();
    await asked;
    await change();
    release();
    await (await answered).finished();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(guard).toHaveCount(0);
  };
  const pickDay = async (day: string) => {
    await page.getByRole("button", { name: /^Weigh-in day/ }).click();
    await page.locator(`.dayopt[data-date="${day}"]`).click();
  };
  // The same number on another day is another weigh-in.
  await changeWhileAsking(async () => {
    await pickDay(when.yesterday);
    await field.fill("38.6");
  });
  await pickDay(when.today);
  await changeWhileAsking(() => field.fill("83.1"));
  await save.click();
  await expect(page.getByRole("heading", { name: "Log weight" })).toHaveCount(0);
  expect(await saved()).toEqual([83.1]);
});

test("a back-dated weigh-in is checked against the day before it", async ({ page }) => {
  const oid = `e2e-back-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.earlier, 83.6, when.zone);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await page.getByRole("button", { name: "Weigh-in day" }).click();
  await page.getByRole("option").nth(1).click();
  await page.getByRole("textbox", { name: "Weight in kilograms" }).fill("90");
  await page.getByRole("button", { name: /^Save( |$)/ }).click();
  await expect(page.getByRole("heading", { name: "Is 90.0 kg right?" })).toBeVisible();
  const guard = page.getByRole("alertdialog");
  await expect(guard).toContainText("83.6 kg");
  await expect(guard).not.toContainText("83.60");
  await page.getByRole("button", { name: "Fix it" }).click();
  const listed = await (await page.request.get("/api/weigh-ins", { headers: headers(oid) })).json();
  expect(listed.weighIns.some((row: { localDate: string }) => row.localDate === when.yesterday)).toBeFalsy();
});

test("goal reached asks on the latest weigh-in and changes nothing until chosen", async ({ page }) => {
  const oid = `e2e-goal-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 84);
  for (const width of widths) {
    await openApp(page, oid, width);
    await expect(page.getByRole("heading", { name: "You've reached your goal weight" })).toBeVisible();
    await expectClean(page);
  }
  await page.getByRole("button", { name: "Keep my goal" }).click();
  await expect(page.getByRole("heading", { name: "You've reached your goal weight" })).toHaveCount(0);
  // Kept on the account: the goal stays, and the card is gone on every device for this weigh-in.
  await expect.poll(async () => (await (await page.request.get("/api/profile", { headers: headers(oid) })).json()).weight.goalReached).toBe(false);
  const after = await (await page.request.get("/api/profile", { headers: headers(oid) })).json();
  expect(after.profile.goal).toBe("lose");
  await page.evaluate(() => sessionStorage.clear());
  await openApp(page, oid, 390);
  await expect(page.getByRole("region", { name: "Today's macros" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "You've reached your goal weight" })).toHaveCount(0);
});

test("35.2a the only weigh-in explains why delete is blocked and offers Edit", async ({ page }) => {
  const oid = `e2e-35-2a-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(page.getByText("Today's weigh-in is 83.6 kg · saving replaces it")).toBeVisible();
  await expect(page.getByText("This is your only weigh-in, so it can't be deleted.")).toBeVisible();
  await page.getByRole("button", { name: "Edit your only weigh-in" }).click();
  await expect(page.getByRole("textbox", { name: "Weight in kilograms" })).toBeFocused();
  const listed = await (await page.request.get("/api/weigh-ins", { headers: headers(oid) })).json();
  expect(listed.weighIns).toHaveLength(1);
  expect(listed.weighIns[0].canDelete).toBe(false);
  const blocked = await page.request.delete(`/api/weigh-ins/${when.today}`, { headers: headers(oid) });
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({ code: "only_weigh_in" });
});

test("35.2b editing the only weigh-in updates the trend", async ({ page }) => {
  const oid = `e2e-35-2b-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 80, when.zone);
  await putProfile(page.request, oid, when.zone, 70);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await page.getByRole("textbox", { name: "Weight in kilograms" }).fill("84");
  await page.getByRole("button", { name: /^Save( |$)/ }).click();
  await expect(page.getByRole("heading", { name: "Log weight" })).toHaveCount(0);
  await expect(page.locator("[data-home-summary]")).toContainText("84.0");
  const trend = await (await page.request.get("/api/weight/trend", { headers: headers(oid) })).json();
  expect(trend.trendKg).toBe(84);
  expect(trend.latestKg).toBe(84);
});

test("35.3a dot copy when the last weigh-in was 9 days ago", async ({ page }) => {
  const oid = `e2e-35-3a-${Date.now()}`;
  const when = await clock(page);
  await seedPastWeighIn(page.request, oid, when.ago9, 83.6);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 820);
  await page.getByRole("button", { name: /Low accuracy/ }).first().click();
  await expect(page.getByText(
    "No weigh-ins in the last 7 days (last one 9 days ago), so the trend is held where it was then.",
  )).toBeVisible();
});

test("35.7b weights outside 30 to 300 kg are rejected in the sheet", async ({ page }) => {
  const oid = `e2e-35-7b-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.yesterday, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  const field = page.getByRole("textbox", { name: "Weight in kilograms" });
  await field.fill("29.9");
  await expect(page.getByRole("alert")).toContainText("between 30 and 300");
  await expect(page.getByRole("button", { name: /^Save( |$)/ })).toBeDisabled();
  await field.fill("300.1");
  await expect(page.getByRole("alert")).toContainText("between 30 and 300");
  await field.fill("300");
  await page.getByRole("button", { name: /^Save( |$)/ }).click();
  await expect(page.getByRole("heading", { name: "Is 300.0 kg right?" })).toBeVisible();
});

test("35.11b the weight sheet earliest date is today minus 7", async ({ page }) => {
  const oid = `e2e-35-11b-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await page.getByRole("button", { name: "Weigh-in day" }).click();
  const values = await page.getByRole("listbox", { name: "Weigh-in day" }).getByRole("option").evaluateAll((options) =>
    options.map((option) => (option as HTMLElement).dataset.date ?? ""));
  expect(values).toHaveLength(8);
  expect([...values].sort()[0]).toBe(when.minus7);
  expect(values).not.toContain(when.minus8);
  expect(values).toContain(when.today);
});

test("undo restores the deleted weigh-in", async ({ page }) => {
  const oid = `e2e-undo-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.yesterday, 83.6, when.zone);
  await putWeighIn(page.request, oid, when.today, 84, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  const gone = await (await page.request.get("/api/weigh-ins", { headers: headers(oid) })).json();
  expect(gone.weighIns).toEqual([{ localDate: when.yesterday, kg: 83.6, canDelete: false }]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/latest 84\.0/)).toBeVisible();
  const restored = await (await page.request.get("/api/weigh-ins", { headers: headers(oid) })).json();
  expect(restored.weighIns).toEqual([
    { localDate: when.today, kg: 84, canDelete: true },
    { localDate: when.yesterday, kg: 83.6, canDelete: true },
  ]);
});

async function tapCenter(page: Page, locator: Locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test("the weigh-in chip opens the sheet and the summary shows the latest weigh-in", async ({ page }) => {
  const oid = `e2e-card-${Date.now()}`;
  const when = await clock(page);
  await putWeighIn(page.request, oid, when.today, 83.6, when.zone);
  await putProfile(page.request, oid, when.zone, 80);
  await openApp(page, oid, 390);
  await expect(page.locator(".wcard")).toHaveCount(0);
  const summary = page.locator("[data-home-summary]");
  await expect(summary).toContainText("83.6");
  await expect(summary).toContainText("latest 83.6");
  await expect(summary).not.toContainText("83.60");
  for (const rootPx of [null, 53] as const) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size == null ? "" : `${size}px`;
      window.dispatchEvent(new Event("resize"));
    }, rootPx);
    const chip = page.getByRole("button", { name: "Weigh in" });
    const box = await chip.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await chip.click();
    await expect(page.getByRole("dialog", { name: "Log weight" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Weight in kilograms" })).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Log weight" })).toHaveCount(0);
  }
});
