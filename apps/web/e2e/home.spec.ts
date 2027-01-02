import { expect, journey } from "./system";

journey(
  "the line is compared with 1,000 random ones, and then the way goes to Trade Check",
  [
    ["desktop", "th", "light"],
    ["phone", "en", "dark"],
  ],
  async ({ page, t, language, open, press }) => {
    await open("/");
    const verdict = page.getByRole("heading", { name: "Just luck." });
    await expect(page.getByRole("heading", { name: t("luck.question") })).toBeVisible();
    await expect(verdict).toHaveCount(0);

    await press(page.getByRole("button", { name: t("luck.compare", { strategies: 1000 }) }));
    await expect(verdict).toBeVisible();
    await expect(page.getByRole("button", { name: t("luck.again") })).toBeVisible();

    await press(page.getByRole("link", { name: t("luck.own_trades"), exact: true }));
    await expect(page.getByRole("heading", { level: 1, name: t("check.title") })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${language}/check$`));
  },
);
