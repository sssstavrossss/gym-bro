import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { addDays, weekStart } from "../src/lib/dates";
import { expect, test, type Frame, type Page } from "./base";
import { chat, heard, type ToolResult } from "./chat";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const headers = (oid: string) => ({ "X-Test-Oid": oid, "X-Test-Name": "Test User", "Content-Type": "application/json" });

/** One question to the server the way a chat asks it. */
async function ask<T>(page: Page, key: string, method: string, params: object): Promise<T> {
  const answer = await page.request.post("/mcp", {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });
  const body = await answer.text();
  expect(answer.ok(), body).toBeTruthy();
  return JSON.parse(body.slice(body.indexOf("{"))).result as T;
}

/** Somebody who weighed in for eight days (no older one is taken), ate on every day but last Saturday, and trained twice last week. */
async function setup(page: Page) {
  const oid = `e2e-ai-cards-${Date.now()}-${test.info().project.name}`;
  await page.goto("/");
  const { zone, today } = await page.evaluate(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { zone, today: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) };
  });
  const send = async (method: "post" | "put", url: string, data: object) => {
    const answer = await page.request[method](url, { headers: headers(oid), data });
    expect(answer.ok(), `${url}: ${answer.status()} ${await answer.text()}`).toBeTruthy();
    return answer.json().catch(() => null);
  };
  for (let back = 7; back >= 0; back--) await send("put", `/api/weigh-ins/${addDays(today, -back)}`, { kg: 81 + back * 0.05, timeZone: zone });
  await send("put", "/api/profile", {
    sex: "male", birthYear: 1990, heightCm: 180, activity: "moderate", goal: "lose", rateKgPerWeek: 0.5, goalWeightKg: 78,
    proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: zone,
  });
  // Food can't go before setup, nor count against a target before the first one, so both move back.
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
    "-c", `UPDATE profiles SET created_at = created_at - interval '30 days' WHERE user_id = '${oid}'`,
    "-c", `UPDATE target_history SET effective_date = effective_date - 30 WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  const monday = addDays(weekStart(today), -7);
  for (let date = addDays(monday, -7); date < today; date = addDays(date, 1)) {
    if (date === addDays(monday, 5)) continue;
    await send("post", "/api/log-entries", { idempotencyKey: `${oid}-${date}`, localDate: date, timeZone: zone, time: "12:00", name: "Fictional dinner", kcal: date < monday ? 2150 : 2250, protein: 150, fat: 60, carbs: 200 });
  }
  for (const date of [monday, addDays(monday, 3)]) {
    await send("put", `/api/workouts/${crypto.randomUUID()}`, {
      date, timeZone: zone, kind: "strength", status: "done",
      sets: [{ exerciseId: "barbell-squat", block: 0, type: "working", kg: 90, reps: 5, rir: 1, doneAt: new Date().toISOString() }],
    });
  }
  const { key } = await send("post", "/api/ai/connections", {});
  const { tools } = await ask<{ tools: { name: string; _meta?: { ui?: { resourceUri: string } } }[] }>(page, key, "tools/list", {});
  const uri = tools.find((tool) => tool.name === "show_week")!._meta!.ui!.resourceUri;
  const { contents: [{ text: card }] } = await ask<{ contents: { text: string }[] }>(page, key, "resources/read", { uri });
  const show = (weekOf: string) => ask<ToolResult>(page, key, "tools/call", { name: "show_week", arguments: { weekOf } });
  return { card, monday, today, show };
}

const row = (card: Frame, label: string) => card.getByRole("row", { name: label });
const height = (card: Frame) => card.evaluate(() => document.documentElement.getBoundingClientRect().height);
const wide = (card: Frame) => card.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** A card that never got its answer, for its size. */
const waiting = async (page: Page, card: string) => {
  const frame = await chat(page, { card, results: [] });
  await expect(frame.locator("[aria-busy=true]")).toBeVisible();
  return height(frame);
};

test("a chat shows last week day by day, and opens it in Gym Bro", async ({ page }) => {
  const { card, monday, show } = await setup(page);
  const loading = await waiting(page, card);
  const result = await show(monday);
  const shown = await chat(page, { card, results: [result] });

  await expect(shown.getByText("6 of 7 days have food logged")).toBeVisible();
  await expect(row(shown, "Food a day")).toContainText(/target \d,\d{3} kcal.*2,150.*2,250/);
  await expect(row(shown, "Food a day").getByRole("img")).toHaveAccessibleName(/^Mon 2,250, .*, Sat nothing logged, Sun 2,250$/);
  await expect(row(shown, "Protein a day")).toContainText("150 g");
  await expect(row(shown, "Workouts")).toContainText(/no plan.*2$/);
  await expect(row(shown, "Workouts").getByRole("img")).toHaveAccessibleName("Mon done, Thu done");

  // The card arrives in the room its loading left it, and fills its frame.
  expect(await height(shown)).toBe(loading);
  await expect.poll(async () => (await page.locator("iframe").boundingBox())!.height).toBe(Math.ceil(loading));
  expect(await wide(shown)).toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const button = shown.getByRole("button", { name: "Open in Gym Bro" });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect.poll(() => heard(page, "ui/open-link")).toHaveLength(1);
  expect((await heard(page, "ui/open-link"))[0].params.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/progress$/);
});

test("a narrow card and a big text size keep the numbers", async ({ page }) => {
  const { card, monday, show } = await setup(page);
  const result = await show(monday);
  for (const { width, text, before, graph } of [
    { width: 300, text: 16, before: false, graph: true },
    { width: 390, text: 30, before: false, graph: false },
    { width: 640, text: 16, before: true, graph: true },
  ]) {
    await page.setViewportSize({ width, height: 844 });
    const at = card.replace("</style>", `html { font-size: ${text}px !important; }</style>`);
    const loading = await waiting(page, at);
    const shown = await chat(page, { card: at, results: [structuredClone(result)] });
    const food = row(shown, "Food a day");
    await expect(food.getByText("2,250", { exact: true })).toBeVisible();
    await expect(food.getByText("2,150")).toBeVisible({ visible: before });
    await expect(food.getByRole("img")).toBeVisible({ visible: graph });
    expect(await wide(shown), `${width} wide, ${text}px text`).toBe(0);
    expect(await height(shown), `${width} wide, ${text}px text`).toBe(loading);
  }
});

test("a week that didn't come can be asked for again, where the chat lets a card ask", async ({ page }) => {
  const { card, today, show } = await setup(page);
  const failed: ToolResult = { isError: true, content: [{ type: "text", text: "Something went wrong." }] };
  const shown = await chat(page, { card, results: [failed, await show(today)], theme: "light" });
  await expect(shown.getByText("Gym Bro couldn't show this week. Nothing is lost.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await shown.getByRole("button", { name: "Try again" }).click();
  await expect(shown.getByRole("heading", { name: "This week so far" })).toBeVisible();
  await expect(row(shown, "Weight trend").getByRole("cell").last()).toHaveText(/^\d\d\.\d kg$/);
  expect((await heard(page, "tools/call"))[0].params).toEqual({ name: "show_week", arguments: { weekOf: "2026-01-01" } });

  const alone = await chat(page, { card, results: [failed], can: {} });
  await expect(alone.getByText("Gym Bro couldn't show this week. Ask for it again.")).toBeVisible();
  await expect(alone.getByRole("button")).toHaveCount(0);
});
