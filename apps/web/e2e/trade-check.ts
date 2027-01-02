/** The steps of Trade Check that more than one file of tests needs. */

import { expect, type Locator, type Page } from "@playwright/test";

import type { Given } from "./system";

export type Step = Pick<Given, "page" | "t" | "press">;

/** The big line of the result. */
export const verdictOf = (page: Page): Locator => page.locator("[data-verdict]");

/** Trades that were made up. The profit changes from one to the next, and every row is good. */
export function tradesFile(trades: number): ReturnType<typeof csv> {
  const rows = Array.from({ length: trades }, (_, at) => {
    const day = String(at + 1).padStart(2, "0");
    return `DM01,long,2026-01-${day} 10:00,2026-01-${day} 15:00,10,100.00,${(100 + (at % 3) - 0.5).toFixed(2)},1.00`;
  });
  return csv("made-up.csv", ["symbol,side,entry_time,exit_time,quantity,entry_price,exit_price,fees", ...rows]);
}

export const csv = (name: string, rows: string[]) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(`${rows.join("\n")}\n`),
});

export const chooseFile = ({ page, t }: Step, file: ReturnType<typeof csv>): Promise<void> =>
  page.getByLabel(t("check.pick.label"), { exact: true }).first().setInputFiles(file);

export async function openSample({ page, t, press }: Step): Promise<void> {
  await press(page.getByRole("button", { name: t("check.pick.sample") }));
  await expect(page.getByRole("heading", { name: t("check.columns.title") })).toBeVisible();
}

export async function check({ page, t, press }: Step, tried: number): Promise<void> {
  await page.getByLabel(t("check.values.tried")).fill(String(tried));
  await press(page.getByRole("button", { name: t("check.send.button") }));
  await expect(verdictOf(page)).toBeVisible();
}
