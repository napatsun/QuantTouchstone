"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { formatCount, formatDate, formatNumber, formatPrice, formatShare } from "../../lib/format";
import { chanceOf, type Model, type Result, tableDays, tailsOf } from "../../lib/simulation/settings";
import { NoValue } from "../states";

type Of = { result: Result; model: Model };

/** From the probabilities of the API, which are of all rounds. The lines are only some of them. */
function useChances({ result, model }: Of) {
  const t = useTranslations("simulation.chance");
  const { touch_probability: touch, close_above_probability: above } = result[model];
  const { target_price: target, rounds } = result;
  if (target === null || touch === null || above === null) {
    return null;
  }
  const say = (probability: number) => {
    const { kind, value, all } = chanceOf(probability, rounds);
    return {
      value: kind === "exact" ? value : t(kind, { value }),
      isLong: kind !== "exact",
      all: all && t(all, { rounds }),
    };
  };
  return { target: formatPrice(target), touch: say(touch), above: say(above) };
}

/** What a phone shows over the chart. It has the same height while somebody reads a day. */
export function ChanceLines(of: Of) {
  const t = useTranslations("simulation");
  const chances = useChances(of);
  if (chances === null) {
    return (
      <>
        <p className="text-lg font-bold">{t("chance.none")}</p>
        <p className="text-sm text-muted">{t("fields.add")}</p>
      </>
    );
  }
  const { target, touch, above } = chances;
  return (
    <>
      <p className={touch.isLong ? "text-sm leading-5.5" : "leading-8.5 max-[389px]:text-sm max-[389px]:leading-8.5"}>
        <strong className={touch.isLong ? "text-lg" : "text-figure-phone"}>{touch.value}</strong>{" "}
        {t(touch.isLong ? "chance.touch_brief" : "chance.touch_short", { target })}
      </p>
      {touch.all && <p className="text-sm text-muted">{touch.all}</p>}
      <p className="text-sm text-muted">{t("chance.above_short", { target, chance: above.value })}</p>
      {above.all && above.all !== touch.all && <p className="text-sm text-muted">{above.all}</p>}
    </>
  );
}

export function Chances(of: Of) {
  const t = useTranslations("simulation");
  const chances = useChances(of);
  if (chances === null) {
    return (
      <div>
        <p className="font-bold">{t("chance.none")}</p>
        <p className="text-muted">{t("fields.add")}</p>
      </div>
    );
  }
  const { target, touch, above } = chances;
  return (
    <div className="flex flex-wrap gap-x-10 gap-y-3 min-[1000px]:block min-[1000px]:space-y-3.5">
      <div>
        <p className={`font-bold ${touch.isLong ? "text-xl" : "text-section"}`}>{touch.value}</p>
        <p>{t("chance.touch", { target })}</p>
        {touch.all && <p className="text-sm text-muted">{touch.all}</p>}
      </div>
      <div>
        <p className="text-lg font-bold">{above.value}</p>
        <p>{t("chance.above", { target })}</p>
        {above.all && <p className="text-sm text-muted">{above.all}</p>}
      </div>
    </div>
  );
}

/** How far the real past is from what the model takes for granted. */
export function Tails({ result, model }: Of) {
  const t = useTranslations("simulation.tails");
  return <p className="text-sm text-muted">{t(model === "bootstrap" ? model : tailsOf(result.kurtosis))}</p>;
}

/** What was really used. The defaults of the API are written nowhere else. */
export function Assumptions({ result }: { result: Result }) {
  const t = useTranslations("simulation.assumptions");
  const language = useLocale();
  const mu = formatNumber(result.mu, 0, { style: "percent", maximumFractionDigits: 2 });
  const rows: [string, ReactNode][] = [
    [t("rounds"), formatCount(result.rounds)],
    [t("mu"), t("a_year", { share: mu })],
    [t("volatility"), t("a_year", { share: formatShare(result.volatility) })],
    [t("measured"), t("last_days", { days: result.lookback_days })],
    [t("since"), formatDate(result.first_day, language)],
    [t("start"), formatPrice(result.start_price)],
    [
      t("kurtosis"),
      result.kurtosis === null ? <NoValue why={t("no_kurtosis")} /> : formatNumber(result.kurtosis, 2),
    ],
    [t("seed"), String(result.seed)],
  ];
  return (
    <dl className="grid gap-1.5">
      {rows.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-3">
          <dt className="text-muted">{name}</dt>
          <dd className="text-right">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const COLUMNS = [
  ["p5", "low90"],
  ["p25", "low50"],
  ["p50", "median"],
  ["p75", "high50"],
  ["p95", "high90"],
] as const;
/** A phone has room for three, also with the long prices of a coin. */
const PHONE_COLUMNS = [
  ["p5", "low5"],
  ["p50", "median"],
  ["p95", "high95"],
] as const;

/** From the fan of all rounds, not from the lines. */
export function DayTable({ result, model, isPhone }: Of & { isPhone: boolean }) {
  const t = useTranslations("simulation");
  const { fan } = result[model];
  const columns = isPhone ? PHONE_COLUMNS : COLUMNS;
  return (
    <div
      role="region"
      aria-label={t("table.caption")}
      tabIndex={0}
      className="overflow-x-auto"
    >
      <table className="w-full max-md:text-sm">
        <caption className="sr-only">{t("table.caption")}</caption>
        <thead>
          <tr className="border-b border-line align-bottom text-muted">
            <th scope="col" className="py-1 pr-2 text-left font-normal max-md:pr-1 max-md:whitespace-nowrap">
              {t("table.day")}
            </th>
            {columns.map(([share, name]) => (
              <th key={share} scope="col" className="py-1 pl-2 text-right font-normal max-md:pl-1 max-md:whitespace-nowrap">
                {t(`chart.${name}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-figures">
          {tableDays(result.horizon_days).map((day) => (
            <tr key={day} className="h-7.75">
              <th scope="row" className="pr-2 text-left font-normal whitespace-nowrap max-md:pr-1">
                {isPhone ? day : t("chart.day", { day })}
              </th>
              {columns.map(([share]) => (
                <td key={share} className={`pl-2 text-right max-md:pl-1 ${share === "p50" ? "font-bold" : ""}`}>
                  {formatPrice(fan[share][day] ?? NaN)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
