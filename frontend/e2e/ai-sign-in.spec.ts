import { createHash, randomBytes } from "node:crypto";
import { expect, settled, test, type APIRequestContext, type Page } from "./base";

// No service worker, so page.route can answer the app's own requests in WebKit too.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

const CLAUDE = { client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata", redirect_uri: "https://claude.ai/api/mcp/auth_callback" };
const FITCHAT = { client_id: "https://fitchat.example/client.json", redirect_uri: "https://fitchat.example/back" };

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

function newOid(tag: string) {
  return `e2e-${tag}-${Date.now()}-${test.info().project.name}`;
}

/** Signs in as someone, who has set up unless told otherwise. */
async function enter(page: Page, oid: string, setUp = true) {
  if (setUp) {
    const date = new Date().toISOString().slice(0, 10);
    const weighIn = await page.request.put(`/api/weigh-ins/${date}`, { headers: headers(oid), data: { kg: 83.6, timeZone: "UTC" } });
    expect(weighIn.ok(), await weighIn.text()).toBeTruthy();
    const profile = await page.request.put("/api/profile", {
      headers: headers(oid),
      data: {
        sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose",
        rateKgPerWeek: 0.5, goalWeightKg: 80, proteinSetting: "normal", proteinGramsPerKg: 2,
        fatSetting: "normal", fatPercent: 25, timeZone: "UTC",
      },
    });
    expect(profile.ok(), await profile.text()).toBeTruthy();
  }
  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
    // The clipboard isn't the same in every browser, so the page keeps what it was asked to copy.
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
  }, oid);
}

async function addressFor(request: APIRequestContext, oid: string): Promise<string> {
  return (await (await request.get("/api/ai/sign-in", { headers: headers(oid) })).json()).address;
}

/** The link an app sends the browser to, and what it keeps to swap the code with. */
function askLink(app: typeof CLAUDE, resource: string) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    response_type: "code", ...app, state: "the-app-s-own", resource,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  });
  return { verifier, path: `/connect?${query}` };
}

/** The other app's site, as an empty page. */
async function standIn(page: Page, site: string) {
  await page.route(`https://${site}/**`, (route) => route.fulfill({ contentType: "text/html", body: "<title>Back</title>" }));
}

async function openConnectedAis(page: Page) {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" }).click();
  const sheet = page.getByRole("dialog", { name: "Connected AIs" });
  await settled(sheet);
  return sheet;
}

test("Claude asks, gets what the person allows, and shows up in Settings", async ({ page }) => {
  const oid = newOid("sign-in");
  await enter(page, oid);
  await standIn(page, "claude.ai");
  const address = await addressFor(page.request, oid);
  const door = new URL(address).origin;

  // The way Claude finds the page: the address says who hands out its tokens, which says where the page is.
  const resource = await (await page.request.get(`${door}/.well-known/oauth-protected-resource/mcp`)).json();
  expect(resource.resource).toBe(address);
  const server = await (await page.request.get(`${resource.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
  expect(new URL(server.authorization_endpoint).pathname).toBe("/connect");

  const link = askLink(CLAUDE, address);
  await page.goto(link.path);
  await expect(page.getByRole("heading")).toHaveText("Let Claude use your Gym Bro?");
  await expect(page.locator("[data-account]")).not.toBeEmpty();
  await expect(page.locator("[data-doubt]")).toHaveCount(0);
  await expect(page.getByText("Allow this only if you just started it in Claude.")).toBeVisible();
  await expect(page.locator("[data-next]")).toHaveText("You go back to claude.ai.");
  await expect(page.getByRole("switch", { name: "See food and weight" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("switch", { name: "See notes and life events" })).toHaveAttribute("aria-checked", "false");
  // The question stands alone: no way to wander off with it half answered.
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.getByRole("switch", { name: "See food and weight" }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL("https://claude.ai/api/mcp/auth_callback?*");

  const back = new URL(page.url()).searchParams;
  expect(back.get("state")).toBe("the-app-s-own");
  expect(back.get("iss")).toBe(server.issuer);
  const swapped = await page.request.post(server.token_endpoint, {
    form: { grant_type: "authorization_code", code: back.get("code")!, code_verifier: link.verifier, resource: address, ...CLAUDE },
  });
  expect(swapped.ok(), await swapped.text()).toBeTruthy();
  const tokens = await swapped.json();
  const ask = (name: string) => page.request.post(address, {
    headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } },
  });
  expect((await ask("get_plan")).ok()).toBeTruthy();
  expect(await (await ask("get_weight")).text()).toContain("has not let this connection see");

  const sheet = await openConnectedAis(page);
  const row = sheet.locator("[data-ai-row]");
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees training · changes nothing");
  await row.getByRole("button", { name: "Claude" }).click();
  await expect(row.locator("[data-ai-ends]")).toContainText(/^Connected \d+ \w+\. Ends after 90 days without use\.$/);
  await expect(row.locator("[data-ai-calls]")).toContainText("Looked at your plans");

  await row.getByRole("button", { name: "Disconnect" }).click();
  const sure = row.getByRole("alertdialog", { name: "Disconnect Claude?" });
  await expect(sure).toContainText("you allow it again");
  await sure.getByRole("button", { name: "Disconnect" }).click();
  await expect(row).toHaveCount(0);
  expect((await ask("get_plan")).status()).toBe(401);
  const again = await page.request.post(server.token_endpoint, {
    form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CLAUDE.client_id },
  });
  expect((await again.json()).error).toBe("invalid_grant");
});

test("an app we don't know is named by its site, and starts with everything off", async ({ page }) => {
  const oid = newOid("unknown");
  await enter(page, oid);
  await standIn(page, "fitchat.example");
  await page.goto(askLink(FITCHAT, await addressFor(page.request, oid)).path);

  await expect(page.getByRole("heading")).toHaveText("Let fitchat.example use your Gym Bro?");
  await expect(page.locator("[data-doubt]")).toContainText("We don't know this app");
  await expect(page.locator("[data-doubt]")).toContainText("It calls itself “FitChat” and goes back to fitchat.example.");
  for (const right of await page.getByRole("switch").all()) await expect(right).toHaveAttribute("aria-checked", "false");
  const allow = page.getByRole("button", { name: "Allow" });
  await expect(allow).toBeDisabled();
  await expect(page.locator("[data-next]")).toHaveText("Switch on what it may see first.");
  await page.getByRole("switch", { name: "See training" }).click();
  await expect(page.locator("[data-next]")).toHaveText("You go back to fitchat.example.");
  await expect(allow).toBeEnabled();

  await page.getByRole("button", { name: "Not now" }).click();
  await page.waitForURL("https://fitchat.example/back?*");
  expect(new URL(page.url()).searchParams.get("error")).toBe("access_denied");
  expect(await (await page.request.get("/api/ai/connections", { headers: headers(oid) })).json()).toEqual([]);
});

test("says why it can't be allowed, and the way on from there", async ({ page }) => {
  const oid = newOid("refused");
  await enter(page, oid);
  await standIn(page, "claude.ai");
  const path = askLink(CLAUDE, await addressFor(page.request, oid)).path;
  let changed: Record<string, unknown> = { open: false };
  await page.route("**/api/ai/sign-in", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), ...changed } });
  });

  await page.goto(path);
  await expect(page.getByRole("heading")).toHaveText("Not open to this account yet");
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch account" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Claude" }).click();
  await page.waitForURL("https://claude.ai/api/mcp/auth_callback?error=access_denied*");

  changed = { room: false };
  await page.goto(path);
  await expect(page.getByRole("heading")).toHaveText("No room for another AI");
  await page.getByRole("button", { name: "See connected AIs" }).click();
  await expect(page.getByRole("dialog", { name: "Connected AIs" })).toBeVisible();
  await expect(page).toHaveURL(/\/profile$/);

  // Left open for too long, then allowed.
  changed = {};
  await page.route("**/api/ai/sign-in/allow", (route) => route.fulfill({ status: 410, json: { error: "Too late." } }));
  await page.goto(path);
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByRole("heading")).toHaveText("Start again in Claude");
  await page.getByRole("button", { name: "Back to Claude" }).click();
  await page.waitForURL("https://claude.ai/api/mcp/auth_callback?error=access_denied*");
});

test("tells a broken link from one it couldn't check", async ({ page }) => {
  const oid = newOid("broken");
  await enter(page, oid);
  const path = askLink(CLAUDE, await addressFor(page.request, oid)).path;

  await page.route("**/api/ai/sign-in", (route) => route.fulfill({ status: 424, json: { error: "Can't check." } }), { times: 1 });
  await page.goto(path);
  await expect(page.getByRole("heading")).toHaveText("Couldn't check who is asking");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading")).toHaveText("Let Claude use your Gym Bro?");

  // Our own trouble isn't the link's.
  await page.route("**/api/ai/sign-in", (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
  await page.goto(path);
  await expect(page.getByRole("heading")).toHaveText("Couldn't check who is asking");
  await page.getByRole("button", { name: "Open Gym Bro" }).click();
  await expect(page).toHaveURL(/\/today$/);

  await page.goto(path.replace("claude.ai%2Fapi", "elsewhere.example%2Fapi"));
  await expect(page.getByRole("heading")).toHaveText("This link doesn't work");
  await page.getByRole("button", { name: "Open Gym Bro" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("navigation").first()).toBeVisible();
});

test("signed out, the question waits for the sign-in", async ({ page }) => {
  await page.goto(askLink(CLAUDE, "http://127.0.0.1/mcp").path);
  await expect(page.locator("[data-signin-link]")).toHaveText("Sign in to connect Claude.");
  await expect(page.getByText("New here? You'll set up first, then it asks.")).toBeVisible();
});

test("Settings offers the ways to connect, and shows a connection made in another tab", async ({ page }) => {
  const oid = newOid("ways");
  await enter(page, oid);
  const address = await addressFor(page.request, oid);
  const sheet = await openConnectedAis(page);
  const claude = new URL((await sheet.getByRole("link", { name: "Connect Claude" }).getAttribute("href"))!);
  expect(claude.origin).toBe("https://claude.ai");
  expect(claude.searchParams.get("connectorUrl")).toBe(address);

  await sheet.getByRole("button", { name: "Another AI" }).click();
  await expect(sheet.locator("[data-ai-address]")).toHaveText(address);
  await sheet.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Copied · paste it in the other AI")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(address);

  // Allowed in another tab: back here, it's in the list.
  const link = askLink(CLAUDE, address);
  const query = Object.fromEntries(new URL(link.path, "http://app").searchParams);
  const asking = await (await page.request.post("/api/ai/sign-in", {
    headers: headers(oid),
    data: {
      responseType: query.response_type, clientId: query.client_id, redirectUri: query.redirect_uri, state: query.state,
      codeChallenge: query.code_challenge, codeChallengeMethod: query.code_challenge_method, resource: query.resource,
    },
  })).json();
  const allowed = await page.request.post("/api/ai/sign-in/allow", { headers: headers(oid), data: { ticket: asking.ticket, rights: ["food"] } });
  expect(allowed.ok(), await allowed.text()).toBeTruthy();
  const code = new URL((await allowed.json()).back).searchParams.get("code")!;
  const swapped = await page.request.post(`${new URL(address).origin}/oauth/token`, {
    form: { grant_type: "authorization_code", code, code_verifier: link.verifier, resource: address, ...CLAUDE },
  });
  expect(swapped.ok(), await swapped.text()).toBeTruthy();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(sheet.locator("[data-ai-row]")).toHaveCount(1);
  await expect(sheet.locator("[data-ai-line]")).toHaveText("Sees food, weight · changes nothing");
  await expect(sheet.getByRole("link", { name: "Connect Claude" })).toHaveCount(0);

  await sheet.getByRole("button", { name: "Connect another" }).click();
  await sheet.getByRole("button", { name: "Claude Code" }).click();
  await expect(sheet.locator("[data-ai-command]")).toContainText("claude mcp add");
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("someone new sets up first, then gets the question", async ({ page }) => {
    const oid = newOid("new");
    await enter(page, oid, false);
    await page.goto(askLink(CLAUDE, await addressFor(page.request, oid)).path);
    await expect(page.getByRole("heading", { name: "Set up" })).toBeVisible();
    await page.getByRole("button", { name: "Male", exact: true }).or(page.getByRole("radio", { name: "Male", exact: true })).click();
    await page.getByRole("textbox", { name: "Birth year" }).fill("1990");
    await page.getByRole("textbox", { name: "Height in centimetres" }).fill("180");
    await page.getByRole("button", { name: /^Activity/ }).click();
    await page.locator(".act").first().click();
    await page.getByRole("button", { name: "Maintain" }).or(page.getByRole("radio", { name: "Maintain" })).click();
    await page.getByRole("textbox", { name: "Goal weight in kilograms" }).fill("80");
    await page.getByRole("textbox", { name: "Starting weight in kilograms" }).fill("80");
    await page.getByRole("button", { name: "Save and see targets" }).click();
    await expect(page.getByRole("heading", { name: "Let Claude use your Gym Bro?" })).toBeVisible();
    await expect(page).toHaveURL(/\/connect\?/);
  });
});
