import { expect, test } from "./base";

// No service worker, so page.route can hold the app's own requests in WebKit too.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

function headers(oid: string) {
  return { "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" };
}

/** One MCP call the way an AI makes it: the key in a header, one question, one answer. */
function ask(key: string, name: string) {
  return {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } },
  };
}

test("Settings connects an AI, shows what it did, and ends its key", async ({ page }) => {
  // An account that isn't on the sign-in list yet: a key is the only way to connect.
  await page.route("**/api/ai/sign-in", (route) => route.fulfill({ json: { address: null } }));
  const oid = `e2e-ai-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  const when = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return { zone, today };
  });
  expect((await page.request.put(`/api/weigh-ins/${when.today}`, { headers: headers(oid), data: { kg: 83.6, timeZone: when.zone } })).ok()).toBeTruthy();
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
    // The clipboard isn't the same in every browser, so the page keeps what it was asked to copy.
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } });
  }, oid);

  await page.goto("/profile");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" }).click();
  const sheet = page.getByRole("dialog", { name: "Connected AIs" });

  // Cancel leaves nothing behind.
  await sheet.getByRole("button", { name: "Make a key" }).click();
  await expect(sheet.locator("[data-ai-command]")).toContainText("claude mcp remove --scope user gym-bro; claude mcp add");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet.getByRole("button", { name: "Make a key" })).toBeVisible();

  await sheet.getByRole("button", { name: "Make a key" }).click();
  await expect(sheet.getByRole("switch", { name: "See food and weight" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("switch", { name: "See notes and life events" })).toHaveAttribute("aria-checked", "false");
  await sheet.getByRole("button", { name: "Copy and finish" }).click();
  const command = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(command).toContain(`${new URL(page.url()).origin}/mcp`);
  const key = /Bearer (gb_[\w-]+)/.exec(command)![1];

  const row = sheet.locator("[data-ai-row]");
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight, training · changes nothing");
  await expect(sheet).not.toContainText(key);

  // The AI looks, and the person can see that it did.
  const plans = await page.request.post("/mcp", ask(key, "get_plan"));
  expect(plans.ok(), await plans.text()).toBeTruthy();
  await row.getByRole("button", { name: "Claude Code" }).click();
  await expect(row.locator("[data-ai-calls]")).toContainText("Looked at your plans");
  await expect(row.locator("[data-ai-ends]")).toContainText("This key ends on");

  // Switching training off stops the next question.
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/ai/connections/"));
  await row.getByRole("switch", { name: "See training" }).click();
  expect((await saved).status()).toBe(204);
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight · changes nothing");
  expect(await (await page.request.post("/mcp", ask(key, "get_plan"))).text()).toContain("has not let this connection see their training");

  // Left twice while a switch is still being saved, the list waits for the save.
  let letSave = () => {};
  const held = new Promise<void>((resolve) => { letSave = resolve; });
  await page.route("**/api/ai/connections/*", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  await row.getByRole("switch", { name: "See notes and life events" }).click();
  const back = page.getByRole("button", { name: "Back to settings" });
  const open = page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Connected AIs" });
  await back.click();
  await open.click();
  await back.click();
  await open.click();
  await expect(sheet.getByText("Loading…")).toBeVisible();
  letSave();
  await expect(row.locator("[data-ai-line]")).toHaveText("Sees food, weight, notes · changes nothing");
  await row.getByRole("button", { name: "Claude Code" }).click();

  // Disconnect asks first, then the key opens nothing.
  await row.getByRole("button", { name: "Disconnect" }).click();
  const sure = row.getByRole("alertdialog", { name: "Disconnect Claude Code?" });
  await sure.getByRole("button", { name: "Keep" }).click();
  await row.getByRole("button", { name: "Disconnect" }).click();
  await sure.getByRole("button", { name: "Disconnect" }).click();
  await expect(sheet.getByRole("button", { name: "Make a key" })).toBeVisible();
  expect((await page.request.post("/mcp", ask(key, "get_plan"))).status()).toBe(401);
});
