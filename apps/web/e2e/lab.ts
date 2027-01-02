/** The steps of a backtest that more than one file of tests needs. */

import { expect, type Locator, type Page } from "@playwright/test";

import type { Given } from "./system";

type Step = Pick<Given, "page" | "t" | "press">;

export async function newGroup({ page, t, press }: Step): Promise<void> {
  await page.getByLabel(t("backtest.family.name"), { exact: true }).fill("E2E 1");
  await page.getByLabel(t("backtest.family.hypothesis_field"), { exact: true }).fill("Made up for a test");
  await press(page.getByRole("button", { name: t("backtest.family.create"), exact: true }));
  await expect(page.getByRole("heading", { name: t("backtest.family.first_title") })).toHaveCount(0);
}

/** The button once its preview has come: before that it is closed. */
export async function pressRun({ page, t, press }: Step, name: "button" | "only"): Promise<void> {
  const button = page.getByRole("button", { name: t(`backtest.run.${name}`), exact: true });
  await expect(button).toHaveAttribute("aria-disabled", "false");
  await press(button);
}

/** The backtest and then its audit. The page goes to the result by itself. */
export async function audit(step: Step): Promise<Locator> {
  await pressRun(step, "button");
  await expect(step.page).toHaveURL(/\/lab\/audit\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const verdict = verdictOf(step.page);
  await expect(verdict).toBeVisible();
  return verdict;
}

export const verdictOf = (page: Page): Locator => page.locator("[data-verdict]");
