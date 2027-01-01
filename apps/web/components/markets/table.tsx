"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { memo, type ReactNode, useMemo, useState } from "react";

import { formatDate, formatNumber, formatPrice } from "../../lib/format";
import { type Column, COLUMNS, type Heatmap, type Order, type Row, sortRows, type Stock } from "../../lib/markets/stocks";
import { FIELD } from "../backtest/parts";
import { NoValue } from "../states";
import { Summary } from "./map";
import { Change, useSectorName, useStockName, useWhy } from "./texts";

const TEXTS: Column[] = ["symbol", "name", "sector"];
/** On a phone the name is under the symbol, and there is room for one more column. */
const MORE = ["class_market_cap", "price", "sector"] as const;
type More = (typeof MORE)[number];
const BILLION = 1e9;

/** All stocks, also those that the map has no place for. */
export function StockTable({ map, isPhone }: { map: Heatmap; isPhone: boolean }) {
  const t = useTranslations("markets.table");
  const language = useLocale();
  const [sectorOf, nameOf] = [useSectorName(), useStockName()];
  const [order, setOrder] = useState<Order>({ by: "class_market_cap", isDown: true });
  const [more, setMore] = useState<More>("class_market_cap");
  const rows = useMemo(
    () => map.items.map((stock): Row => ({ stock, name: nameOf(stock), sector: stock.sector && sectorOf(stock.sector) })),
    // The texts depend on the language only, and with another one the page is a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map],
  );
  const sorted = useMemo(() => sortRows(rows, order, language), [rows, order, language]);
  const columns: readonly Column[] = isPhone ? ["symbol", "change", more] : COLUMNS;
  const sortBy = (by: Column) =>
    setOrder((now) => ({ by, isDown: now.by === by ? !now.isDown : !TEXTS.includes(by) }));
  return (
    <>
      <Summary map={map} />
      {isPhone && (
        <div className="mt-2 flex items-center justify-between gap-3">
          <label htmlFor="more" className="whitespace-nowrap text-muted">
            {t("more")}
          </label>
          <select
            id="more"
            value={more}
            onChange={(event) => {
              const next = event.target.value as More;
              setMore(next);
              // It must not stay sorted by something that is no longer there.
              setOrder((now) => (now.by === more ? { by: next, isDown: !TEXTS.includes(next) } : now));
            }}
            className={`${FIELD} max-w-44`}
          >
            {MORE.map((one) => (
              <option key={one} value={one}>
                {t(`columns.${one}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      <table className="mt-2 w-full border-collapse">
        <caption className="sr-only">{t("caption")}</caption>
        <thead>
          <tr className="border-b border-line text-sm text-muted">
            {columns.map((column) => {
              const isText = TEXTS.includes(column);
              const isOwn = order.by === column;
              const Icon = order.isDown ? ArrowDown : ArrowUp;
              return (
                <th
                  key={column}
                  scope="col"
                  aria-sort={isOwn ? (order.isDown ? "descending" : "ascending") : undefined}
                  className={`px-1.5 align-bottom font-normal first:pl-0 last:pr-0 ${isText ? "text-left" : "text-right"}`}
                >
                  <button
                    type="button"
                    onClick={() => sortBy(column)}
                    className={`inline-flex min-h-11 items-center gap-1 hover:text-link md:min-h-8 ${isText ? "text-left" : "text-right"} ${isOwn ? "font-bold text-text" : ""}`}
                  >
                    <span>
                      {t(`columns.${column}`)}
                      {column === "class_market_cap" && <span className="block font-normal">{t("unit")}</span>}
                    </span>
                    {isOwn && <Icon aria-hidden className="size-3.5 shrink-0" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <StockRow
              key={row.stock.instrument_id}
              row={row}
              more={isPhone ? more : null}
              day={map.reference_day}
            />
          ))}
        </tbody>
      </table>
    </>
  );
}

/** A row does not change when the table is sorted: it only moves. */
const StockRow = memo(function StockRow({ row, more, day }: { row: Row; more: More | null; day: string | null }) {
  const t = useTranslations("markets");
  const language = useLocale();
  const why = useWhy();
  const { stock, name } = row;
  const { as_of: priceDay, market_cap_as_of: capDay } = stock;
  const note = (date: string | null, other: string | null) =>
    date !== null &&
    date !== other && <span className="block text-sm whitespace-nowrap text-muted">{formatDate(date, language)}</span>;
  const value = (key: "price" | "change" | "class_market_cap", shown: (number: number) => ReactNode) => {
    const number: Stock["price"] = stock[key];
    return number === null ? <NoValue why={why(stock, key)} /> : shown(number);
  };
  const NUMBER = "px-1.5 py-1 text-right font-figures whitespace-nowrap last:pr-0";
  const price = <td className={NUMBER}>{value("price", formatPrice)}</td>;
  const sector = (
    <td className={`px-1.5 py-1 leading-snug last:pr-0 ${more === null ? "text-muted" : ""}`}>
      {row.sector ?? t("sectors.none")}
    </td>
  );
  const change = (
    <td className={NUMBER}>
      {value("change", (number) => (
        <Change value={number} />
      ))}
      {note(priceDay, day)}
    </td>
  );
  const cap = (
    <td className={NUMBER}>
      {value("class_market_cap", (number) => formatNumber(number / BILLION, number < BILLION ? 3 : 1))}
      {note(capDay, priceDay)}
    </td>
  );
  return (
    <tr className="border-b border-line-soft hover:bg-strip">
      {more === null ? (
        <>
          <th scope="row" className="py-1 pr-1.5 text-left font-bold">
            {stock.symbol}
          </th>
          <td className="px-1.5 py-1 leading-snug">{name}</td>
          {sector}
          {price}
          {change}
          {cap}
        </>
      ) : (
        <>
          <th scope="row" className="py-1.5 pr-1.5 text-left font-normal">
            <strong className="block">{stock.symbol}</strong>
            <span className="block text-sm leading-snug wrap-anywhere text-muted">{name}</span>
          </th>
          {change}
          {{ price, sector, class_market_cap: cap }[more]}
        </>
      )}
    </tr>
  );
});
