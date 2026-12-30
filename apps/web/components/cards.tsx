import { ArrowRight, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { inLanguage } from "../i18n/languages";
import { MarketPicture, PricesPicture, StrategyPicture, TradesPicture } from "./pictures";

/** A page that is not made yet says "coming soon" itself. */
export const CARDS = [
  { name: "strategy", path: "/lab/backtest", Picture: StrategyPicture },
  { name: "trades", path: "/check", Picture: TradesPicture },
  { name: "prices", path: "/lab/monte-carlo", Picture: PricesPicture },
  { name: "markets", path: "/markets", Picture: MarketPicture },
] as const;

/** What the site can do, on the first page. On a phone it is a list of rows. */
export function Cards() {
  const t = useTranslations("home.cards");
  const language = useLocale();
  return (
    <section aria-labelledby="cards" className="mt-6.5 md:mt-24">
      <h2 id="cards" className="text-lg font-bold md:text-xl">
        {t("title")}
      </h2>
      <ul className="mt-1.5 grid md:mt-6 md:grid-cols-2 md:gap-5 xl:grid-cols-4">
        {CARDS.map(({ name, path, Picture }) => (
          <li key={name} className="max-md:not-first:border-t max-md:not-first:border-line-soft">
            <Link
              href={inLanguage(language, path)}
              className="group flex h-full items-center gap-3.5 py-3 md:flex-col md:items-stretch md:gap-0 md:overflow-hidden md:rounded-card md:border md:border-line md:bg-surface md:py-0 md:hover:border-control"
            >
              <Picture />
              <span className="flex min-w-0 grow flex-col md:px-6 md:pt-5 md:pb-6">
                <span className="text-lg font-bold max-md:text-row">{t(`${name}.title`)}</span>
                <span className="text-sm leading-normal text-muted md:hidden">{t(`${name}.short`)}</span>
                <span className="mt-2 text-pretty text-muted max-md:hidden">{t(`${name}.text`)}</span>
                <span className="mt-auto pt-3 max-md:hidden">
                  <span className="inline-flex items-center gap-2 border-b-2 border-current pb-1 font-bold text-link">
                    {t(`${name}.action`)}
                    <ArrowRight
                      aria-hidden
                      className="size-5 transition-transform motion-safe:group-hover:translate-x-1"
                    />
                  </span>
                </span>
              </span>
              <ChevronRight aria-hidden className="size-5 shrink-0 text-control md:hidden" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
