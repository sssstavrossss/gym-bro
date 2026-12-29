import { fileURLToPath, URL } from "node:url";
import vue from "@vitejs/plugin-vue";
import { loadEnv, searchForWorkspaceRoot } from "vite";
import { defineConfig } from "vitest/config";
import { serviceWorker } from "./sw/plugin";

// The dev server is the browser origin (http://localhost:5173). /api and
// /config.json are proxied to the API so the SPA and the API share an origin
// and no CORS setup is required. BIND_PORT comes from the repo .env.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), "");
  const port = env.BIND_PORT || "8100";

  return {
    plugins: [vue(), serviceWorker()],
    // Shown in Settings. The Docker build passes GIT_SHA; a local build shows only the date.
    define: {
      __BUILD_SHA__: JSON.stringify(process.env.GIT_SHA ?? env.GIT_SHA ?? ""),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    test: {
      include: ["tests/**/*.ts"],
      environment: "node",
    },
    server: {
      // shared/ holds what the app and the API both read (training-numbers.json), outside frontend/.
      fs: { allow: [searchForWorkspaceRoot(process.cwd()), "../shared"] },
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": `http://127.0.0.1:${port}`,
        "/config.json": `http://127.0.0.1:${port}`,
        "/exercise-photos": `http://127.0.0.1:${port}`,
        "/mcp": `http://127.0.0.1:${port}`,
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
  };
});
