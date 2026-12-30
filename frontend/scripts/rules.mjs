// The training rules the server runs, as one file (docs/training.md → The app's rules on the server): src/rules and
// what it imports from src/lib. `npm run rules` writes it after a change to them; tests/rulesBundle.test.ts fails when
// that was forgotten.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

export const RULES_FILE = at("../../backend/GymBro.Api/Training/app-rules.js");

export async function bundleRules() {
  const [{ output }] = await build({
    root: at(".."), configFile: false, logLevel: "error",
    // Drops Vue, which some of these files import for the app and no rule uses.
    define: { "process.env.NODE_ENV": '"production"' },
    build: { write: false, minify: false, target: "es2022", lib: { entry: at("../src/rules/nextWorkout.ts"), formats: ["iife"], name: "Rules" } },
  });
  return `// Made from frontend/src/rules by \`npm run rules\`. Change the rules there, not here.\n${output[0].code}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(RULES_FILE, await bundleRules());
}
