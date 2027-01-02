/** Fails when a browser of this version of Playwright is not there. It never downloads one. */

import { existsSync } from "node:fs";

import { chromium, webkit } from "@playwright/test";

const shell = (file) => file.replace(/chromium-(\d+).*/, "chromium_headless_shell-$1");
const missing = [shell(chromium.executablePath()), webkit.executablePath()].filter((file) => !existsSync(file));
for (const file of missing) {
  console.error(`[e2e] not found: ${file}`);
}
process.exitCode = missing.length === 0 ? 0 : 1;
