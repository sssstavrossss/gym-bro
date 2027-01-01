import { expect, it } from "vitest";
import meal from "../../backend/GymBro.Api/Ai/cards/meal.html?raw";
import plan from "../../backend/GymBro.Api/Ai/cards/plan.html?raw";
import swap from "../../backend/GymBro.Api/Ai/cards/swap.html?raw";
import week from "../../backend/GymBro.Api/Ai/cards/week.html?raw";
import weighIn from "../../backend/GymBro.Api/Ai/cards/weighIn.html?raw";
// @ts-expect-error A plain Node script, with no types.
import { bundleCard, CARDS } from "../scripts/cards.mjs";

const kept: Record<string, string> = { week, plan, swap, meal, weighIn };

// The server gives chats each card as one page made from src/cards (scripts/cards.mjs).
it.each<string>(CARDS)("has the %s card as src/cards draws it now", async (card) => {
  expect(kept[card] === await bundleCard(card), `The ${card} card changed: run \`npm run cards\` in frontend/ and commit the file it writes`).toBe(true);
}, 30_000);
