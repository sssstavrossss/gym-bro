import { addressFor, askLink, CLAUDE } from "./askingApp";
import { expect, test, type Page } from "./base";
import { standInForEntra, type Person } from "./entra";

// No service worker, so page.route can answer the app's own requests in WebKit too.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

function someone(name: string): Person {
  return { oid: `e2e-${name.toLowerCase()}-${Date.now()}-${test.info().project.name}`, name };
}

/** Someone who has set up already, so signing in opens the app. */
async function setUp(page: Page, person: Person) {
  const headers = { "X-Test-Oid": person.oid, "X-Test-Name": person.name, "Content-Type": "application/json" };
  const weighIn = await page.request.put(`/api/weigh-ins/${new Date().toISOString().slice(0, 10)}`, { headers, data: { kg: 83.6, timeZone: "UTC" } });
  expect(weighIn.ok(), await weighIn.text()).toBeTruthy();
  const profile = await page.request.put("/api/profile", {
    headers,
    data: {
      sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
      rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
      fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
}

test("two quick taps on Sign in still sign you in", async ({ page }) => {
  const entra = await standInForEntra(page);
  const ann = someone("Ann");
  await setUp(page, ann);
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in" });
  await expect(button).toBeVisible();
  entra.answer = ann;
  await button.evaluate((el: HTMLElement) => { el.click(); setTimeout(() => el.click(), 150); });
  await expect(page.getByRole("navigation").first()).toBeVisible();
  expect(entra.trips).toHaveLength(1);
});

test("Sign in says when its page can't be opened, and works at the next tap", async ({ page }) => {
  const entra = await standInForEntra(page);
  const ann = someone("Ann");
  await setUp(page, ann);
  entra.down = true;
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in" });
  const at = await button.boundingBox();
  await button.click();
  await expect(page.getByRole("alert")).toHaveText("Couldn't open the sign-in page. Check your connection and try again.");
  expect(await button.boundingBox()).toEqual(at);
  entra.down = false;
  entra.answer = ann;
  await button.click();
  await expect(page.getByRole("navigation").first()).toBeVisible();
});

test("Switch keeps you signed in unless you pick someone else, and says when it went wrong", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit drops Secure cookies over http, and MSAL can't read its accounts on the next page without its own");
  const entra = await standInForEntra(page);
  const [ann, ben] = [someone("Ann"), someone("Ben")];
  await setUp(page, ann);
  await setUp(page, ben);
  await page.goto("/");
  entra.answer = ann;
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("navigation").first()).toBeVisible();

  await page.goto(askLink(CLAUDE, await addressFor(page.request, ann.oid)).path);
  const account = page.locator("[data-account]");
  const button = page.getByRole("button", { name: "Switch account" });
  await expect(account).toHaveText("Ann");
  /** To the picker and back, until the page that was left is gone and a new one has opened. */
  const switchTo = async (answer: typeof entra.answer) => {
    entra.answer = answer;
    await account.evaluate((el) => el.setAttribute("data-left", ""));
    await button.click();
    await expect(page.locator("[data-left]")).toHaveCount(0);
    await expect(account).toBeVisible();
  };

  await switchTo("access_denied");
  await expect(account).toHaveText("Ann");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await switchTo("server_error");
  await expect(account).toHaveText("Ann");
  await expect(page.getByRole("alert")).toHaveText("Couldn't switch account. Try again.");

  await switchTo(ben);
  await expect(account).toHaveText("Ben");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(entra.trips).toEqual([null, "select_account", "select_account", "select_account"]);
});

test("Back from Entra opens the app again, not the page as it was left", async ({ page }) => {
  const ann = someone("Ann");
  await setUp(page, ann);
  await page.addInitScript((oid) => { sessionStorage.setItem("gymbro-e2e", "1"); sessionStorage.setItem("gymbro-e2e-oid", oid); }, ann.oid);
  await page.goto("/");
  const nav = page.getByRole("navigation").first();
  await expect(nav).toBeVisible();
  // Playwright's browsers don't keep the pages they leave, so this is the event one that does would send.
  await nav.evaluate((el) => {
    el.setAttribute("data-left", "");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect(page.locator("[data-left]")).toHaveCount(0);
  await expect(nav).toBeVisible();
});
