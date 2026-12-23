import { expect, test, type Locator, type Page } from "@playwright/test";

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("select mode keeps food rows inside the list and gives the check its own slot", async ({ page }) => {
  const oid = `e2e-select-rows-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 84, timeZone: when.zone } })).ok()).toBeTruthy();
  expect((await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  })).ok()).toBeTruthy();
  for (const [key, time, name, kcal] of [
    ["oats", "11:57", "Fictional select oats", 700],
    ["roll", "18:43", "Fictional select roll", 760],
  ] as const) {
    expect((await page.request.post("/api/log-entries", {
      headers: headers(oid),
      data: { idempotencyKey: `${oid}-${key}`, localDate: when.today, timeZone: when.zone, time, name, kcal, protein: 15, fat: 40, carbs: 70 },
    })).ok()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
    document.documentElement.classList.add("demo-statusbar");
  }, oid);

  await page.goto("/log");
  await page.evaluate(() => document.documentElement.classList.add("demo-statusbar"));
  const oats = page.locator("main .line").filter({ hasText: "Fictional select oats" });
  const roll = page.locator("main .line").filter({ hasText: "Fictional select roll" });
  await expect(oats).toBeVisible();
  const before = await edge(oats);
  const tab = page.locator("nav.tabbar");
  const tabBox = await tab.boundingBox();
  const resting = await frame(page);
  if (test.info().project.name === "chromium") {
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-bars-tab.png", clip: { x: 0, y: 704, width: 390, height: 140 } });
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-row-rest.png" });
  }

  const restTop = (await oats.boundingBox())!.y;
  const selectAt = (await page.getByRole("button", { name: "Select", exact: true }).boundingBox())!;
  await page.getByRole("button", { name: "Select", exact: true }).click();
  // Select turns into Done in the same spot, and Add food stays (disabled), so nothing moves.
  const done = page.locator(".selhead").getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeVisible();
  expect((await done.boundingBox())!.y).toBeCloseTo(selectAt.y, 0);
  expect((await oats.boundingBox())!.y).toBeCloseTo(restTop, 0);
  await expect(page.locator(".addrow")).toBeDisabled();
  await oats.getByRole("button", { name: "Select Fictional select oats" }).click();
  const bar = page.getByRole("toolbar", { name: "Selected entries" });
  await expect(bar).toBeVisible();
  const barBox = await bar.boundingBox();
  const selecting = await frame(page);
  expect(tabBox).toBeTruthy();
  expect(barBox).toBeTruthy();
  expect(barBox!.height).toBeCloseTo(tabBox!.height, 0);
  expect(barBox!.y).toBeCloseTo(tabBox!.y, 0);
  expect(barBox!.height).toBeCloseTo(84, 0);
  expect(selecting.pad).toBe(resting.pad);
  expect(selecting.scroll).toBe(resting.scroll);
  expect(selecting.head).toBeCloseTo(resting.head, 0);
  await expect(bar.getByRole("button", { name: "Save as group" })).toBeDisabled();
  await expect(bar.getByRole("button", { name: "Copy to…" })).toBeEnabled();
  for (const name of ["Cancel", "Select all", "Copy to…", "Save as group", "Save as recipe", "Delete"]) {
    const hit = await bar.getByRole("button", { name }).boundingBox();
    expect(hit!.width).toBeGreaterThanOrEqual(44);
    expect(hit!.height).toBeGreaterThanOrEqual(44);
  }
  if (test.info().project.name === "chromium") {
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-bars-select.png", clip: { x: 0, y: 704, width: 390, height: 140 } });
  }
  await expect.poll(() => oats.locator(".ftile").evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(32, 0);

  await expectRow(oats, roll, before);
  await expectCentered(oats);
  await expectCentered(roll);
  await expectFlush(page.locator("main"));
  if (test.info().project.name === "chromium") {
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-select-log.png" });
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-row-select.png" });
  }

  await done.click();
  await expect(bar).toBeHidden();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  await expect(page.locator(".addrow")).toBeEnabled();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.locator("main.today .logc")).toBeVisible();
  await expectFlush(page.locator("main.today .logc"));
  if (test.info().project.name === "chromium") {
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-home.png" });
  }
  const homeOats = page.locator("main.today .logc .line").filter({ hasText: "Fictional select oats" });
  const homeRoll = page.locator("main.today .logc .line").filter({ hasText: "Fictional select roll" });
  await expect(homeOats).toBeVisible();
  await expectCentered(homeOats);
  await expectCentered(homeRoll);
  const homeRest = { line: (await homeOats.boundingBox())!.y, card: (await page.locator("main.today .logc").boundingBox())!.height };
  await homeOats.evaluate((el) => {
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, pointerType: "touch", pointerId: 1,
      clientX: box.x + 80, clientY: box.y + 20,
    }));
  });
  await page.waitForTimeout(520);
  await expect(page.getByRole("toolbar", { name: "Selected entries" })).toBeVisible();
  await expect.poll(() => homeOats.locator(".ftile").evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(32, 0);
  const card = await page.locator("main.today .logc").boundingBox();
  // The Add food pill turns into Done; the header, the rows and the card keep their size.
  await expect(page.locator("main.today .logc .foodhead").getByRole("button", { name: "Done", exact: true })).toBeVisible();
  expect((await homeOats.boundingBox())!.y).toBeCloseTo(homeRest.line, 0);
  expect(card!.height).toBeCloseTo(homeRest.card, 0);
  const homeLine = await homeOats.boundingBox();
  expect(card).toBeTruthy();
  expect(homeLine).toBeTruthy();
  expect(homeLine!.x).toBeGreaterThanOrEqual(card!.x + 12);
  expect(homeLine!.x + homeLine!.width).toBeLessThanOrEqual(card!.x + card!.width - 12);
  await expectRow(homeOats, homeRoll);
  await expectCentered(homeOats);
  await expectCentered(homeRoll);
  await expectFlush(page.locator("main.today .logc"));
  if (test.info().project.name === "chromium") {
    await page.screenshot({ path: "/opt/cursor/artifacts/iphone40-select-home.png" });
  }
});

async function frame(page: Page) {
  return page.evaluate(() => {
    const screen = document.querySelector("main.screen");
    const scroller = document.querySelector(".scroller");
    const head = document.querySelector("h1");
    return {
      pad: screen ? getComputedStyle(screen).paddingBottom : "",
      scroll: scroller ? scroller.scrollTop : 0,
      head: head ? head.getBoundingClientRect().top : 0,
    };
  });
}

async function expectFlush(scope: Locator) {
  const metrics = await scope.locator("[data-log-entries]").evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const rows = [...el.querySelectorAll(".line")];
    const first = rows[0].getBoundingClientRect();
    const last = rows[rows.length - 1].getBoundingClientRect();
    const frow = getComputedStyle(rows[0].querySelector(".frow")!);
    const selected = el.querySelector(".line.sel");
    const swipe = selected?.closest(".swipe")?.getBoundingClientRect();
    const selectedBox = selected?.getBoundingClientRect();
    return {
      padTop: parseFloat(style.paddingTop),
      padBottom: parseFloat(style.paddingBottom),
      above: first.top - box.top,
      below: box.bottom - last.bottom,
      borderTop: parseFloat(style.borderTopWidth),
      borderBottom: parseFloat(style.borderBottomWidth),
      textPad: parseFloat(frow.paddingTop),
      selTop: selected && swipe && selectedBox ? selectedBox.top - swipe.top : null,
      selBottom: selected && swipe && selectedBox ? swipe.bottom - selectedBox.bottom : null,
    };
  });
  expect(metrics.padTop).toBe(0);
  expect(metrics.padBottom).toBe(0);
  expect(metrics.above).toBeLessThanOrEqual(metrics.borderTop + 0.5);
  expect(metrics.below).toBeLessThanOrEqual(metrics.borderBottom + 0.5);
  expect(metrics.textPad).toBeGreaterThanOrEqual(4);
  if (metrics.selTop != null) {
    expect(metrics.selTop).toBeLessThanOrEqual(0.5);
    expect(metrics.selBottom).toBeLessThanOrEqual(0.5);
  }
}

async function expectCentered(line: Locator) {
  const m = await line.evaluate((el) => {
    const row = el.getBoundingClientRect();
    const mid = (row.top + row.bottom) / 2;
    const center = (sel: string) => {
      const node = el.querySelector(sel);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return (box.top + box.bottom) / 2;
    };
    return {
      line: getComputedStyle(el).alignItems,
      frow: getComputedStyle(el.querySelector(".frow")!).alignItems,
      time: center(".time"),
      block: center(".two"),
      kcal: center(".kc"),
      tile: center(".ftile"),
      mid,
    };
  });
  expect(m.line).toBe("center");
  expect(m.frow).toBe("center");
  for (const y of [m.time, m.block, m.kcal, m.tile]) expect(Math.abs((y ?? 0) - m.mid)).toBeLessThanOrEqual(3);
}

async function edge(line: Locator) {
  return line.locator(".kc").evaluate((el) => el.getBoundingClientRect().right);
}

async function expectRow(selected: Locator, other: Locator, previousRight?: number) {
  await selected.locator(".ftile").evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  await other.locator(".ftile").evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  const box = await selected.evaluate((el) => {
    const line = el.getBoundingClientRect();
    const list = el.closest("[data-log-entries]")!.getBoundingClientRect();
    const kcal = el.querySelector(".kc")!.getBoundingClientRect();
    const time = el.querySelector(".time")!.getBoundingClientRect();
    const mark = el.querySelector(".mark")!.getBoundingClientRect();
    const tile = el.querySelector(".ftile")!.getBoundingClientRect();
    const tileStyle = getComputedStyle(el.querySelector(".ftile")!);
    const otherLine = el.parentElement!.parentElement!.parentElement!.querySelector(".line:not(.sel)");
    const otherKcal = otherLine?.querySelector(".kc")?.getBoundingClientRect();
    return {
      lineL: line.left, lineR: line.right, lineW: line.width,
      listL: list.left, listR: list.right,
      kcalR: kcal.right, timeL: time.left,
      markW: mark.width, markH: mark.height,
      tileW: tile.width, tileH: tile.height, tileR: tile.right,
      bg: tileStyle.backgroundColor, shadow: tileStyle.boxShadow,
      otherR: otherKcal?.right ?? null, otherW: otherLine?.getBoundingClientRect().width ?? null,
    };
  });
  expect(box.lineL).toBeGreaterThanOrEqual(box.listL - 0.5);
  expect(box.lineR).toBeLessThanOrEqual(box.listR + 0.5);
  expect(box.kcalR).toBeLessThanOrEqual(box.lineR + 0.5);
  expect(box.kcalR).toBeGreaterThan(box.lineR - 48);
  if (previousRight != null) expect(Math.abs(box.kcalR - previousRight)).toBeLessThanOrEqual(1);
  if (box.otherR != null) expect(Math.abs(box.kcalR - box.otherR)).toBeLessThanOrEqual(1);
  if (box.otherW != null) expect(Math.abs(box.lineW - box.otherW)).toBeLessThanOrEqual(1);
  expect(box.markW).toBeGreaterThanOrEqual(44);
  expect(box.markH).toBeGreaterThanOrEqual(44);
  expect(box.tileW).toBeCloseTo(32, 0);
  expect(box.tileH).toBeCloseTo(32, 0);
  expect(box.timeL - box.tileR).toBeGreaterThanOrEqual(6);
  expect(box.bg).toBe("rgb(255, 255, 255)");
  expect(box.shadow).toBe("none");

  const open = await other.locator(".ftile").evaluate((el) => {
    const style = getComputedStyle(el);
    return { bg: style.backgroundColor, width: parseFloat(style.width) };
  });
  expect(open.width).toBeCloseTo(32, 0);
  // Not selected, the tile keeps its grey and its icon.
  expect(open.bg).not.toBe("rgb(255, 255, 255)");
  await expect(selected.locator(".ftile")).toHaveAttribute("data-icon", "check");
  await expect(other.locator(".ftile")).not.toHaveAttribute("data-icon", "check");
}
