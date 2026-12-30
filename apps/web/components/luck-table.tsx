"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import { formatGain, formatMoney } from "../lib/format";
import { gain, LANDING } from "../lib/landing";
import { both } from "./luck-chart";

const { step, line, bands } = LANDING.table;
/** The columns of the ranges, and which two bands they are between. */
const RANGES = [
  { name: "50%", low: 2 },
  { name: "90%", low: 1 },
  { name: "99%", low: 0 },
];

/** The chart as numbers. Before the answer it has the strategy only. */
export function LuckTable({ id, isDone }: { id: string; isDone: boolean }) {
  const [t, chart] = [useTranslations("luck.table"), useTranslations("luck.chart")];
  const [open, setOpen] = useState<number | null>(null);
  const range = (low: number, row: number) =>
    chart("range", {
      from: formatGain(gain(bands[low]?.[row])),
      to: formatGain(gain(bands[6 - low]?.[row])),
    });
  return (
    <div id={id} className="border-t border-line-soft px-6 pt-4 pb-6 max-md:order-6 max-md:mt-3 max-md:pb-3 md:px-7">
      <table className="w-full text-right">
        <caption className="pb-2 text-left text-muted">
          {t("caption", { start: formatMoney(LANDING.start).replace(".0", "") })}
        </caption>
        <thead>
          <tr className="border-b border-line align-bottom [&>th]:py-2 [&>th]:pl-3">
            <th scope="col" className="pl-0! text-left">
              {t("day")}
            </th>
            <th scope="col">{chart("strategy")}</th>
            {isDone && <th scope="col">{chart("median")}</th>}
            {isDone &&
              RANGES.map(({ name }) => (
                <th key={name} scope="col" className="max-md:hidden">
                  {name}
                </th>
              ))}
          </tr>
        </thead>
        <tbody className="font-figures">
          {line.map((value, row) => {
            const day = row * step;
            const isOpen = isDone && open === row;
            return (
              <Fragment key={day}>
                <tr className="border-b border-line-soft [&>td]:py-2 [&>td]:pl-3">
                  <th scope="row" className="text-left font-normal">
                    <span className={isDone ? "max-md:hidden" : ""}>{day.toLocaleString("en-US")}</span>
                    {isDone && (
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={t("more", { day })}
                        onClick={() => setOpen(isOpen ? null : row)}
                        className="flex min-h-11 min-w-11 items-center gap-1 md:hidden"
                      >
                        {day.toLocaleString("en-US")}
                        <ChevronDown aria-hidden className={`size-4 ${isOpen ? "rotate-180" : ""}`} />
                      </button>
                    )}
                  </th>
                  <td>{both(value)}</td>
                  {isDone && <td>{both(bands[3]?.[row])}</td>}
                  {isDone &&
                    RANGES.map(({ name, low }) => (
                      <td key={name} className="max-md:hidden">
                        {range(low, row)}
                      </td>
                    ))}
                </tr>
                {isOpen && (
                  <tr className="border-b border-line-soft bg-strip md:hidden">
                    <td colSpan={3} className="px-3 py-2">
                      <dl>
                        {RANGES.map(({ name, low }) => (
                          <div key={name} className="flex justify-between gap-3">
                            <dt>{name}</dt>
                            <dd>{range(low, row)}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
