import { expect, it } from "vitest";
import kept from "../../backend/GymBro.Api/Training/app-rules.js?raw";
// @ts-expect-error A plain Node script, with no types.
import { bundleRules } from "../scripts/rules.mjs";

// The server runs the app's training rules from one file made from them (scripts/rules.mjs).
it("has the training rules as the app has them now", async () => {
  expect(kept === await bundleRules(), "The training rules changed: run `npm run rules` in frontend/ and commit the file it writes").toBe(true);
}, 30_000);
