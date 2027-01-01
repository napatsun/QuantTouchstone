"use client";

import { useLocale, useTranslations } from "next-intl";
import { Fragment, type ReactNode, useId, useState } from "react";

import { formatCount, formatDate, formatTime } from "../../lib/format";
import {
  daysLate,
  differences,
  lackOf,
  MAX_MB,
  MB,
  type Row,
  type Sorted,
  type Source,
} from "../../lib/status/sources";
import { countsOf } from "../../lib/status/summary";
import { LINK } from "../backtest/parts";
import { NoValue } from "../states";
import { useRowTexts, Words } from "./texts";

export const ROW = "flex flex-wrap items-baseline gap-x-4 py-1.5 max-md:py-2";

/** The day in Thailand of a run. */
const dayOf = (instant: string): string =>
  new Date(Date.parse(instant) + 7 * 3_600_000).toISOString().slice(0, 10);

/** Up to which day a source is complete, in the words that fit it. */
function useValue(): (row: Row) => string {
  const t = useTranslations("status.list");
  const language = useLocale();
  return ({ source, name }) => {
    const { status, succeeded_at: succeeded, data_through: through } = source;
    const done = succeeded === null ? null : formatDate(dayOf(succeeded), language);
    const lack = lackOf(source);
    if (name === "index_check") {
      // How many symbols differ. It says nothing about how complete the data is (spec 05, section 3).
      const last = done === null ? [] : [t("last_check", { date: done })];
      if (lack === "never") {
        return t("check_never");
      }
      if (status === "failed") {
        return [t("check_failed"), ...last].join(" · ");
      }
      if (status === "running") {
        return [t("check_running"), ...last].join(" · ");
      }
      const found = differences(source);
      if (found === null || done === null) {
        return done === null ? t("check_incomplete") : t("last_check", { date: done });
      }
      return `${found === 0 ? t("same") : t("differ", { count: found })} · ${t("checked", { date: done })}`;
    }
    if (lack !== null || done === null) {
      return t(lack ?? "incomplete");
    }
    return through !== null
      ? formatDate(through, language)
      : t(name === "sec" ? "read" : "done", { date: done });
  };
}

function DayRow({ row }: { row: Row }) {
  const t = useTranslations("status.list");
  const value = useValue();
  const { name, from } = useRowTexts();
  const { source } = row;
  const days = daysLate(source);
  const isMarked = source.is_late;
  return (
    <li className={`${ROW} ${isMarked ? "-mx-3 bg-strip px-3 font-bold" : ""}`}>
      <span className="min-w-0 wrap-break-word">
        <Words>{name(row)}</Words>{" "}
        <span className="ml-1 text-sm font-normal text-muted">
          <Words>{from(row)}</Words>
        </span>
      </span>
      <span className={`ml-auto text-right ${isMarked ? "text-warn" : ""}`}>
        <Words>{value(row)}</Words>
        {isMarked && lackOf(source) === null && (
          <span className="whitespace-nowrap"> {days === null ? t("late_plain") : t("late", { days })}</span>
        )}
      </span>
    </li>
  );
}

/** "How far the data goes", and the table with the amounts under it. */
export function List(props: { sorted: Sorted; bytes: number | null; time: string | null }) {
  const t = useTranslations("status");
  const [isOpen, setOpen] = useState(false);
  const id = useId();
  return (
    <section>
      <h2 className="text-base font-bold">{t("list.title")}</h2>
      {props.sorted.groups.map(({ name, rows }) => (
        <section key={name} className="mt-1.5 max-md:mt-3">
          <h3 className="text-sm text-muted">{t(`list.groups.${name}`)}</h3>
          <ul>
            {rows.map((row) => (
              <DayRow key={`${row.source.job}/${row.source.provider}`} row={row} />
            ))}
          </ul>
        </section>
      ))}
      {props.time !== null && (
        <p className="mt-3 border-t border-line-soft pt-3 text-sm text-muted md:hidden">{props.time}</p>
      )}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => setOpen(!isOpen)}
        className={`${LINK} mt-4`}
      >
        {t(isOpen ? "table.close" : "table.open")}
      </button>
      <div id={id} hidden={!isOpen}>
        {isOpen && <Amounts rows={props.sorted.rows} bytes={props.bytes} />}
      </div>
    </section>
  );
}

const DAYS_ONLY = ["ecb", "fed", "rates"];

function useAmount(): (row: Row) => ReactNode {
  const [t, list] = [useTranslations("status.table"), useTranslations("status.list")];
  return function amount(row) {
    const { status, received } = row.source;
    const counts = countsOf(row);
    if (status === "failed" || status === "running") {
      return t(status);
    }
    if (row.name === "index_check") {
      const found = differences(row.source);
      return found === null ? <NoValue why={t("none")} /> : found === 0 ? list("same") : list("differ", { count: found });
    }
    if (counts !== null) {
      return t("of", { received: formatCount(counts.received), expected: formatCount(counts.expected) });
    }
    if (received === null) {
      return <NoValue why={t("none")} />;
    }
    return t(row.name !== null && DAYS_ONLY.includes(row.name) ? "days" : "count", { count: formatCount(received) });
  };
}

function Amounts({ rows, bytes }: { rows: Row[]; bytes: number | null }) {
  const t = useTranslations("status.table");
  const language = useLocale();
  const amount = useAmount();
  const { name } = useRowTexts();
  const done = ({ succeeded_at: time }: Source) =>
    time === null ? (
      <NoValue why={t("never")} />
    ) : (
      // On a phone the time goes to the next line as a whole.
      <>
        <span className="whitespace-nowrap">{formatDate(dayOf(time), language)}</span>{" "}
        <span className="whitespace-nowrap">{formatTime(time, language)}</span>
      </>
    );
  return (
    <>
      <table className="mt-2 w-full text-sm">
        <thead className="text-muted">
          <tr className="border-b border-line">
            <th scope="col" className="py-1.5 pr-3 text-left font-normal">{t("data")}</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-normal">{t("got")}</th>
            <th scope="col" className="py-1.5 text-right font-normal">{t("done")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.source.job}/${row.source.provider}`} className="border-b border-line-soft">
              <th scope="row" className="py-1.5 pr-3 text-left font-normal wrap-break-word"><Words isNarrow>{name(row)}</Words></th>
              <td className="py-1.5 pr-3 text-right font-figures whitespace-nowrap">{amount(row)}</td>
              <td className="py-1.5 text-right font-figures">{done(row.source)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-sm text-muted"><Words>{t("note")}</Words></p>
      {bytes !== null && (
        <p className="text-sm text-muted"><Words>{t("size", { size: formatCount(bytes / MB), limit: MAX_MB })}</Words></p>
      )}
    </>
  );
}

/** The words that each source asks for (spec 11, section 7), with its address. */
const ADDRESSES = {
  alpaca: "https://alpaca.markets/",
  ecb: "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
  fed: "https://www.federalreserve.gov/releases/h10/current/",
  us_treasury: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates",
  sec_edgar: "https://www.sec.gov/edgar",
  wikipedia: "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies",
} as const;
const LICENSE = "https://creativecommons.org/licenses/by-sa/4.0/";

/** In small text, so the area around it is larger than that of LINK: "ECB" is only 29 px wide. */
const SOURCE =
  "relative whitespace-nowrap underline decoration-control underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-3 hover:text-link";

/** Only of the sources in the answer, so a server without prices does not name where they are from. */
export function Credits({ sources }: { sources: Source[] }) {
  const t = useTranslations("status.credits");
  const names = (Object.keys(ADDRESSES) as (keyof typeof ADDRESSES)[]).filter((name) =>
    sources.some(({ provider }) => provider === name),
  );
  const link = (href: string, name: keyof typeof ADDRESSES | "license") => (
    <a href={href} target="_blank" rel="noreferrer" className={SOURCE}>
      {t(`names.${name}`)}
      <span className="sr-only"> {t("new_tab")}</span>
    </a>
  );
  return names.length === 0 ? null : (
    <section aria-label={t("title")} className="mt-8 border-t border-line pt-2 text-sm text-muted md:mt-0">
      <ul className="flex flex-wrap gap-x-6">
        {names.map((name) => (
          <li key={name} className="py-3">
            {/* No tags in the texts: "<" is special there, and the core has a test against it. */}
            {(t.raw(name) as string).split(/(\{\w+\})/).map((part, at) => (
              <Fragment key={at}>
                {part === "{source}" ? (
                  link(ADDRESSES[name], name)
                ) : part === "{license}" ? (
                  link(LICENSE, "license")
                ) : (
                  <Words>{part}</Words>
                )}
              </Fragment>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
