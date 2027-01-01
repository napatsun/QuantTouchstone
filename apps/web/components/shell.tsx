import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { inLanguage } from "../i18n/languages";
import { FOOTER, readyPages } from "../lib/navigation";
import { Account } from "./account";
import { SampleStrip } from "./check/steps";
import { Frame } from "./frame";
import { LanguageMenu } from "./language";
import { MainMenu, Tabs } from "./navigation";
import { DemoStrip } from "./strip";
import { ThemeMenu } from "./theme";

const WIDTH = "mx-auto max-w-[1408px] px-6 tool:md:max-w-[1440px] tool:md:px-7";

/** What is around every page (spec 09, section 4). */
export function Shell({ children, footer = FOOTER }: { children: ReactNode; footer?: typeof FOOTER }) {
  const t = useTranslations("shell");
  const language = useLocale();
  return (
    <Frame>
      <a
        href="#content"
        className="fixed top-2 left-2 z-40 -translate-y-20 rounded-control bg-primary px-4 py-2.5 text-on-primary focus:translate-y-0 print:hidden"
      >
        {t("skip")}
      </a>
      <DemoStrip />
      <SampleStrip />
      <header
        className={`${WIDTH} flex w-full flex-wrap items-center justify-between py-1.5 md:gap-x-10 md:py-5 tool:md:py-1.5 tool:md:text-tool tool:lg:max-xl:gap-x-6`}
      >
        <Link
          href={inLanguage(language, "/")}
          translate="no"
          className="flex min-h-11 items-center font-display text-logo text-brand max-[359px]:text-lg tool:md:text-logo-tool"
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
      <main
        id="content"
        tabIndex={-1}
        className={`${WIDTH} w-full grow py-10 outline-none md:py-16 tool:pt-3 tool:pb-0 tool:md:pt-4 tool:md:text-tool`}
      >
        {children}
      </main>
      <footer
        className={`${WIDTH} flex w-full flex-wrap justify-between gap-x-6 gap-y-1 py-6 text-sm text-muted tool:md:pt-6.5 tool:md:pb-5.5`}
      >
        <p>{t("disclaimer")}</p>
        <nav aria-label={t("footer")} className="flex flex-wrap gap-x-6 gap-y-5">
          {readyPages(footer).map(({ name, path }) => (
            <Link
              key={name}
              href={inLanguage(language, path)}
              className="relative whitespace-nowrap after:absolute after:-inset-x-3 after:-inset-y-3 hover:text-link"
            >
              {t(`pages.${name}`)}
            </Link>
          ))}
        </nav>
      </footer>
      <MainMenu place="bottom" />
    </Frame>
  );
}
