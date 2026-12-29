import { ArrowRight } from "lucide-react";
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

/** What the site can do, on the first page. */
export function Cards() {
  const t = useTranslations("home.cards");
  const language = useLocale();
  return (
    <section aria-labelledby="cards" className="mt-14 md:mt-24">
      <h2 id="cards" className="text-xl font-bold">
        {t("title")}
      </h2>
      <ul className="mt-6 grid gap-3.5 md:grid-cols-2 md:gap-5 xl:grid-cols-4">
        {CARDS.map(({ name, path, Picture }) => (
          <li key={name}>
            <Link
              href={inLanguage(language, path)}
              className="group flex h-full overflow-hidden rounded-card border border-line bg-surface hover:border-control md:flex-col"
            >
              <Picture />
              <span className="flex min-w-0 grow flex-col px-4.5 py-4 md:px-6 md:pt-5 md:pb-6">
                <span className="text-lg font-bold">{t(`${name}.title`)}</span>
                <span className="mt-1 text-pretty text-muted md:mt-2">{t(`${name}.text`)}</span>
                <span className="mt-auto pt-3">
                  <span className="inline-flex items-center gap-2 border-b-2 border-current pb-1 font-bold text-link">
                    {t(`${name}.action`)}
                    <ArrowRight
                      aria-hidden
                      className="size-5 transition-transform motion-safe:group-hover:translate-x-1"
                    />
                  </span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
