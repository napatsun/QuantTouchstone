import { expect, journey, test } from "./system";

/** All pages. The second value: it shows numbers that were made up, so it has to say so. */
const PAGES: [path: string, isSimulated: boolean][] = [
  ["/", true],
  ["/markets", true],
  ["/lab/backtest", true],
  ["/lab/audit", true],
  ["/lab/monte-carlo", true],
  ["/portfolio", true],
  ["/assistant", true],
  ["/status", true],
  ["/settings", true],
  ["/check", false], // only what the visitor brings
  ["/privacy", false], // only text
];

journey(
  "a visitor sees nothing of the owner, and every page says what it is",
  [
    ["desktop", "en", "light"],
    ["phone", "th", "dark"],
  ],
  async ({ page, t, open }) => {
    for (const [path, isSimulated] of PAGES) {
      await test.step(path, async () => {
        await open(path);
        await expect(page.getByText(t("shell.disclaimer"), { exact: true })).toBeVisible();
        await expect(page.getByText(t("shell.demo_strip"), { exact: true })).toHaveCount(isSimulated ? 1 : 0);
        await expect(page.getByText(t("shell.owner_badge"))).toHaveCount(0);
      });
    }
    await open("/status");
    await expect(page.getByText(t("status.demo.about"))).toBeVisible();
    await expect(page.getByRole("button", { name: t("status.update.button") })).toHaveCount(0);
    await expect(page.getByText(t("status.shares.waiting"))).toHaveCount(0);
    await expect(page.getByText(t("status.shares.problem_title"))).toHaveCount(0);
  },
);
