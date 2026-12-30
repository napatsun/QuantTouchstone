"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import type { Language } from "../../i18n/languages";
import { useAnswer } from "../../lib/api/use-answer";
import { type Close, draw } from "../../lib/backtest/draw";
import type { Asset } from "../../lib/backtest/form";
import { formatDate, formatMonth, formatPrice } from "../../lib/format";
import { Answer, Bone } from "../states";
import { LINK } from "./parts";

type Window = { start: string; end: string };

/** The last day of each month that has a price. */
export const monthEnds = (rows: Close[]): Close[] =>
  rows.filter(({ date }, place) => rows[place + 1]?.date.slice(0, 7) !== date.slice(0, 7));

function Canvas(props: {
  rows: Close[];
  isPhone: boolean;
  about: string;
  onPoint: (row: Close | null) => void;
  onFail: () => void;
}) {
  const { rows, isPhone, onPoint, onFail } = props;
  const language = useLocale();
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      box.current === null ? undefined : draw(box.current, { rows, isPhone, language, onPoint, onFail }),
    [rows, isPhone, language, onPoint, onFail],
  );
  return (
    <div
      ref={box}
      role="img"
      aria-label={props.about}
      className={`text-sm ${isPhone ? "h-32.5" : "h-62.5"}`}
    />
  );
}

function MonthTable({ rows, language }: { rows: Close[]; language: Language }) {
  const t = useTranslations("backtest.chart");
  return (
    <div tabIndex={0} role="region" aria-label={t("month")} className="max-h-62.5 overflow-y-auto">
      <table className="w-full max-w-md">
        <thead className="sticky top-0 bg-bg text-sm text-muted">
          <tr>
            <th scope="col" className="py-1.5 text-left font-normal">
              {t("month")}
            </th>
            <th scope="col" className="py-1.5 pr-3 text-right font-normal">
              {t("price")}
            </th>
          </tr>
        </thead>
        <tbody className="font-figures">
          {monthEnds(rows)
            .toReversed()
            .map(({ date, close }) => (
              <tr key={date} className="border-t border-line-soft">
                <th scope="row" className="py-1 text-left font-normal">
                  {formatDate(date, language)}
                </th>
                <td className="py-1 pr-3 text-right">{formatPrice(close)}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

function Drawn({ rows, symbol, isPhone }: { rows: Close[]; symbol: string; isPhone: boolean }) {
  const t = useTranslations("backtest.chart");
  const language = useLocale();
  const [point, setPoint] = useState<Close | null>(null);
  const [isTable, setIsTable] = useState(false);
  const [isBroken, setIsBroken] = useState(false);
  // The effect that draws starts again when one of these changes.
  const [fail] = useState(() => () => setIsBroken(true));
  const [first, last] = [rows[0], rows.at(-1)];
  if (first === undefined || last === undefined) {
    return null;
  }
  const closes = rows.map(({ close }) => close);
  const about = t("about", {
    symbol,
    start: formatDate(first.date, language),
    end: formatDate(last.date, language),
    low: formatPrice(Math.min(...closes)),
    high: formatPrice(Math.max(...closes)),
    price: formatPrice(last.close),
  });
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p>
          <span className="font-bold">{t("close", { symbol })}</span>{" "}
          <span className="text-muted">
            {point === null
              ? t("last", { price: formatPrice(last.close) })
              : t("on", {
                  date: formatDate(point.date, language),
                  price: formatPrice(point.close),
                })}
          </span>
        </p>
        <button type="button" aria-pressed={isTable} className={LINK} onClick={() => setIsTable(!isTable)}>
          {t(isTable ? "to_chart" : "to_table")}
        </button>
      </div>
      <div className="mt-2">
        {isTable ? (
          <MonthTable rows={rows} language={language} />
        ) : isBroken ? (
          <p className="text-muted">{t("failed")}</p>
        ) : (
          <>
            <Canvas {...{ rows, isPhone, about }} onPoint={setPoint} onFail={fail} />
            {isPhone && (
              <div aria-hidden className="flex justify-between pr-14 text-sm text-muted">
                <span>{formatMonth(first.date, language)}</span>
                <span>{formatMonth(last.date, language)}</span>
              </div>
            )}
          </>
        )}
      </div>
      {/* What the NOTICE of the library asks for: its text and a link. */}
      <p className="mt-1 text-sm text-muted">
        <span lang="en">TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView, Inc. </span>
        <a
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noreferrer"
          className="underline decoration-control underline-offset-4 hover:text-link"
        >
          tradingview.com
        </a>
      </p>
    </>
  );
}

/** The closes of the days that the preview says. */
export function PriceChart({
  asset,
  days,
  isPhone,
}: {
  asset: Asset;
  days: Window | null;
  isPhone: boolean;
}) {
  const skeleton = (
    <>
      <Bone className="h-6 w-52" />
      <Bone className={`mt-2 w-full ${isPhone ? "h-37.5" : "h-62.5"}`} />
    </>
  );
  const answer = useAnswer(
    ["prices", asset.id, days?.start, days?.end],
    (api, signal) =>
      api.GET("/api/v1/instruments/{instrument_id}/prices", {
        params: {
          path: { instrument_id: asset.id },
          query: { from: days?.start, to: days?.end },
        },
        signal,
      }),
    { isOff: days === null },
  );
  return (
    <Answer of={answer} skeleton={skeleton}>
      {({ data }) => <Drawn rows={data.rows} symbol={data.symbol} isPhone={isPhone} />}
    </Answer>
  );
}
