"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { formatCount, formatDate, formatDateTime } from "../../lib/format";
import {
  daysLate,
  daysSince,
  type DataStatus,
  hasInternalProblem,
  type Internal,
  isLate,
  isTooBig,
  lackOf,
  lastRun,
  MAX_MB,
  MB,
  type Row,
  type Sorted,
} from "../../lib/status/sources";
import { countsOf, type Tail } from "../../lib/status/summary";
import { LINK } from "../backtest/parts";
import { spaced, useRowTexts, useTailText, Words } from "./texts";

const FIRST = 3;
const ITEM = "border-b border-line-soft py-2.5 last:border-0";

/** What the API says went wrong, in English and as plain text. */
function ErrorText({ children }: { children: string | null }) {
  const t = useTranslations("status.notices");
  return children === null || children === "" ? null : (
    <details className="text-sm text-muted">
      <summary className="inline-flex min-h-11 cursor-pointer items-center underline decoration-control underline-offset-4 hover:text-link">
        {t("error")}
      </summary>
      <p lang="en" className="mb-2 rounded-field border border-line bg-surface p-2 wrap-anywhere">
        {children}
      </p>
    </details>
  );
}

const Item = (props: { title: string; children: ReactNode; error?: string | null }) => (
  <li className={ITEM}>
    <h3 className="font-bold wrap-break-word"><Words>{props.title}</Words></h3>
    <div className="text-muted">{props.children}</div>
    <ErrorText>{props.error ?? null}</ErrorText>
  </li>
);

const needsNotice = ({ source }: Row): boolean =>
  isLate(source) || lackOf(source) !== null || source.status === "failed" || source.status === "partial";

/** What the title says, in the same words as the sentence on top. */
function titleOf(row: Row, now: number): Tail {
  const { source } = row;
  const lack = lackOf(source);
  if (lack !== null) {
    return { kind: lack, row };
  }
  if (isLate(source)) {
    const days = daysLate(source);
    return days === null
      ? { kind: "late_ago", row, days: daysSince(source.succeeded_at!, now) }
      : { kind: "late", row, days };
  }
  return source.status === "failed" ? { kind: "failed", row } : { kind: "partial", row, counts: countsOf(row) };
}

function SourceNotice({ row, now }: { row: Row; now: number }) {
  const t = useTranslations("status.notices");
  const tailText = useTailText();
  const { effect } = useRowTexts();
  const { source } = row;
  const lack = lackOf(source);
  const counts = countsOf(row);
  const isBad = lack !== null || isLate(source);
  let run: string | null = null;
  if (source.status === "failed") {
    run = t(lack === null ? "failed" : "failed_first");
  } else if (source.status === "partial") {
    run =
      counts === null
        ? t("partial_plain")
        : t(lack === null && source.data_through !== null ? "partial" : "partial_first", {
            received: formatCount(counts.received),
            expected: formatCount(counts.expected),
          });
  } else if (source.status === "succeeded" && isLate(source) && source.expected_through !== null) {
    run = t("nothing_new");
  }
  return (
    <Item title={spaced(tailText(titleOf(row, now))).replace(/^./, (first) => first.toUpperCase())} error={source.error}>
      {run !== null && <p><Words>{spaced(run)}</Words></p>}
      <p><Words>{isBad ? effect(row) : t("not_late")}</Words></p>
    </Item>
  );
}

function InternalNotice({ internal: { source, name } }: { internal: Internal }) {
  const t = useTranslations("status.internal");
  const language = useLocale();
  const kind = source.status === "failed" || source.status === "partial" ? source.status : "late";
  return (
    <Item title={t(kind, { name: t(`${name}.name`) })} error={source.error}>
      <p><Words>{t(`${name}.effect`)}</Words></p>
      <p>
        <Words>
          {source.succeeded_at === null
            ? t("never_done")
            : t("last", { date: formatDateTime(source.succeeded_at, language) })}
        </Words>
      </p>
    </Item>
  );
}

type Gap = DataStatus["dividend_gaps"][number];

/** Dividends that may be missing. The first three, and a button for the others. */
export function Gaps({ gaps }: { gaps: Gap[] }) {
  const t = useTranslations("status.notices");
  const language = useLocale();
  const [isAll, setAll] = useState(false);
  return (
    <>
      <ul>
        {(isAll ? gaps : gaps.slice(0, FIRST)).map((gap) => (
          <Item key={`${gap.instrument_id}/${gap.start}`} title={t("gap", { symbol: gap.symbol, count: gap.missing })}>
            <p>
              <Words>
                {t("gap_about", { from: formatDate(gap.start, language), to: formatDate(gap.end, language) })}
              </Words>
            </p>
          </Item>
        ))}
      </ul>
      {gaps.length > FIRST && (
        <button type="button" aria-expanded={isAll} onClick={() => setAll(!isAll)} className={`${LINK} my-2.5`}>
          <Words>{isAll ? t("gaps_less") : t("gaps_all", { count: gaps.length })}</Words>
        </button>
      )}
    </>
  );
}

/** What there is to say. */
export function noticesOf(data: DataStatus, sorted: Sorted) {
  const rows = sorted.rows.filter(needsNotice);
  const jobs = sorted.internal.filter(hasInternalProblem);
  const running = {
    rows: sorted.rows.filter(({ source }) => lastRun(source) === "running"),
    internal: sorted.internal.filter(({ source }) => lastRun(source) === "running"),
  };
  const isBig = isTooBig(data.database_bytes);
  return {
    rows,
    jobs,
    running,
    isBig,
    hasProblem: rows.length + jobs.length > 0,
    isEmpty:
      rows.length + jobs.length + running.rows.length + running.internal.length + data.dividend_gaps.length === 0 &&
      !isBig,
  };
}

export const NOTICES = "good-to-know";

/** What is good to know. Without anything to say there is no headline either. */
export function Notices(props: { data: DataStatus; sorted: Sorted; now: number; isFollowed: boolean }) {
  const t = useTranslations("status.notices");
  const { name } = useRowTexts();
  const internal = useTranslations("status.internal");
  const { data, sorted, now } = props;
  const { rows, jobs, isBig, isEmpty, ...found } = noticesOf(data, sorted);
  const running = [...found.running.rows.map(name), ...found.running.internal.map((one) => internal(`${one.name}.name`))];
  const { dividend_gaps: gaps } = data;
  if (isEmpty) {
    return null;
  }
  return (
    <section className="mt-7 max-w-[640px]">
      <h2 id={NOTICES} tabIndex={-1} className="text-base font-bold outline-offset-4">{t("title")}</h2>
      <ul>
        {rows.map((row) => (
          <SourceNotice key={`${row.source.job}/${row.source.provider}`} row={row} now={now} />
        ))}
        {jobs.map((one) => (
          <InternalNotice key={one.name} internal={one} />
        ))}
        {running.length > 0 && (
          <Item title={t("running_title", { names: running.reduce((first, second) => t("and", { first, second })) })}>
            <p><Words>{t(props.isFollowed ? "running_followed" : "running")}</Words></p>
          </Item>
        )}
        {isBig && (
          <Item title={t("size", { limit: MAX_MB })}>
            <p><Words>{t("size_about", { size: formatCount(data.database_bytes! / MB) })}</Words></p>
          </Item>
        )}
      </ul>
      {gaps.length > 0 && <Gaps gaps={gaps} />}
    </section>
  );
}
