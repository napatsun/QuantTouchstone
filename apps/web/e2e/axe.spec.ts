/**
 * WCAG 2.1 A and AA on every page and in every state that matters, in both themes and both languages,
 * on a computer and on a phone. No rule is off and no element is left out.
 */

import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { audit, newGroup } from "./lab";
import { expect, fits, journey, type Theme } from "./system";
import { check, chooseFile, csv, openSample, tradesFile } from "./trade-check";

const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const ROWS: Parameters<typeof journey>[1] = [
  ["desktop", "th", "light"],
  ["desktop", "en", "light"],
  ["phone", "th", "light"],
  ["phone", "en", "light"],
];

/** Until the page has all that it asked for, and nothing moves: a color on its way has no contrast yet. */
async function isStill(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let moving = document.getAnimations(); moving.length > 0; moving = document.getAnimations()) {
      await Promise.all(moving.map((one) => one.finished.catch(() => null)));
    }
  });
}

/** The page follows the theme of the system, so it need not be loaded again. */
async function expectAccessible(page: Page, state: string): Promise<void> {
  for (const theme of ["dark", "light"] satisfies Theme[]) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await isStill(page);
    await fits(page);
    const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
    const bad = violations
      .filter(({ impact }) => impact === "serious" || impact === "critical")
      .flatMap(({ id, nodes }) => nodes.map(({ target, failureSummary }) => `${id}: ${target.join(" ")} ${failureSummary}`));
    expect.soft(bad, `${state}, ${theme}`).toEqual([]);
  }
}

journey("the first page, the texts, the menus and a page that does not exist are accessible", ROWS,
  async ({ page, t, language, watch, open, press }) => {
    await open("/");
    await expectAccessible(page, "first page");
    await press(page.getByRole("button", { name: t("luck.compare", { strategies: 1000 }) }));
    await expect(page.getByRole("heading", { name: "Just luck." })).toBeVisible();
    await expectAccessible(page, "first page with the answer");

    await open("/settings");
    await expectAccessible(page, "settings");
    for (const name of [
      t("shell.theme.chosen", { name: t("shell.theme.system") }),
      t("shell.language", { name: language === "th" ? "ไทย" : "English" }),
      t("login.short"),
    ]) {
      await press(page.getByRole("button", { name, exact: true }));
      const panel = page.getByRole("menu").or(page.getByRole("dialog")); // that of the login has no choices
      await expect(panel).toBeVisible();
      await expectAccessible(page, `menu ${name}`);
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
    }
    for (const path of ["/privacy", "/portfolio", "/assistant"]) {
      await open(path);
      await expectAccessible(page, path);
    }
    watch.expectFailure({ method: "GET", path: `/${language}/nothing-here`, status: 404, times: 1 });
    await open("/nothing-here");
    await expect(page.getByRole("heading", { name: t("not_found.title") })).toBeVisible();
    await expectAccessible(page, "404");
  },
);

journey("the market is accessible as a map and as a table", ROWS, async ({ page, t, isMobile, open, press }) => {
  await open("/markets");
  const cell = page.getByRole("region", { name: t("markets.map.label") }).getByRole("option").nth(3);
  await expect(cell).toBeVisible();
  await expectAccessible(page, "map");
  await press(cell);
  await expect(page.locator("[data-reading]")).toBeVisible();
  await expectAccessible(page, "map with a chosen cell");
  const view = page.getByLabel(t("markets.view"), { exact: true });
  await view.selectOption(t("markets.views.table"));
  await expect(page.getByRole("table", { name: t("markets.table.caption") })).toBeVisible();
  await expectAccessible(page, "table of the market");
  if (isMobile) {
    await view.selectOption(t("markets.views.groups"));
    await expect(page.getByRole("heading", { name: t("markets.side.groups") })).toBeVisible();
    await expectAccessible(page, "groups of the market");
  }
});

journey("the status and the simulation are accessible", ROWS, async ({ page, t, open }) => {
  await open("/status");
  await expect(page.getByText(t("status.demo.about"))).toBeVisible();
  await expectAccessible(page, "status");

  await open("/lab/monte-carlo");
  await expect(page.getByText(t("simulation.assumptions.title"), { exact: true }).filter({ visible: true })).toBeVisible();
  await expectAccessible(page, "simulation");
});

journey("the backtest and the result of its audit are accessible", ROWS, async ({ page, t, open, press }) => {
  await open("/lab/audit");
  await expect(page.getByText(t("report.empty.title"), { exact: true })).toBeVisible();
  await expectAccessible(page, "no audit yet");
  await open("/lab/backtest");
  await expect(page.getByRole("heading", { name: t("backtest.family.first_title") })).toBeVisible();
  await expectAccessible(page, "first group");
  const step = { page, t, press };
  await newGroup(step);
  await expect(page.getByRole("button", { name: t("backtest.run.button"), exact: true })).toHaveAttribute("aria-disabled", "false");
  await expectAccessible(page, "backtest");
  await audit(step);
  await expectAccessible(page, "audit");
  await press(page.getByRole("button", { name: t("report.see_method") }));
  await expectAccessible(page, "audit with its method");
});

journey("the steps of Trade Check are accessible, also with a file that is wrong", ROWS,
  async ({ page, t, watch, open, press }) => {
    const step = { page, t, press };
    await open("/check");
    await expectAccessible(page, "file");
    await openSample(step);
    await expectAccessible(page, "columns");
    await check(step, 5);
    await expectAccessible(page, "result");
    await press(page.getByRole("button", { name: t("check.result.method.see") }));
    await expectAccessible(page, "result with its method");

    await open("/check");
    await chooseFile(step, csv("wrong.csv", ["fruit,color", "apple,red"]));
    await press(page.getByRole("radio", { name: t("check.formats.trades") }));
    await expectAccessible(page, "wrong columns");

    await open("/check");
    const file = tradesFile(6);
    await chooseFile(step, csv("wrong.csv", [...file.buffer.toString().trim().split("\n"), "DM01,long,never,never,-1,x,y,1.00"]));
    await page.getByLabel(t("check.values.capital")).fill("10,000");
    await page.getByLabel(t("check.values.tried")).fill("1");
    watch.expectFailure({ method: "POST", path: "/api/v1/tradecheck", status: 400, times: 1 });
    await press(page.getByRole("button", { name: t("check.send.button") }));
    await expect(page.getByRole("heading", { name: t("check.invalid.title") })).toBeVisible();
    await expectAccessible(page, "wrong rows");
  },
);
