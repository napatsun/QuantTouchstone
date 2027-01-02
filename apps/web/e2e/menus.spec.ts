import { expect, isReady, journey, type Language } from "./system";

/** Each language in its own words. */
const NAMES: Record<Language, string> = { th: "ไทย", en: "English" };

journey(
  "another theme and another language stay on the page, and are still there after a reload",
  [
    ["desktop", "en", "dark"],
    ["phone", "th", "light"],
  ],
  async ({ page, t, other, language, theme, open, press }) => {
    const html = page.locator("html");
    const [nextLanguage, nextTheme] = [language === "th" ? "en" : "th", theme === "light" ? "dark" : "light"] as const;
    await open("/settings");

    await press(page.getByRole("button", { name: t("shell.theme.chosen", { name: t("shell.theme.system") }) }));
    await press(page.getByRole("menuitemradio", { name: t(`shell.theme.${nextTheme}`) }));
    await expect(html).toHaveAttribute("data-theme", nextTheme);
    await expect(page).toHaveURL(new RegExp(`/${language}/settings$`));

    await press(page.getByRole("button", { name: t("shell.language", { name: NAMES[language] }) }));
    await press(page.getByRole("menuitemradio", { name: NAMES[nextLanguage] }));
    const isNext = async () => {
      await isReady(page, other("shell.theme.chosen", { name: other(`shell.theme.${nextTheme}`) }));
      await expect(page).toHaveURL(new RegExp(`/${nextLanguage}/settings$`));
      await expect(html).toHaveAttribute("lang", nextLanguage);
      await expect(html).toHaveAttribute("data-theme", nextTheme);
      await expect(page.getByRole("heading", { level: 1, name: other("settings.title") })).toBeVisible();
    };
    await isNext();

    await page.reload();
    await isNext();

    // The address without a language goes to the one that was chosen.
    await page.goto("/settings");
    await isNext();
  },
);
