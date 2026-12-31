"use client";

import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

import { apart, gainScale, path, ticks, yearTicks } from "../../lib/audit/charts";
import type { RunDetail } from "../../lib/audit/report";
import { formatDate, formatGain } from "../../lib/format";
import { LINK } from "../backtest/parts";
import { monthEnds } from "../../lib/months";

type Equity = NonNullable<RunDetail["equity"]>;

const FEW_LINES = 3; // on a phone
/** Of the height of the chart: two labels of two lines each do not touch. */
const LABEL_GAP = 20;

/** 40% on an axis, without digits that say nothing. */
const tickText = (gain: number) => formatGain(gain, Number((gain * 100).toFixed(6)) % 1 === 0 ? 0 : 1);

function Lines({ equity, point }: { equity: Equity; point: number | null }) {
  const t = useTranslations("report.equity");
  const { dates } = equity;
  const [own, held] = [equity.strategy, equity.buy_hold].map((line) => line.map((value) => value - 1)) as [
    number[],
    number[],
  ];
  const last = dates.length - 1;
  const scale = gainScale(own, held);
  const all = ticks(scale.low, scale.high, 5);
  const few = ticks(scale.low, scale.high, FEW_LINES);
  const [top, below] = [scale.of(own[last] ?? 0), scale.of(held[last] ?? 0)];
  const [ownLabel, heldLabel] = apart(top, below, LABEL_GAP);
  const left = (at: number) => `${(100 * at) / Math.max(1, last)}%`;
  const grid = (values: number[], className: string) =>
    values.map((value) => (
      <span
        key={value}
        className={`absolute inset-x-0 border-t ${value === 0 ? "border-line" : "border-line-soft"} ${className}`}
        style={{ top: `${scale.of(value)}%` }}
      >
        <span className="absolute -translate-y-1/2 text-sm text-muted wide:right-full wide:mr-2 phone:left-full phone:w-14 phone:text-right">
          {tickText(value)}
        </span>
      </span>
    ));
  const label = (name: string, value: number, at: number, isOwn: boolean) => (
    <span
      className="absolute left-full ml-2.5 -translate-y-1/2 leading-tight whitespace-nowrap phone:hidden"
      style={{ top: `${at}%` }}
    >
      <span className="block text-sm text-muted">{name}</span>
      <span className={`block font-bold ${isOwn ? "text-lead" : ""}`}>{formatGain(value)}</span>
    </span>
  );
  return (
    <span aria-hidden className="absolute inset-0">
      {grid(all, "phone:hidden")}
      {grid(few, "wide:hidden")}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
        fill="none"
        strokeLinejoin="round"
      >
        <path
          d={path(held, scale)}
          className="stroke-muted"
          strokeWidth={1.4}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={path(own, scale)}
          className="stroke-strategy"
          strokeWidth={2.4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        className="absolute size-2.25 -translate-1/2 rounded-full bg-strategy"
        style={{ left: "100%", top: `${top}%` }}
      />
      {label(t("strategy"), own[last] ?? 0, ownLabel, true)}
      {label(t("buy_hold"), held[last] ?? 0, heldLabel, false)}
      {point !== null && (
        <span className="print:hidden">
          <span className="absolute inset-y-0 border-l border-muted" style={{ left: left(point) }} />
          {[held, own].map((line, isOwn) => (
            <span
              key={isOwn}
              className={`absolute size-2.25 -translate-1/2 rounded-full ${isOwn ? "bg-strategy" : "bg-muted"}`}
              style={{ left: left(point), top: `${scale.of(line[point] ?? 0)}%` }}
            />
          ))}
        </span>
      )}
    </span>
  );
}

function MonthTable({ equity }: { equity: Equity }) {
  const t = useTranslations("report.equity");
  const language = useLocale();
  const rows = equity.dates.map((date, at) => ({
    date,
    strategy: (equity.strategy[at] ?? 1) - 1,
    held: (equity.buy_hold[at] ?? 1) - 1,
  }));
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={t("to_table")}
      className="max-h-75 overflow-y-auto rounded-field border border-line px-3"
    >
      <table className="w-full">
        <thead className="sticky top-0 bg-bg phone:bg-surface">
          <tr className="text-sm text-muted">
            <th scope="col" className="py-1.5 text-left font-normal">
              {t("day")}
            </th>
            <th scope="col" className="py-1.5 pl-2 text-right font-normal">
              {t("strategy")}
            </th>
            <th scope="col" className="py-1.5 pl-2 text-right font-normal">
              {t("buy_hold")}
            </th>
          </tr>
        </thead>
        <tbody className="font-figures">
          {monthEnds(rows)
            .toReversed()
            .map(({ date, strategy, held }) => (
              <tr key={date} className="border-t border-line-soft">
                <th scope="row" className="py-1 text-left font-normal">
                  {formatDate(date, language)}
                </th>
                <td className="py-1 pl-2 text-right">{formatGain(strategy)}</td>
                <td className="py-1 pl-2 text-right">{formatGain(held)}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** The total return of the run and of holding the asset, from 0%. One can point at it or use the keys. */
export function EquityChart({ run, name }: { run: RunDetail; name: string }) {
  const t = useTranslations("report.equity");
  const language = useLocale();
  const [point, setPoint] = useState<number | null>(null);
  const [isTable, setIsTable] = useState(false);
  const { equity } = run;
  // A line may break between these parts and not inside one: a browser splits Thai words and dates.
  const days = (
    <>
      <span className="whitespace-nowrap">{t("returns")}</span>{" "}
      <span className="whitespace-nowrap">{t("from", { date: formatDate(run.start, language) })}</span>{" "}
      <span className="whitespace-nowrap">{t("to", { date: formatDate(run.end, language) })}</span>
    </>
  );

  // A finger leaves the value there until it is somewhere else.
  const slider = useRef<HTMLDivElement>(null);
  const isHeld = point !== null;
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const leave = ({ target }: Event) => slider.current?.contains(target as Node) || setPoint(null);
    document.addEventListener("pointerdown", leave);
    return () => document.removeEventListener("pointerdown", leave);
  }, [isHeld]);

  if (equity === null || equity.dates.length < 2) {
    return (
      <>
        <h2>
          <span className="font-bold">{name}</span> <span className="text-muted">{days}</span>
        </h2>
        <p className="mt-2 text-muted">{t(run.purged_at === null ? "none" : "purged")}</p>
      </>
    );
  }
  const last = equity.dates.length - 1;
  const valuesAt = (at: number) => ({
    date: formatDate(equity.dates[at] ?? "", language),
    strategy: formatGain((equity.strategy[at] ?? 1) - 1),
    buy_hold: formatGain((equity.buy_hold[at] ?? 1) - 1),
  });
  const final = valuesAt(last);

  function follow(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.round(((event.clientX - box.left) / box.width) * last);
    setPoint(Math.min(last, Math.max(0, at)));
  }
  function move(event: KeyboardEvent) {
    const from = point ?? last;
    if (event.key === "Escape") {
      setPoint(null);
      return;
    }
    const next = {
      ...{ ArrowRight: from + 1, ArrowUp: from + 1, ArrowLeft: from - 1, ArrowDown: from - 1 },
      ...{ PageUp: from + 20, PageDown: from - 20, Home: 0, End: last },
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setPoint(Math.min(last, Math.max(0, next)));
    }
  }

  const years = yearTicks(equity.dates);
  const readout = point === null ? null : t("on", valuesAt(point));
  const toggle = (
    <button
      type="button"
      aria-pressed={isTable}
      className={`${LINK} shrink-0 print:hidden`}
      onClick={() => setIsTable(!isTable)}
    >
      {t(isTable ? "to_chart" : "to_table")}
    </button>
  );
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="phone:text-muted">
            <span
              aria-hidden
              className="mr-2 inline-block h-1 w-4 rounded-full bg-strategy align-middle wide:hidden"
            />
            <span className="wide:font-bold">{name}</span>{" "}
            <span className="text-muted">
              <span className={readout === null ? "" : "wide:hidden print:inline"}>{days}</span>
              {readout !== null && <span className="phone:hidden print:hidden">{readout}</span>}
            </span>
          </h2>
          <p className="flex flex-wrap items-baseline gap-x-2 wide:hidden">
            <span className="text-figure-phone font-bold">{final.strategy}</span>
            <span className="text-sm text-muted">{t("held", { value: final.buy_hold })}</span>
          </p>
        </div>
        {toggle}
      </div>
      {readout !== null && <p className="text-sm text-muted wide:hidden">{readout}</p>}
      {isTable && (
        <div className="mt-3 print:hidden">
          <MonthTable equity={equity} />
        </div>
      )}
      <div className={isTable ? "hidden print:block" : ""}>
        <div className="relative mt-4 h-32.5 phone:mr-15 wide:mr-25 wide:ml-13 wide:h-62.5 print:h-52">
          <div
            ref={slider}
            role="slider"
            tabIndex={0}
            aria-label={t("about", { name })}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={point ?? last}
            aria-valuetext={t("on", valuesAt(point ?? last))}
            onPointerDown={follow}
            onPointerMove={follow}
            onPointerLeave={(event) => event.pointerType === "mouse" && setPoint(null)}
            onPointerCancel={() => setPoint(null)} // the finger scrolls the page
            onFocus={() => setPoint(point ?? last)}
            onBlur={() => setPoint(null)}
            onKeyDown={move}
            className="relative h-full touch-pan-y"
          >
            <Lines equity={equity} point={point} />
          </div>
        </div>
        <div aria-hidden className="relative mt-3 mr-25 ml-13 h-6 text-sm text-muted phone:hidden">
          {years.map(({ year, at }) => (
            <span
              key={year}
              className={`absolute ${at > 2 ? "-translate-x-1/2" : ""}`}
              style={{ left: `${at}%` }}
            >
              {year}
            </span>
          ))}
        </div>
        <div aria-hidden className="mt-3 mr-15 flex justify-between text-sm text-muted wide:hidden">
          <span>{equity.dates[0]?.slice(0, 4)}</span>
          <span className="flex items-center gap-2">
            <span className="w-6 border-t-2 border-dashed border-muted" />
            {t("buy_hold")}
          </span>
          <span>{equity.dates[last]?.slice(0, 4)}</span>
        </div>
      </div>
    </>
  );
}

