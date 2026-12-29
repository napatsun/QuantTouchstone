"use client";

import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";

import { chooseLanguage, LANGUAGES, type Language } from "../i18n/languages";
import { ChoiceMenu } from "./menu";

/** Each language in its own words. */
const NAMES: Record<Language, string> = { th: "ไทย", en: "English" };

const Flag = ({ language }: { language: Language }) => (
  <Image src={`/flags/${language}.svg`} alt="" width={22} height={22} unoptimized className="shrink-0" />
);

export function LanguageMenu() {
  const t = useTranslations("shell");
  const language = useLocale();
  return (
    <ChoiceMenu
      label={t("language", { name: NAMES[language] })}
      trigger={
        <>
          <Flag language={language} />
          <span className="hidden md:inline">{NAMES[language]}</span>
        </>
      }
      value={language}
      onChoose={(value) => {
        if (value !== language) {
          chooseLanguage(value);
        }
      }}
      choices={LANGUAGES.map((value) => ({
        value,
        lang: value,
        text: NAMES[value],
        icon: <Flag language={value} />,
      }))}
    />
  );
}
