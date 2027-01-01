"use client";

import { useLocale, useTranslations } from "next-intl";
import { Children, type ReactNode } from "react";

import { formatChange, formatDate } from "../../lib/format";
import { directionOf, type Stock } from "../../lib/markets/stocks";

/** The name of a group in the language of the page. One that nobody knows stays as it is. */
export function useSectorName(): (sector: string | null) => string {
  const t = useTranslations("markets.sectors");
  return (sector) => {
    const key = (sector ?? "none").toLowerCase().replaceAll(" ", "_") as Parameters<typeof t>[0];
    return t.has(key) ? t(key) : (sector ?? "");
  };
}

export function useStockName(): (stock: { name_en: string; name_th: string | null }) => string {
  const language = useLocale();
  return ({ name_en, name_th }) => (language === "th" ? (name_th ?? name_en) : name_en);
}

/** Why a value is empty. The reasons of a market cap are many, and here one sentence is enough. */
export function useWhy(): (stock: Stock, value: "price" | "change" | "class_market_cap") => string {
  const t = useTranslations("markets.why");
  return (stock, value) => {
    if (value === "class_market_cap") {
      return t("class_market_cap");
    }
    return t(stock.notes[value]?.empty === "NO_BASE_PRICE" ? "NO_BASE_PRICE" : "NO_PRICE");
  };
}

/** The sign says it too, so the color is never alone. */
export const Change = ({ value, className = "" }: { value: number; className?: string }) => (
  <span className={`whitespace-nowrap ${["text-loss", "", "text-gain"][directionOf(value) + 1]} ${className}`}>
    {formatChange(value)}
  </span>
);

/** A date that stays on one line. */
export function useDay(): (date: string) => string {
  const language = useLocale();
  return (date) => formatDate(date, language).replaceAll(" ", "\u00a0");
}

/** Short texts with a dot between them. None is broken, and the dot before the first of a line is cut off. */
export const Parts = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`overflow-x-clip text-sm max-md:leading-snug ${className}`}>
    <div className="-ml-2.75 flex flex-wrap">
      {Children.map(children, (part) => (
        <span className="relative pl-2.75 before:absolute before:left-0 before:w-2.75 before:text-center before:text-muted before:content-['·']">
          {part}{" "}
        </span>
      ))}
    </div>
  </div>
);
