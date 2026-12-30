import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { inLanguage } from "../i18n/languages";
import { FOOTER, readyPages } from "../lib/navigation";
import { Account } from "./account";
import { LanguageMenu } from "./language";
import { MainMenu, Tabs } from "./navigation";
import { DemoStrip } from "./strip";
import { ThemeMenu } from "./theme";

const WIDTH = "mx-auto max-w-[1408px] px-6";

/** What is around every page (spec 09, section 4). */
export function Shell({ children }: { children: ReactNode }) {
  const t = useTranslations("shell");
  const language = useLocale();
  return (
    <div className="flex min-h-dvh flex-col pb-16 md:pb-0 print:pb-0">
      <a
        href="#content"
        className="fixed top-2 left-2 z-40 -translate-y-20 rounded-control bg-primary px-4 py-2.5 text-on-primary focus:translate-y-0"
      >
        {t("skip")}
      </a>
      <DemoStrip />
      <header
        className={`${WIDTH} flex w-full flex-wrap items-center justify-between py-1.5 md:gap-x-10 md:py-5`}
      >
        <Link
          href={inLanguage(language, "/")}
          translate="no"
          className="flex min-h-11 items-center font-display text-logo text-brand max-[359px]:text-lg"
        >
          QuantTouchstone
        </Link>
        <MainMenu place="top" />
        <div className="-mr-[11px] flex items-center md:mr-0 md:gap-x-6 print:hidden">
          <ThemeMenu />
          <LanguageMenu />
          <Account />
        </div>
      </header>
      <Tabs />
      <main id="content" tabIndex={-1} className={`${WIDTH} w-full grow py-10 outline-none md:py-16`}>
        {children}
      </main>
      <footer
        className={`${WIDTH} flex w-full flex-wrap justify-between gap-x-6 gap-y-1 py-6 text-sm text-muted`}
      >
        <p>{t("disclaimer")}</p>
        {readyPages(FOOTER).map(({ name, path }) => (
          <Link key={name} href={inLanguage(language, path)} className="hover:text-link">
            {t(`pages.${name}`)}
          </Link>
        ))}
      </footer>
      <MainMenu place="bottom" />
    </div>
  );
}
