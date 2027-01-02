import { defineConfig, devices } from "@playwright/test";

const isCi = process.env.CI !== undefined;

/** Started by scripts/e2e.py (`make e2e`), which makes the system and says where it is. */
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results/e2e",
  // The API has one worker with a short queue, and all demos together may read 300 times a minute
  // (spec 05, section 8). So few tests run at the same time, and no test waits longer.
  workers: 2,
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0, // e2e/summary.ts names every test that needed it
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["./e2e/summary.ts"]],
  preserveOutput: "failures-only",
  use: {
    baseURL: process.env.E2E_WEB,
    timezoneId: "Asia/Bangkok",
    trace: "retain-on-failure",
    // e2e/system.ts takes it. That of Playwright comes before the check of the console, and it puts a
    // style into the page that the CSP refuses in WebKit.
    screenshot: "off",
  },
  projects: [
    {
      name: "desktop",
      grep: /@desktop/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone",
      grep: /@phone/,
      // As tall as Safari leaves it with both of its bars.
      use: { ...devices["iPhone 15"], viewport: { width: 393, height: 634 } },
    },
  ],
});
