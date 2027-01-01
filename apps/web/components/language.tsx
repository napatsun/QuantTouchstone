"use client";

import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { useRouter } from "next/navigation";

import {
  chooseLanguage,
  LANGUAGES,
  type Language,
  moveToLanguage,
  withoutLanguage,
} from "../i18n/languages";
import { willMove } from "../lib/check/history";
import { work } from "../lib/check/store";
import { keepsMemory } from "../lib/navigation";
import { ChoiceMenu } from "./menu";

/** Each language in its own words. */
export const NAMES: Record<Language, string> = { th: "ไทย", en: "English" };

/**
 * A file on /check or the results of a simulation would be gone with a new page. Without them, a new
 * page is the safe way.
 */
export function useChooseLanguage(): (language: Language) => void {
  const router = useRouter();
  return (language) => {
    const isKept = keepsMemory(withoutLanguage(location.pathname));
    if (work.now().file === null && !isKept) {
      chooseLanguage(language);
    } else {
      willMove();
      moveToLanguage(language, (address) => router.replace(address, { scroll: false }));
    }
  };
}

const Flag = ({ language }: { language: Language }) => (
  <Image src={`/flags/${language}.svg`} alt="" width={22} height={22} unoptimized className="shrink-0" />
);

export function LanguageMenu() {
  const t = useTranslations("shell");
  const language = useLocale();
  const choose = useChooseLanguage();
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
      onChoose={(value) => value !== language && choose(value)}
      choices={LANGUAGES.map((value) => ({
        value,
        lang: value,
        text: NAMES[value],
        icon: <Flag language={value} />,
      }))}
    />
  );
}
