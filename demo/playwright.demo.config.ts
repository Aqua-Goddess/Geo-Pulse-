import { defineConfig } from "@playwright/test";
import base from "../playwright.config";
// Same browser and dev server as the tests; only the demo recording lives here (not part of the test suite).
export default defineConfig({ ...base, testDir: ".", reporter: "line", use: { ...base.use, headless: true } });
