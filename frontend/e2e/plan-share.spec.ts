import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

// Sharing a plan (docs/training.md → Sharing a plan): Share by × on the plan's sheet sends one link per plan; whoever
// opens it signed in sees the plan on the library's page, fitted to their kit and time, and Use this plan makes it
// theirs. Stop the link (with Undo) and it no longer opens. A library page's link just opens that page.
function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

const VIEWPORT = { width: 390, height: 844 };
test.use({ viewport: VIEWPORT });

/** Text the app copies lands here instead of the clipboard, the same in every browser. */
function catchCopies(page: Page) {
  return page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" },
    });
  });
}
const lastCopy = (page: Page) => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied.at(-1) ?? "");

/** A signed-in person with a profile; `training` is their Your training. */
async function person(page: Page, name: string, training?: object): Promise<string> {
  const oid = `e2e-plan-share-${name}-${Date.now()}-${test.info().project.name}`;
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 80, timeZone: when.zone } })).ok()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers: headers(oid),
    data: {
      sex: "female", birthYear: 1992, heightCm: 170, activity: "moderate", goal: "maintain",
      rateKgPerWeek: 0, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: when.zone,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  if (training) {
    const settings = await page.request.put("/api/profile/settings", { headers: headers(oid), data: { training } });
    expect(settings.ok(), await settings.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  await catchCopies(page);
  return oid;
}

/** A second person, in a browser of their own. */
async function friendPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: VIEWPORT });
  const page = await context.newPage();
  await page.goto("/");
  return page;
}

/** Until a sheet has slid in, WebKit can drop a tap on it. */
async function settled(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)));
}

/** Share, by × on the plan's sheet: its menu. */
async function shareMenu(page: Page): Promise<Locator> {
  await page.locator("[data-plan-share]").click();
  const menu = page.getByRole("menu", { name: /^Share / });
  await expect(menu).toBeVisible();
  return menu;
}

test("Share a plan: a link opens it fitted to a friend, Use this plan makes it theirs, and Stop the link stops it", async ({ page, browser }) => {
  await page.goto("/");
  const me = await person(page, "me");
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  // Upper / Lower on Mon Tue Thu Fri, for a full gym and 60 minutes.
  const made = await page.request.put("/api/plan", {
    headers: headers(me),
    data: { goal: "muscle", weekdays: [0, 1, 3, 4], minutes: 60, experience: "some", equipment: ["gym"], goEasy: [], timeZone: zone },
  });
  expect(made.ok(), await made.text()).toBeTruthy();

  await page.goto("/train");
  await page.locator("[data-plan-card] [data-plan-open]").click();
  const sheet = page.getByRole("dialog", { name: "Upper / Lower" });
  await settled(sheet);

  // The menu says what goes and what stays; no link yet, so nothing to stop.
  let menu = await shareMenu(page);
  await expect(menu.locator("[data-share-head]")).toContainText("Your weights, history and notes stay yours.");
  await expect(menu.locator("[data-share-made]")).toHaveCount(0);
  await expect(menu.getByRole("menuitem")).toHaveText(["Send a link", "Copy as text"]);

  // Copy as text: plain lines, no link made for it.
  await menu.getByRole("menuitem", { name: "Copy as text" }).click();
  await expect(page.getByText(/^Copied · Upper \/ Lower as text, 4 workouts$/)).toBeVisible();
  const text = await lastCopy(page);
  expect(text.split("\n").slice(0, 2)).toEqual(["Upper / Lower · a Gym plan", "4 days a week · ~60 min · build muscle"]);
  expect(text).not.toContain("Open it in Gym Bro");
  expect((await (await page.request.get("/api/plan", { headers: headers(me) })).json()).plans[0].share).toBeNull();

  // Send a link: on a computer it's copied.
  menu = await shareMenu(page);
  await menu.getByRole("menuitem", { name: "Send a link" }).click();
  await expect(page.getByText("Link copied · anyone signed in to Gym Bro can open it")).toBeVisible();
  const link = await lastCopy(page);
  expect(link).toMatch(/\/p\/[A-Za-z0-9]{12}$/);
  const path = new URL(link).pathname;
  menu = await shareMenu(page);
  await expect(menu.getByRole("menuitem")).toHaveText(["Send the link", "Copy as text", "Stop the link"]);
  await expect(menu.locator("[data-share-made]")).toHaveText(/^Link made \d{1,2} [A-Z][a-z]{2}$/);
  await menu.getByRole("menuitem", { name: "Copy as text" }).click();
  expect((await lastCopy(page)).split("\n").at(-1)).toBe(`Open it in Gym Bro: ${link}`);

  // Your own link opens your plan.
  await page.goto(path);
  await expect(page).toHaveURL(/\/train$/);
  await settled(page.getByRole("dialog", { name: "Upper / Lower" }));
  await expect(page.locator("[data-plan-view]")).toBeVisible();
  await expect(page.getByText("That's your own plan's link: here it is")).toBeVisible();

  // A friend with a home gym, 45 minutes and easy knees opens it: the library's page, fitted to them.
  const friend = await friendPage(browser);
  const them = await person(friend, "friend", { minutes: 45, experience: "some", equipment: ["home"], goEasy: ["knees"], warmUp: false, coolDown: false, priorities: [] });
  await friend.goto(path);
  const shared = friend.getByRole("dialog", { name: "Upper / Lower" });
  await settled(shared);
  const page2 = shared.locator("[data-shared]");
  await expect(page2).toBeVisible();
  await expect(shared).toContainText("Gym · shared plan");
  await expect(page2.locator("[data-shared-note]")).toHaveText("A plan shared with you: its workouts, days and rules, fitted to your kit and time. Their weights and history stay with them.");
  await expect(page2.locator("[data-library-days-note]")).toHaveText("Made for 4 days, the days it was shared with.");
  await expect(page2.locator('[data-library-days] [aria-pressed="true"]')).toHaveCount(4);
  await expect(page2.locator("[data-library-fit]")).toContainText("easy on knees");
  await expect(page2.locator("[data-library-fit]")).toContainText("It doesn't change when theirs does.");
  await expect(page2.locator("[data-plan-using]")).toContainText("Home gym · 45 min");
  await expect(shared.locator("[data-library-share]")).toHaveCount(0);

  // Use this plan: theirs now, from a shared plan, with Undo as the library's.
  await shared.locator("[data-library-use]").click();
  await expect(shared).toBeHidden();
  await expect(friend.getByText(/^Upper \/ Lower starts /)).toBeVisible();
  await expect(friend.locator("[data-plan-card]")).toContainText("shared with you");
  const theirs = (await (await friend.request.get("/api/plan", { headers: headers(them) })).json()).plans;
  expect(theirs.map((item: { source: string; name: string }) => [item.source, item.name])).toEqual([["shared", "Upper / Lower"]]);

  // Opened again: it says when they started it, and opens their plan, whose History starts from a shared plan.
  await friend.goto(path);
  const again = friend.getByRole("dialog", { name: "Upper / Lower" });
  await settled(again);
  await expect(again.locator("[data-shared-started]")).toHaveText(/^You started it on \d{1,2} [A-Z][a-z]{2}\. It's your plan now, and it doesn't change when theirs does\.$/);
  await again.locator("[data-shared-open]").click();
  await expect(friend.locator("[data-plan-view]")).toBeVisible();
  await friend.getByRole("radio", { name: "History" }).click();
  await expect(friend.locator("[data-plan-view]")).toContainText("Started from a shared plan");

  // The sharer sees one started from it; Stop the link, Undo, then stop it for good.
  await page.goto("/train");
  await page.locator("[data-plan-card] [data-plan-open]").click();
  await settled(page.getByRole("dialog", { name: "Upper / Lower" }));
  menu = await shareMenu(page);
  await expect(menu.locator("[data-share-made]")).toContainText("· 1 started from it");
  await menu.getByRole("menuitem", { name: "Stop the link" }).click();
  await expect(page.getByText("Link stopped · it no longer opens")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  menu = await shareMenu(page);
  await expect(menu.getByRole("menuitem")).toHaveText(["Send the link", "Copy as text", "Stop the link"]);
  await menu.getByRole("menuitem", { name: "Stop the link" }).click();
  await expect(page.getByText("Link stopped · it no longer opens")).toBeVisible();

  // Stopped: the page says so and offers the library.
  await friend.goto(path);
  const stopped = friend.getByRole("dialog", { name: "Shared plan" });
  await settled(stopped);
  await expect(stopped.locator("[data-shared-state]")).toContainText("This link was stopped");
  await stopped.locator("[data-shared-explore]").click();
  await expect(friend.getByRole("dialog", { name: "Plans" }).locator("[data-library-plan]").first()).toBeVisible();
  await friend.context().close();
});

test("A library page's link opens that page, and the sign-in page waits for it", async ({ page, browser }) => {
  await page.goto("/");
  await person(page, "lib");
  await page.goto("/train");
  await page.locator("[data-explore-plans]").click();
  const plans = page.getByRole("dialog", { name: "Plans" });
  await settled(plans);
  await plans.getByRole("radio", { name: "Cardio" }).click();
  await plans.locator('[data-library-plan="start-running"]').click();
  const running = page.getByRole("dialog", { name: "Start running" });
  await expect(running.locator("[data-library-detail]")).toBeVisible();

  // Share on a library page: the link opens the page, nothing is kept, so there's nothing to stop.
  await running.locator("[data-library-share]").click();
  const menu = page.getByRole("menu", { name: "Share Start running" });
  await expect(menu.locator("[data-share-head]")).toContainText("Opens this page for them, fitted to them.");
  await expect(menu.getByRole("menuitem")).toHaveText(["Send a link", "Copy as text"]);
  await menu.getByRole("menuitem", { name: "Copy as text" }).click();
  await expect(page.getByText("Copied · Start running as text, 9 weeks")).toBeVisible();
  const text = await lastCopy(page);
  expect(text).toContain("Week 1 · ");
  expect(text.split("\n").at(-1)).toMatch(/^Open it in Gym Bro: http.*\/library\/start-running$/);

  // Opened from its link, it's the same page.
  await page.goto("/library/start-running");
  await expect(page).toHaveURL(/\/train$/);
  await settled(page.getByRole("dialog", { name: "Start running" }));
  await expect(page.locator('[data-library-detail="start-running"]')).toBeVisible();

  // Signed out, a shared plan's link waits for the sign-in.
  const stranger = await browser.newContext({ baseURL: test.info().project.use.baseURL, viewport: VIEWPORT });
  const out = await stranger.newPage();
  await out.goto("/p/k7Gm2xQ9aBc4");
  await expect(out.locator("[data-signin-link]")).toHaveText("Sign in to see the plan shared with you.");
  await expect(out.getByText("New here? You'll set up first, then it opens.")).toBeVisible();
  expect(await out.evaluate(() => sessionStorage.getItem("gymbro.link"))).toBe("/p/k7Gm2xQ9aBc4");
  await stranger.close();
});
