import { expect, test, type Page } from "./base";
import { beforeKeys, expectAccessible, tapKeys, turnTo } from "./dial";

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
    return { zone, today: day(0), yesterday: day(-1), earlier: day(-3) };
  });
}

async function seed(page: Page, oid: string) {
  const request = page.request;
  const when = await clock(page);
  for (const [date, kg] of [[when.earlier, 84], [when.yesterday, 83.6]] as const) {
    const response = await request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg, timeZone: when.zone } });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  const profile = await request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  return when;
}

async function openSheet(page: Page, oid: string) {
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  await page.goto("/today");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  const sheet = page.getByRole("dialog", { name: "Log weight" });
  await expect(sheet.getByRole("heading", { name: "Log weight" })).toBeVisible();
  return sheet;
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the weight is typed on the keys over Save without its point: grey until then, 824 is 82.4 and 82 is 82.0", async ({ page }) => {
    const oid = `e2e-wdigits-${Date.now()}-${test.info().project.name}`;
    const when = await seed(page, oid);
    const sheet = await openSheet(page, oid);
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.classList.contains("kb-proxy") ?? false)).toBe(false);
    const figure = sheet.locator("[data-big-number]");
    // Nothing typed yet: the last weigh-in, in grey, and nothing to save.
    await expect(figure).toHaveText("83.6 kg");
    await expect(figure).toHaveClass(/ghost/);
    await expect(sheet.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(sheet.locator("[data-preview]")).toHaveCount(0);
    await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
    await expectAccessible(page, '[role="dialog"]');

    // Everything fits on an iPhone 15 without scrolling the sheet, and the trend stays in sight.
    const overflow = await sheet.locator(".sheet-body").evaluate((node) => ({
      down: node.scrollHeight - node.clientHeight,
      side: node.scrollWidth - node.clientWidth,
    }));
    expect(overflow.down).toBeLessThanOrEqual(1);
    expect(overflow.side).toBeLessThanOrEqual(1);
    await expect(sheet.locator("[data-trend-line]")).toContainText(/^Trend \d+\.\d kg/);

    await tapKeys(sheet, "824");
    await expect(figure).toHaveText("82.4 kg");
    await expect(figure).not.toHaveClass(/ghost/);
    await expect(sheet.getByText(/Last weigh-in 83\.6 kg yesterday · \d+\.\d kg under trend/)).toBeVisible();
    await expect(sheet.locator("[data-preview]")).toHaveCount(1);
    await expect(sheet.getByRole("button", { name: "Save 82.4 kg" })).toBeEnabled();
    // A tenth at a time, and the next digit starts the number again.
    await tapKeys(sheet, ["+"]);
    await expect(figure).toHaveText("82.5 kg");
    await tapKeys(sheet, "8");
    await expect(sheet.getByText("Between 30 and 300 kg")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    // Whole kilos without their tenth: the button says what is saved.
    await tapKeys(sheet, "2");
    await sheet.getByRole("button", { name: "Save 82.0 kg" }).click();
    await expect(sheet).toHaveCount(0);
    const saved = await (await page.request.get(`/api/weigh-ins?from=${when.today}&to=${when.today}`, { headers: headers(oid) })).json();
    expect(saved.weighIns[0].kg).toBe(82);

    // A tap on the grey number takes it as it is.
    const again = await openSheet(page, oid);
    await expect(again.getByText("Today's weigh-in is 82.0 kg · saving replaces it")).toBeVisible();
    await again.locator("[data-big-number]").click();
    await expect(again.locator("[data-big-number]")).not.toHaveClass(/ghost/);
    await expect(again.getByRole("button", { name: "Save 82.0 kg" })).toBeEnabled();
  });

  for (const input of ["keys", "wheel"] as const) {
    test(`a number changed on the ${input} takes the typo question away, and the keys or the wheel stay where they are`, async ({ page }) => {
      if (input === "wheel") await beforeKeys(page);
      const oid = `e2e-wasked-${input}-${Date.now()}-${test.info().project.name}`;
      const when = await seed(page, oid);
      const sheet = await openSheet(page, oid);
      await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
      const change = (kg: number) => input === "keys" ? tapKeys(sheet, String(kg * 10)) : turnTo(sheet, kg);
      const top = async () => (await sheet.locator(input === "keys" ? "[data-number-keys]" : "[data-inline-dial]").boundingBox())!.y;
      const guard = sheet.getByRole("alertdialog");
      await change(93);
      await sheet.getByRole("button", { name: "Save 93.0 kg" }).click();
      await expect(guard).toContainText("Is 93.0 kg right?");
      const before = await top();
      await change(83);
      await expect(guard).toHaveCount(0);
      expect(await top()).toBeCloseTo(before, 0);
      await sheet.getByRole("button", { name: "Save 83.0 kg" }).click();
      await expect(sheet).toHaveCount(0);
      const saved = await (await page.request.get(`/api/weigh-ins?from=${when.today}&to=${when.today}`, { headers: headers(oid) })).json();
      expect(saved.weighIns.map((row: { kg: number }) => row.kg)).toEqual([83]);
    });
  }

  test("before the keys, the weight sheet turns a wheel set in over Save, grey until turned, and previews on the chart", async ({ page }) => {
    await beforeKeys(page);
    const oid = `e2e-wwheel-${Date.now()}-${test.info().project.name}`;
    const when = await seed(page, oid);
    const sheet = await openSheet(page, oid);
    // No field and no keys on a phone: the wheel is in the sheet, nothing opens over it.
    await expect(sheet.locator("[data-number-keys]")).toHaveCount(0);
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    const dial = sheet.locator("[data-inline-dial]");
    const shown = dial.locator("[data-inline-dial-value]");
    // Opening must not leave the hidden text proxy focused: on iOS that raises the letter keyboard over the sheet.
    expect(await page.evaluate(() => document.activeElement?.classList.contains("kb-proxy") ?? false)).toBe(false);
    // Nothing picked yet: the last weigh-in, in grey, on tenths.
    await expect(shown).toHaveText("83.6kg");
    await expect(shown).toHaveClass(/ghost/);
    await expect(dial.getByRole("slider", { name: "Weight" })).toBeVisible();
    await expect(dial.getByRole("group", { name: "Step" }).getByRole("button", { name: "0.1" })).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(sheet.locator("[data-preview]")).toHaveCount(0);

    // Everything fits on an iPhone 15 without scrolling the sheet.
    const overflow = await sheet.locator(".sheet-body").evaluate((node) => ({
      down: node.scrollHeight - node.clientHeight,
      side: node.scrollWidth - node.clientWidth,
    }));
    expect(overflow.down).toBeLessThanOrEqual(1);
    expect(overflow.side).toBeLessThanOrEqual(1);
    await expect(sheet.getByRole("region", { name: "Last 30 days" })).toBeVisible();
    await expect(sheet.locator("[data-trend-line]")).toContainText(/^Trend \d+\.\d kg/);

    // Turned, the number is the sheet's: black, said against the trend, drawn on the chart.
    await turnTo(sheet, 82.4);
    await expect(shown).toHaveText("82.4kg");
    await expect(shown).not.toHaveClass(/ghost/);
    await expect(sheet.getByText(/Last weigh-in 83\.6 kg yesterday · \d+\.\d kg under trend/)).toBeVisible();
    await expect(sheet.locator("[data-preview]")).toHaveCount(1);
    // ↺ goes back to the number shown first.
    await dial.getByRole("button", { name: "Back to the weight shown first" }).click();
    await expect(shown).toHaveText("83.6kg");
    await turnTo(sheet, 82.5);

    const save = sheet.getByRole("button", { name: "Save 82.5 kg" });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(sheet).toHaveCount(0);
    const saved = await (await page.request.get(`/api/weigh-ins?from=${when.today}&to=${when.today}`, { headers: headers(oid) })).json();
    expect(saved.weighIns[0].kg).toBe(82.5);

    // Reopened, the hint says what a new number would replace; a tap on the grey number takes it as it is.
    const again = await openSheet(page, oid);
    await expect(again.getByText("Today's weigh-in is 82.5 kg · saving replaces it")).toBeVisible();
    await expect(page.locator(".sheet-root.sheet-enter-active")).toHaveCount(0);
    const box = (await again.locator("[data-inline-dial-value]").boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(again.locator("[data-inline-dial-value]")).not.toHaveClass(/ghost/);
    await expect(again.getByText(/^Replaces today's 82\.5 kg/)).toBeVisible();
    await expect(again.getByRole("button", { name: "Save 82.5 kg" })).toBeEnabled();
  });
});

test("with a keyboard the weight sheet types in its field", async ({ page }) => {
  test.skip(!(await page.evaluate(() => matchMedia("(hover: hover)").matches)), "This browser reports no hover.");
  await page.setViewportSize({ width: 1280, height: 900 });
  const oid = `e2e-wkeys-${Date.now()}-${test.info().project.name}`;
  await seed(page, oid);
  const sheet = await openSheet(page, oid);
  const field = sheet.getByRole("textbox", { name: "Weight in kilograms" });
  await expect(sheet.locator("[data-inline-dial]")).toHaveCount(0);
  await expect(field).toHaveAttribute("inputmode", "decimal");
  await field.fill("82.4");
  await expect(sheet.getByRole("button", { name: "Save 82.4 kg" })).toBeEnabled();
  await expect(sheet.locator("[data-preview]")).toHaveCount(1);
});
