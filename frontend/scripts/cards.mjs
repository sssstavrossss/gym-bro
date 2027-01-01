// The cards a chat shows (README → Connected AIs → Cards), each as one page with everything in it: a chat lets a card
// fetch nothing. `npm run cards` writes them after a change to src/cards or what it imports; tests/cardsBundle.test.ts
// fails when that was forgotten.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { build } from "vite";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

export const CARDS = ["week", "plan", "swap", "meal", "weighIn"];

export const cardFile = (card) => at(`../../backend/GymBro.Api/Ai/cards/${card}.html`);

export async function bundleCard(card) {
  // Vite picks other code when a test run has set this.
  process.env.NODE_ENV = "production";
  const [{ output }] = await build({
    root: at(".."), configFile: false, logLevel: "error",
    plugins: [vue({ isProduction: true })],
    define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "false" },
    build: { write: false, minify: "esbuild", target: "es2022", lib: { entry: at(`../src/cards/${card}.ts`), formats: ["iife"], name: "Card" } },
  });
  const script = output.find((file) => file.type === "chunk").code;
  const styles = output.find((file) => file.fileName.endsWith(".css")).source;
  return [
    "<!DOCTYPE html>",
    `<!-- Made from frontend/src/cards by \`npm run cards\`. Change the card there, not here. -->`,
    '<html lang="en">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Gym Bro</title>',
    `<style>${styles.trim()}</style></head>`,
    '<body><div id="card"></div>',
    `<script>${script.trim().replaceAll("</script", "<\\/script")}</script></body>`,
    "</html>",
    "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const card of CARDS) await writeFile(cardFile(card), await bundleCard(card));
}
