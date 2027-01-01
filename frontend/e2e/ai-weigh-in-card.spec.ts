import { execFileSync } from "node:child_process";
import { addDays } from "../src/lib/dates";
import { expect, test, type Frame, type Locator, type Page } from "./base";
import { below, cardOf, chat, FAILED, heard, heights, moved, spills, wide, type ToolResult } from "./chat";
import { button, flawless, tag, talking } from "./talking";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Days back, and what the scale said. Six weeks, with a week away, and nothing yet today. */
const WEIGHED = [[41, 83.9], [38, 83.6], [35, 83.8], [31, 83.3], [28, 83.1], [24, 83.2], [21, 82.7], [11, 82.5], [9, 82.1], [7, 82.4], [5, 81.9], [2, 82.3]] as const;

/** Somebody who weighs in every few days, and an AI that may prepare weigh-ins. */
async function setup(page: Page) {
  const person = await talking(page, "ai-weigh-in-card");
  const { oid, key, answers, send, today, zone } = person;
  const weigh = (back: number, kg: number) => send("put", `/api/weigh-ins/${addDays(today, -back)}`, { kg, timeZone: zone });
  // The app takes no weigh-in from more than a week ago, so these go straight in. So does that the AI shows cards, as
  // one that signed in does: only those get the graph.
  execFileSync("psql", [
    "-h", "127.0.0.1", "-U", "gymbro", "-d", "gymbro", "-v", "ON_ERROR_STOP=1",
    "-c", `UPDATE profiles SET created_at = created_at - interval '60 days' WHERE user_id = '${oid}'`,
    "-c", `INSERT INTO weigh_ins (id, user_id, local_date, kg, updated_at) VALUES ${WEIGHED.map(([back, kg]) => `(gen_random_uuid(), '${oid}', '${addDays(today, -back)}', ${kg}, now())`).join(", ")}`,
    "-c", `UPDATE ai_connections SET client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata' WHERE user_id = '${oid}'`,
  ], { env: { ...process.env, PGPASSWORD: "gymbro" } });
  await send("delete", `/api/weigh-ins/${today}`);
  const prepare = (weight: number, more: object = {}) => answers("prepare_weigh_in", { weight, unit: "kg", ...more }) as Promise<ToolResult>;
  const on = async (back: number) => {
    const { weighIns } = await send("get", "/api/weigh-ins") as { weighIns: { localDate: string; kg: number }[] };
    return weighIns.find(({ localDate }) => localDate === addDays(today, -back))?.kg;
  };
  return { ...person, card: await cardOf(page, key, "prepare_weigh_in"), weigh, prepare, on };
}
const idOf = (result: ToolResult) => (result.structuredContent as { weighIn: { id: string } }).weighIn.id;
const told = async (page: Page) => (await heard(page, "ui/update-model-context")).map(({ params }) => (params.content as { text: string }[])[0].text);
const says = (card: Frame, words: string | RegExp) => card.getByRole("status").filter({ hasText: words });

/** What a weight graph draws: how high everything is, and how far along, as a part of its width. */
const drawing = (graph: Locator) => graph.evaluate((root) => {
  const svg = root.querySelector("[data-trend-solid]")!.closest("svg")!;
  const width = svg.getBoundingClientRect().width;
  const line = (name: string) => {
    const numbers = (svg.querySelector(`[data-${name}]`)?.getAttribute("d") ?? "").match(/[\d.]+/g)?.map(Number) ?? [];
    return { along: numbers.filter((_, at) => at % 2 === 0).map((x) => x / width), high: numbers.filter((_, at) => at % 2 === 1) };
  };
  const dots = [...svg.querySelectorAll("circle:not([data-preview])")];
  return {
    lines: ["trend-solid", "trend-dashed", "band", "band-outer"].map(line),
    dots: { along: dots.map((dot) => Number(dot.getAttribute("cx")) / width), high: dots.map((dot) => Number(dot.getAttribute("cy"))) },
    label: svg.querySelector("[data-trend-label]")!.textContent,
    scale: [...root.querySelectorAll(".ylab")].map((mark) => mark.textContent),
    colour: getComputedStyle(svg.querySelector("[data-trend-solid]")!).stroke,
  };
});

test("a weigh-in is logged with a tap, and taken out with another", async ({ page }) => {
  const { card, prepare, answers, on } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare(81.6)], answers });
  await expect(shown.getByRole("region", { name: "Gym Bro, not logged: Weigh-in" })).toBeVisible();
  await expect(shown.getByText(/^Today, \w+ \d+ \w+$/)).toBeVisible();
  await expect(shown.getByText(/^0\.7 kg less than \w{3} \d+ \w{3}$/)).toBeVisible();
  await expect(shown.locator("dl")).toContainText(/^Trend ± 0\.\d kg\s*82\.\d → 8[12]\.\d kg$/);
  const ring = shown.locator("[data-preview]");
  await expect(ring).toHaveCount(1);
  expect(await ring.evaluate((dot) => dot.closest("svg")!.getBoundingClientRect().right - dot.getBoundingClientRect().right), "today's ring isn't cut off").toBeGreaterThanOrEqual(1);
  await expect(says(shown, "Wrong number or day? Say it.")).toBeVisible();
  expect(await wide(shown)).toBe(0);
  await flawless(page);

  expect(await on(0)).toBeUndefined();
  await button(shown, "Log 81.6 kg").click();
  await expect(tag(shown)).toHaveText("Logged");
  await expect(says(shown, "In your log. Undo takes it out again.")).toBeVisible();
  await expect(button(shown, "Undo")).toBeFocused();
  await expect(shown.locator("[data-preview]")).toHaveCount(0);
  expect(await on(0)).toBe(81.6);
  await flawless(page);
  await button(shown, "Open in Gym Bro").click();
  await expect.poll(() => heard(page, "ui/open-link")).toHaveLength(1);

  await button(shown, "Undo").click();
  await expect(tag(shown)).toHaveText("Not logged");
  expect(await on(0)).toBeUndefined();
  await expect(button(shown, "Log 81.6 kg")).toBeFocused();
  await expect.poll(() => told(page)).toEqual([
    expect.stringMatching(/^The person tapped Log on the card\. The weigh-in is logged\. It's 81\.6 kg for \w{3} \d+ \w{3}\. In your log\. Undo takes it out again\.$/),
    expect.stringMatching(/^The person tapped Undo on the card\. The weigh-in isn't logged\. It's 81\.6 kg for \w{3} \d+ \w{3}\. Taken out of your log again\.$/),
  ]);
});

test("the card's graph is the one Gym Bro shows", async ({ page }) => {
  const { oid, card, prepare, answers } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare(81.6)], answers });
  const picture = shown.locator(".picture");
  const before = await drawing(picture);
  await button(shown, "Log 81.6 kg").click();
  await expect(tag(shown)).toHaveText("Logged");
  const onCard = await drawing(picture);
  const trend = await shown.locator("dl b").first().textContent();
  // Logging it moves nothing. It only draws the last stretch whole.
  expect([before.dots, before.label, before.scale, before.lines.slice(2)]).toEqual([onCard.dots, onCard.label, onCard.scale, onCard.lines.slice(2)]);
  expect(before.lines[1].high.length).toBeGreaterThan(onCard.lines[1].high.length);

  await page.addInitScript((id) => {
    sessionStorage.setItem("gymbro-e2e", "1");
    sessionStorage.setItem("gymbro-e2e-oid", id);
  }, oid);
  await page.goto("/today");
  await page.getByRole("button", { name: /Open weight|Log weight|Weigh in/ }).first().click();
  const graph = page.getByRole("dialog", { name: "Log weight" }).getByRole("region", { name: "Last 30 days" });
  await expect(graph.locator("[data-trend-solid]")).toHaveCount(1);
  await expect(graph.locator("[data-trend-line]")).toContainText(`Trend ${trend}`);
  const inApp = await drawing(graph);

  expect([onCard.label, onCard.scale, onCard.colour]).toEqual([inApp.label, inApp.scale, inApp.colour]);
  expect(onCard.scale.length).toBeGreaterThan(1);
  expect(onCard.dots.high.length).toBe(inApp.dots.high.length);
  for (const [at, one] of [...onCard.lines, onCard.dots].entries()) {
    const same = [...inApp.lines, inApp.dots][at];
    expect(one.high).toEqual(same.high);
    // The two are as wide as their screens let them be, and each rounds to a tenth of a pixel.
    expect(one.along.filter((part, i) => Math.abs(part - same.along[i]) > 0.001)).toEqual([]);
  }
});

test("a second weigh-in takes the first one's place, and undo brings it back", async ({ page }) => {
  const { card, prepare, answers, on } = await setup(page);
  const first = await prepare(81.9);
  const older = await chat(page, { card, results: [first], answers, together: true });
  await button(older, "Log 81.9 kg").click();
  await expect(tag(older)).toHaveText("Logged");

  const newer = await below(page, { card, results: [await prepare(81.6, { insteadOf: idOf(first) })] });
  await expect(says(newer, "Takes the place of 81.9 kg, already there today.")).toBeVisible();
  await button(newer, "Log 81.6 kg instead").click();
  await expect(tag(newer)).toHaveText("Logged");
  await expect(tag(older)).toHaveText("Replaced");
  await expect(says(older, "A later one took its place.")).toBeVisible();
  await flawless(page);
  expect(await on(0)).toBe(81.6);

  await button(newer, "Undo").click();
  await expect(tag(older)).toHaveText("Logged");
  expect(await on(0)).toBe(81.9);
  await expect.poll(async () => (await told(page)).at(-1)).toMatch(/^The person tapped Undo on the card\. The weigh-in isn't logged\. .+ 81\.9 kg is back\.$/);
});

test("a number that looks wrong is asked about first", async ({ page }) => {
  const { card, prepare, answers, on } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare(71.6)], answers, theme: "light" });
  await expect(says(shown, /^1\d\.\d kg under your trend\. Is that right\?$/)).toBeVisible();
  await flawless(page);
  await button(shown, "Yes, log 71.6 kg").click();
  await expect(tag(shown)).toHaveText("Logged");
  expect(await on(0)).toBe(71.6);
});

test("an earlier day, in pounds, and one the person changed in Gym Bro since", async ({ page }) => {
  const { card, prepare, answers, send, weigh, today, on } = await setup(page);
  const result = await prepare(180, { unit: "lb", date: addDays(today, -1) });
  const shown = await chat(page, { card, results: [result], answers });
  await expect(shown.getByText(/^Yesterday, \w+ \d+ \w+$/)).toBeVisible();
  await expect(says(shown, "You said 180 lb.")).toBeVisible();
  await button(shown, "Log 81.7 kg").click();
  await expect(tag(shown)).toHaveText("Logged");
  await weigh(1, 81.2);
  const again = await chat(page, { card, results: [result], answers });
  await expect(says(again, "That day's weigh-in was changed since, so change it in Gym Bro.")).toBeVisible();
  await expect(again.getByRole("button")).toHaveText(["Open in Gym Bro"]);
  expect(await on(1)).toBe(81.2);

  await send("put", "/api/profile/settings", { weightUnit: "lb" });
  const pounds = await chat(page, { card, results: [await prepare(180, { unit: "lb" })], answers });
  await expect(button(pounds, "Log 180.0 lb")).toBeVisible();
  await expect(pounds.locator("[data-trend-label]")).toHaveText(/^1[78]\d\.\d$/);
});

test("with food and weight off, the card has the number and asks if it's right", async ({ page }) => {
  const { card, prepare, answers, send, on } = await setup(page);
  const [{ id }] = await send("get", "/api/ai/connections") as { id: string }[];
  await send("put", `/api/ai/connections/${id}`, { rights: ["training", "meals"] });
  const shown = await chat(page, { card, results: [await prepare(81.6)], answers });
  await expect(shown.locator(".number")).toHaveText("81.6 kg");
  await expect(shown.locator(".picture, dl")).toHaveCount(0);
  await expect(says(shown, "Is that number right?")).toBeVisible();
  await button(shown, "Yes, log 81.6 kg").click();
  await expect(tag(shown)).toHaveText("Logged");
  expect(await on(0)).toBe(81.6);
  await flawless(page);
});

test("a chat that passes no taps on shows the weigh-in and where to log it", async ({ page }) => {
  const { card, prepare } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare(81.6)], can: { openLinks: {} } });
  await expect(shown.getByText("Log it in Gym Bro, with the + button.")).toBeVisible();
  await expect(shown.getByRole("button")).toHaveText(["Open in Gym Bro"]);
  const none = await chat(page, { card, results: [FAILED] });
  await expect(none.getByRole("status")).toHaveText("No weigh-in this timeGo on in the chat to get one.");
  await flawless(page);
});

test("no tap moves the card, whatever comes of it", async ({ page }) => {
  test.slow();
  const { card, prepare, answers, weigh } = await setup(page);
  await weigh(0, 81.9);
  const result = await prepare(71.6);
  const weighIn = idOf(result);
  const real = async (tool: string, more: object = {}) => (await answers(tool, { weighIn, ...more }))!;
  const [isDraft, isLogged] = [await real("check_weigh_in"), await real("log_weigh_in", { sure: true })];
  const like = (state: string, words: string): ToolResult => ({ content: [], structuredContent: { ...(isDraft.structuredContent as object), state, says: words, asks: undefined, canUndo: false } });
  await page.clock.install();
  /** The card once `tap` was answered, or with no answer yet. */
  const after = async (tap: string | null, answer: ToolResult | null, check: ToolResult = isDraft) => {
    const shown = await chat(page, { card, results: [structuredClone(result)], answers: async (tool) => structuredClone(tool === "check_weigh_in" ? check : answer) });
    await expect(tag(shown)).toHaveText({ draft: "Not logged", logged: "Logged", changed: "Logged", replaced: "Replaced", older: "Older", late: "Out of date" }[(check.structuredContent as { state: string }).state]!);
    if (tap) await button(shown, tap).click();
    return shown;
  };
  const first = await after(null, null);
  await expect(says(first, "Takes the place of 81.9 kg, already there today.")).toBeVisible();
  const before = await heights(first);
  const same = async (what: string, shown: Frame, words: string) => {
    await expect(shown.getByText(words).filter({ visible: true }).first()).toBeVisible();
    expect.soft(moved(await heights(shown), before), what).toEqual([]);
    expect.soft(await spills(shown), what).toEqual([]);
  };
  const LOG = "Yes, log 71.6 kg";
  await same("logging", await after(LOG, null), "Logging…");
  await same("logged", await after(LOG, isLogged), "In your log. Undo brings 81.9 kg back.");
  await same("undoing", await after("Undo", null, isLogged), "Undoing…");
  await same("refused", await after(LOG, FAILED), "That didn't get through, and nothing was logged.");
  const silent = await after(LOG, null);
  await page.clock.fastForward("00:30");
  await same("no answer", silent, "Gym Bro didn't answer, so it may not be logged.");
  await same("not taken out", await after("Undo", FAILED, isLogged), "That didn't work, and it's still in your log.");
  await same("replaced", await after(null, null, like("replaced", "A later one took its place.")), "A later one took its place.");
  await same("older", await after(null, null, like("older", "There's a newer one further down.")), "There's a newer one further down.");
  await same("changed", await after(null, null, like("changed", "That day's weigh-in was changed since, so change it in Gym Bro.")), "That day's weigh-in was changed since");
  await same("late", await after(null, null, like("late", "That day is too long ago to log now.")), "That day is too long ago to log now.");
});
