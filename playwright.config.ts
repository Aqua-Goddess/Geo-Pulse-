import { defineConfig } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
// Make .env.local (git-ignored) visible to tests, e.g. to decide whether the connected backend tests can run.
if (existsSync(".env.local")) for (const l of readFileSync(".env.local", "utf8").split("\n")) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
// Uses the locally installed Google Chrome (no browser download). Runs against the Vite dev server.
export default defineConfig({
  testDir: "tests", timeout: 60_000, retries: 0, reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: { baseURL: "http://localhost:5180", channel: "chrome", headless: true, viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure" },
  webServer: { command: "npm run dev", url: "http://localhost:5180", reuseExistingServer: true, timeout: 60_000 },
});
