import { expect, it } from "vitest";
import kept from "../../backend/GymBro.Api/Ai/cards/week.html?raw";
// @ts-expect-error A plain Node script, with no types.
import { bundleCard } from "../scripts/cards.mjs";

// The server gives chats each card as one page made from src/cards (scripts/cards.mjs).
it("has the week card as src/cards draws it now", async () => {
  expect(kept === await bundleCard("week"), "The week card changed: run `npm run cards` in frontend/ and commit the file it writes").toBe(true);
}, 30_000);
