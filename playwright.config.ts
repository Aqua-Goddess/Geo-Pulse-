import { defineConfig } from "@playwright/test";
// Uses the locally installed Google Chrome (no browser download). Runs against the Vite dev server.
export default defineConfig({
  testDir: "tests", timeout: 60_000, retries: 0, reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: { baseURL: "http://localhost:5180", channel: "chrome", headless: true, viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure" },
  webServer: { command: "npm run dev", url: "http://localhost:5180", reuseExistingServer: true, timeout: 60_000 },
});
