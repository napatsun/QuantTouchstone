"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

import { LANGUAGES } from "../i18n/languages";
import { colors } from "../lib/colors";
import { AccountDetails } from "./account";
import { Choices } from "./choice";
import { NAMES, useChooseLanguage } from "./language";
import { THEME_NAMES, useChosenTheme } from "./theme";

/** Theme and language are the same values as in the menus of the top bar. */
export function Settings() {
  const t = useTranslations("settings");
  const names = useTranslations("shell.theme");
  const { theme, setTheme } = useChosenTheme();
  const chosen = useSyncExternalStore(colors.subscribe, colors.now, () => undefined);
  return (
    <div className="grid max-w-2xl gap-8">
      <Choices
        legend={t("theme")}
        value={theme}
        onChoose={setTheme}
        choices={THEME_NAMES.map((value) => ({ value, text: names(value) }))}
      />
      <div>
        <Choices
          legend={t("colors.label")}
          hint={t("colors.hint")}
          value={chosen}
          onChoose={colors.choose}
          choices={(["normal", "blue-orange"] as const).map((value) => ({
            value,
            text: t(`colors.${value}`),
          }))}
        />
        <p className="mt-2 flex gap-6 font-bold">
          <span className="text-gain">▲ {t("colors.up")}</span>
          <span className="text-loss">▼ {t("colors.down")}</span>
        </p>
      </div>
      <Choices
        legend={t("language")}
        value={useLocale()}
        onChoose={useChooseLanguage()}
        choices={LANGUAGES.map((value) => ({ value, lang: value, text: NAMES[value] }))}
      />
      <section className="border-t border-line pt-8">
        <h2 className="mb-2 text-lg font-bold">{t("account")}</h2>
        <AccountDetails />
      </section>
    </div>
  );
}
