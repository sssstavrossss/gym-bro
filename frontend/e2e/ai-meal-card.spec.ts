import { expect, test, type Frame, type Page } from "./base";
import { below, cardOf, chat, FAILED, heard, heights, moved, spills, wide, type ToolResult } from "./chat";
import { button, flawless, tag, talking } from "./talking";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const OATS = { name: "Fictional oats", nutrientBasis: "per_100", basis: "g", kcalPer100: 370, proteinPer100: 13, fatPer100: 7, carbsPer100: 60 };
const SOUP = { name: "Tomato soup", amount: 300, unit: "g", guessed: true, kcal: 210, proteinG: 6, carbsG: 30, fatG: 7 };
const EGGS = { name: "Boiled eggs", amount: 2, unit: "piece", kcal: 160, proteinG: 14, carbsG: 1, fatG: 11 };

/** Somebody with their own oats in Gym Bro, and an AI that may prepare meals. */
async function setup(page: Page) {
  const { key, answers, send, today } = await talking(page, "ai-meal-card");
  const made = await send("post", "/api/foods", OATS) as { id: string };
  const found = (await answers("find_foods", { searches: ["fictional oats"] }))!.content[0] as { text: string };
  const { searches } = JSON.parse(found.text) as { searches: { matches: { id: string }[] }[] };
  const oats = { id: searches[0].matches[0].id, amount: 60, unit: "g" };
  const prepare = (foods: object[], meal: object = {}) => answers("prepare_meal", { name: "Breakfast", foods, ...meal }) as Promise<ToolResult>;
  const entries = async () => ((await send("get", `/api/log-entries?date=${today}`)) as { entries: { id: string; name: string; amount: number; kcal: number }[] }).entries;
  const inLog = async () => (await entries()).map(({ name, amount }) => `${name} ${amount}`).sort();
  return { key, card: await cardOf(page, key, "prepare_meal"), oats, food: made.id, prepare, answers, send, entries, inLog };
}
const idOf = (result: ToolResult) => (result.structuredContent as { meal: { id: string } }).meal.id;
const told = async (page: Page) => (await heard(page, "ui/update-model-context")).map(({ params }) => (params.content as { text: string }[])[0].text);
const says = (card: Frame, words: string | RegExp) => card.getByRole("status").filter({ hasText: words });

test("a meal is logged with a tap, each food on its own, and taken out with another", async ({ page }) => {
  const { card, oats, prepare, answers, inLog } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare([oats, EGGS, SOUP])], answers });
  await expect(shown.getByRole("region", { name: "Gym Bro meal, not logged: Breakfast" })).toBeVisible();
  await expect(shown.getByText(/^Today, \d\d:\d\d$/)).toBeVisible();
  await expect(shown.getByRole("listitem")).toHaveText([/^Fictional oats222 kcal/, /^Boiled eggs160 kcal · estimate/, /^Tomato soup210 kcal · estimate/]);
  await expect(shown.getByRole("row", { name: /^Calories 592 592 of \d,\d{3}$/ })).toBeVisible();
  await expect(says(shown, "Guessed amounts: tap − or +, or say it.")).toBeVisible();
  expect(await wide(shown)).toBe(0);
  await flawless(page);

  expect(await inLog()).toEqual([]);
  await button(shown, "Log 3 foods").click();
  await expect(tag(shown)).toHaveText("Logged");
  await expect(says(shown, "In your log. Undo takes it out again.")).toBeVisible();
  await expect(button(shown, "Undo")).toBeFocused();
  await expect(shown.getByRole("button", { name: /^(Less|More) / })).toHaveCount(0);
  expect(await inLog()).toEqual(["Boiled eggs 2", "Fictional oats 60", "Tomato soup 300"]);
  await flawless(page);
  await button(shown, "Open in Gym Bro").click();
  await expect.poll(() => heard(page, "ui/open-link")).toHaveLength(1);

  await button(shown, "Undo").click();
  await expect(tag(shown)).toHaveText("Not logged");
  expect(await inLog()).toEqual([]);
  await expect(button(shown, "Log 3 foods")).toBeFocused();
  await expect.poll(() => told(page)).toEqual([
    "The person tapped Log on the card. The meal is logged. In it: Fictional oats 60 g, Boiled eggs 2 piece, Tomato soup 300 g. In your log. Undo takes it out again.",
    "The person tapped Undo on the card. The meal isn't logged.",
  ]);
});

test("what's logged is what the person made of it on the card", async ({ page }) => {
  const { card, oats, prepare, answers, inLog } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare([oats, EGGS, SOUP])], answers, theme: "light" });
  const row = (name: string) => shown.getByRole("listitem").filter({ hasText: name });
  await button(shown, "More Boiled eggs").tap();
  await expect(row("Boiled eggs")).toContainText("3 pieces");
  await expect(row("Boiled eggs")).toContainText("240 kcal");
  for (const left of ["150 g", "None"]) {
    for (let taps = 0; taps < 3; taps++) await button(shown, "Less Tomato soup").tap();
    await expect(row("Tomato soup")).toContainText(left);
  }
  await expect(row("Tomato soup")).toContainText("Left out");
  await expect(button(shown, "Less Tomato soup")).toHaveAttribute("aria-disabled", "true");
  await expect(shown.getByRole("row", { name: /^Calories 462 462 of / })).toBeVisible();
  await expect.poll(async () => (await told(page)).at(-1)).toContain("In it: Fictional oats 60 g, Boiled eggs 3 piece. Left out: Tomato soup. It isn't logged yet.");
  await flawless(page);
  await button(shown, "Log 2 foods").click();
  await expect(tag(shown)).toHaveText("Logged");
  expect(await inLog()).toEqual(["Boiled eggs 3", "Fictional oats 60"]);
  await expect(row("Tomato soup")).toContainText("Left out");

  await button(shown, "Undo").click();
  await expect(row("Boiled eggs")).toContainText("3 pieces");
  for (const name of ["Boiled eggs", "Fictional oats"]) {
    while ((await button(shown, `Less ${name}`).getAttribute("aria-disabled")) !== "true") await button(shown, `Less ${name}`).tap();
  }
  await expect(button(shown, "Nothing to log")).toHaveAttribute("aria-disabled", "true");
});

test("a correction takes the place of the logged meal, and nothing counts twice", async ({ page }) => {
  const { card, oats, prepare, answers, inLog } = await setup(page);
  const first = await prepare([oats, EGGS]);
  const older = await chat(page, { card, results: [first], answers, together: true });
  await button(older, "Log 2 foods").click();
  await expect(tag(older)).toHaveText("Logged");

  const newer = await below(page, { card, results: [await prepare([oats, { ...EGGS, amount: 3, kcal: 240, proteinG: 21 }], { insteadOf: idOf(first) })] });
  await expect(says(newer, "Takes the place of what you logged.")).toBeVisible();
  await expect(newer.getByRole("row", { name: /^Calories 462 462 of / })).toBeVisible();
  await button(newer, "Log this instead").click();
  await expect(tag(newer)).toHaveText("Logged");
  await expect(tag(older)).toHaveText("Replaced");
  await expect(says(older, "You corrected this one further down.")).toBeVisible();
  await flawless(page);
  expect(await inLog()).toEqual(["Boiled eggs 3", "Fictional oats 60"]);

  await button(newer, "Undo").click();
  await expect(tag(older)).toHaveText("Logged");
  expect(await inLog()).toEqual(["Boiled eggs 2", "Fictional oats 60"]);
  await expect.poll(async () => (await told(page)).at(-1)).toBe("The person tapped Undo on the card. The meal isn't logged. What they logged before it is back in the log.");
});

test("two cards for the same meal say so, before and after both are logged", async ({ page }) => {
  const { card, oats, prepare, answers, inLog } = await setup(page);
  const first = await chat(page, { card, results: [await prepare([oats, EGGS])], answers, together: true });
  const second = await below(page, { card, results: [await prepare([oats, EGGS])] });
  await expect(says(second, "In your log")).toHaveCount(0);
  await button(first, "Log 2 foods").click();
  await expect(says(second, /^Your log already has Fictional oats and Boiled eggs at \d\d:\d\d\. Log this only if you had it twice\.$/)).toBeVisible();
  await flawless(page);

  await button(second, "Log 2 foods").click();
  await expect(tag(second)).toHaveText("Logged");
  const both = /^In your log\. Undo takes it out again\. Your log has Fictional oats and Boiled eggs at \d\d:\d\d too, so undo this if you had it once\.$/;
  await expect(says(second, both)).toBeVisible();
  await expect(says(first, both)).toBeVisible();
  await button(second, "Undo").click();
  await expect(says(first, /^In your log\. Undo takes it out again\.$/)).toBeVisible();
  expect(await inLog()).toEqual(["Boiled eggs 2", "Fictional oats 60"]);
});

test("a meal the person changed in Gym Bro is left to them", async ({ page }) => {
  const { card, food, oats, prepare, answers, send, entries, inLog } = await setup(page);
  const first = await prepare([oats, EGGS]);
  const meal = idOf(first);
  await answers("log_meal", { meal });
  const correction = await prepare([oats], { insteadOf: meal });
  await send("delete", `/api/log-entries/${(await entries()).find(({ name }) => name === "Boiled eggs")!.id}`);
  const logged = await chat(page, { card, results: [first], answers, together: true });
  await expect(says(logged, "You changed it in Gym Bro since, so undo it there.")).toBeVisible();
  await expect(tag(logged)).toHaveText("Logged");
  await expect(button(logged, "Undo")).toHaveCount(0);
  const blocked = await below(page, { card, results: [correction] });
  await expect(tag(blocked)).toHaveText("Out of date");
  await expect(blocked.getByRole("button", { name: /^(Log|Ask)/ })).toHaveCount(0);
  await expect(button(blocked, "Open in Gym Bro")).toBeVisible();
  expect(await inLog()).toEqual(["Fictional oats 60"]);

  const second = await chat(page, { card, results: [await prepare([oats, EGGS])], answers });
  await button(second, "More Boiled eggs").tap();
  await send("delete", `/api/foods/${food}`);
  await button(second, "Log 2 foods").click();
  await expect(tag(second)).toHaveText("Out of date");
  await expect(says(second, "A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again.")).toBeVisible();
  await button(second, "Ask again").click();
  await expect(says(second, "Asked. Go on in the chat.")).toBeVisible();
  const [{ params }] = await heard(page, "ui/message");
  expect((params.content as { text: string }[])[0].text).toMatch(/^Put that meal together again: Breakfast, today at \d\d:\d\d, with Fictional oats \(60 g\) and Boiled eggs \(3 pieces\)\.$/);
  expect(await inLog()).toEqual(["Fictional oats 60"]);
});

test("a chat that passes no taps on shows the meal and where to log it", async ({ page }) => {
  const { card, prepare } = await setup(page);
  const shown = await chat(page, { card, results: [await prepare([SOUP])], can: { openLinks: {} } });
  await expect(shown.getByRole("listitem")).toContainText("300 g");
  await expect(shown.getByText("Log it in Gym Bro, with the + button.")).toBeVisible();
  await expect(shown.getByRole("button")).toHaveText(["Open in Gym Bro"]);
  const none = await chat(page, { card, results: [FAILED] });
  await expect(none.getByRole("status")).toHaveText("No meal this timeGo on in the chat to get one.");
  await flawless(page);
});

test("no tap moves the card, whatever comes of it", async ({ page }) => {
  test.slow();
  const { card, oats, prepare, answers } = await setup(page);
  const result = await prepare([oats, { ...EGGS, name: "Hard boiled eggs from the farm down the road, with mustard", guessed: true }, { ...SOUP, amount: 1, unit: "package" }], { name: "Lunch with everybody from work" });
  const meal = idOf(result);
  const real = async (tool: string) => (await answers(tool, { meal }))!;
  const [isDraft, isLogged] = [await real("check_meal"), await real("log_meal")];
  const like = (state: string, words: string, canUndo = false): ToolResult => ({ content: [], structuredContent: { ...(isDraft.structuredContent as object), state, says: words, canUndo } });
  await page.clock.install();
  /** The card once `tap` was answered, or with no answer yet. */
  const after = async (tap: string | null, answer: ToolResult | null, check: ToolResult = isDraft) => {
    const shown = await chat(page, { card, results: [structuredClone(result)], answers: async (tool) => structuredClone(tool === "check_meal" ? check : answer) });
    await expect(tag(shown)).toHaveText({ draft: "Not logged", logged: "Logged", replaced: "Replaced", older: "Older", stale: "Out of date", blocked: "Out of date" }[(check.structuredContent as { state: string }).state]!);
    if (tap) await button(shown, tap).click();
    return shown;
  };
  const before = await heights(await after(null, null));
  const same = async (what: string, shown: Frame, words: string) => {
    await expect(shown.getByText(words).filter({ visible: true }).first()).toBeVisible();
    expect.soft(moved(await heights(shown), before), what).toEqual([]);
    expect.soft(await spills(shown), what).toEqual([]);
  };
  const changing = await after(null, null);
  await button(changing, "More Hard boiled eggs from the farm down the road, with mustard").click();
  await same("more", changing, "3 pieces");
  for (let taps = 0; taps < 2; taps++) await button(changing, "Less Tomato soup").click();
  await same("left out", changing, "Left out");
  await same("logging", await after("Log 3 foods", null), "Logging…");
  await same("logged", await after("Log 3 foods", isLogged), "In your log. Undo takes it out again.");
  await same("undoing", await after("Undo", null, isLogged), "Undoing…");
  await same("refused", await after("Log 3 foods", FAILED), "That didn't get through, and nothing was logged.");
  const silent = await after("Log 3 foods", null);
  await page.clock.fastForward("00:30");
  await same("no answer", silent, "Gym Bro didn't answer, so it may not be logged.");
  await same("not taken out", await after("Undo", FAILED, isLogged), "That didn't work, and it's still in your log.");
  const long = "Grilled mackerel w… and 2 more";
  await same("twice", await after(null, null, like("draft", `You took it out in Gym Bro. You can log it again here. Your log already has ${long} around that time. Leave them out if you had them once.`)), "Leave them out if you had them once.");
  await same("logged twice", await after(null, null, like("logged", `In your log. Undo puts back the one before it. Your log has ${long} around that time too, so take those out in Gym Bro if you had them once.`, true)), "take those out in Gym Bro if you had them once.");
  await same("replaced", await after(null, null, like("replaced", "You corrected this one further down.")), "You corrected this one further down.");
  await same("older", await after(null, null, like("older", "There's a newer one further down.")), "There's a newer one further down.");
  await same("blocked", await after(null, null, like("blocked", "You changed what you logged in Gym Bro since, so change the rest of it there.")), "You changed what you logged in Gym Bro since");
  const stale = await after(null, null, like("stale", "A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again."));
  await same("stale", stale, "A food in it was changed in Gym Bro since");
  await button(stale, "Ask again").click();
  await same("asked", stale, "Asked. Go on in the chat.");
});
