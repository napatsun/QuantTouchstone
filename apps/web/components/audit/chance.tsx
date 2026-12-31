"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { type Bars, barsOf, merged, ticks } from "../../lib/audit/charts";
import { type Chance, groupSize, type Report } from "../../lib/audit/report";
import { formatCount, formatPlain, formatSharpe } from "../../lib/format";
import { LINK, SMALL } from "../backtest/parts";

const PHONE_BARS = 22;

/** One picture for a phone and one for all else. The CSS shows one of them. */
function Picture({ bars, className, few }: { bars: Bars; className: string; few: boolean }) {
  const { edges, counts, line } = bars;
  const [low, high] = [edges[0] ?? 0, edges.at(-1) ?? 1];
  const place = (sharpe: number) => (100 * (sharpe - low)) / (high - low || 1);
  const most = Math.max(...counts, 1);
  return (
    <div className={className}>
      <div className="relative h-full">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
          {counts.map((count, at) => {
            const [from, to] = [place(edges[at] ?? 0), place(edges[at + 1] ?? 0)];
            const tall = count === 0 ? 0 : Math.max(1, (100 * count) / most);
            const gap = Math.min(0.15, (to - from) * 0.05);
            return (
              count > 0 && (
                <rect
                  key={at}
                  x={from + gap}
                  width={to - from - 2 * gap}
                  y={100 - tall}
                  height={tall}
                  className={at < line ? "fill-random-50" : "fill-random"}
                />
              )
            );
          })}
        </svg>
        <span className="absolute inset-x-0 bottom-0 border-t border-line" />
        <span
          className="absolute -top-8 bottom-0 w-0.75 -translate-x-1/2 bg-strategy wide:-top-12"
          style={{ left: `${place(edges[line] ?? 0)}%` }}
        />
        {ticks(low, high, few ? 4 : 7).map((tick) => (
          <span
            key={tick}
            className="absolute top-full mt-1.5 -translate-x-1/2 text-sm text-muted"
            style={{ left: `${Math.min(97, Math.max(3, place(tick)))}%` }}
          >
            {formatPlain(tick)}
          </span>
        ))}
      </div>
    </div>
  );
}

function BinTable({ chance }: { chance: Chance }) {
  const t = useTranslations("report.chance");
  const { edges, counts, line } = barsOf(chance);
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={t("axis")}
      className="max-h-75 overflow-y-auto rounded-field border border-line px-3"
    >
      <table className="w-full">
        <thead className="sticky top-0 bg-bg">
          <tr className="text-sm text-muted">
            <th scope="col" className="py-1.5 text-left font-normal">
              {t("range")}
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              {t("rounds")}
            </th>
          </tr>
        </thead>
        {[0, 1].map((isAsGood) => (
          <tbody key={isAsGood} className="font-figures">
            {isAsGood === 1 && (
              <tr className="border-t border-line-soft">
                <th scope="rowgroup" colSpan={2} className="py-1 text-left font-sans font-bold text-random">
                  {t("from_here")}
                </th>
              </tr>
            )}
            {counts.map(
              (count, at) =>
                at >= line === (isAsGood === 1) && (
                  <tr key={at} className="border-t border-line-soft">
                    <th scope="row" className="py-1 text-left font-normal">
                      {t("from_to", {
                        low: formatSharpe(edges[at] ?? 0, 3),
                        high: formatSharpe(edges[at + 1] ?? 0, 3),
                      })}
                    </th>
                    <td className="py-1 text-right">{formatCount(count)}</td>
                  </tr>
                ),
            )}
          </tbody>
        ))}
      </table>
    </div>
  );
}

const REASONS = ["NOT_RECORDED", "TOO_FEW_SHIFTS", "NOT_DEFINED"] as const;

/** The Sharpe ratio of the run among those of the random timings. */
export function ChanceChart(props: { report: Report; isBusy: boolean; onAgain: () => void }) {
  const t = useTranslations("report.chance");
  const all = useTranslations("report");
  const equity = useTranslations("report.equity");
  const [isTable, setIsTable] = useState(false);
  const { report } = props;
  const chance = report.permutation;
  if (chance === null) {
    const why = REASONS.find((one) => one === report.notes.permutation?.empty) ?? "NOT_DEFINED";
    return (
      <>
        <h2 className="font-bold">{t("title", { rounds: report.config.permutation_rounds })}</h2>
        <p className="mt-2 text-muted">{t(why)}</p>
        {why === "NOT_RECORDED" && (
          <button
            type="button"
            aria-disabled={props.isBusy}
            className={`${SMALL} mt-2 aria-disabled:opacity-45 print:hidden`}
            onClick={props.onAgain}
          >
            {all("again")}
          </button>
        )}
      </>
    );
  }
  const bars = barsOf(chance);
  const place =
    (100 * (chance.sharpe - (bars.edges[0] ?? 0))) / ((bars.edges.at(-1) ?? 1) - (bars.edges[0] ?? 0));
  const few = merged(bars, PHONE_BARS);
  const fewPlace =
    (100 * (chance.sharpe - (few.edges[0] ?? 0))) / ((few.edges.at(-1) ?? 1) - (few.edges[0] ?? 0));
  const sharpe = formatSharpe(chance.sharpe);
  const { rounds, as_good } = chance;
  const size = groupSize(report);
  const isRight = place <= 60;
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <h2 className="font-bold phone:text-lead">
          <span className="phone:hidden">{t("title", { rounds })}</span>
          <span className="wide:hidden">{t("title_phone", { as_good, rounds })}</span>
        </h2>
        <button
          type="button"
          aria-pressed={isTable}
          className={`${LINK} shrink-0 print:hidden`}
          onClick={() => setIsTable(!isTable)}
        >
          {equity(isTable ? "to_chart" : "to_table")}
        </button>
      </div>
      {isTable && (
        <div className="mt-3 print:hidden">
          <BinTable chance={chance} />
        </div>
      )}
      <div
        role="img"
        aria-label={t("about", { rounds, as_good, sharpe })}
        className={isTable ? "hidden print:block" : ""}
      >
        <div aria-hidden>
          <div className="relative mt-2 h-12 phone:hidden">
            <div
              className={`absolute text-sm leading-6 font-bold whitespace-nowrap ${isRight ? "ml-3" : "mr-3 text-right"}`}
              style={isRight ? { left: `${place}%` } : { right: `${100 - place}%` }}
            >
              <p>{t("this", { sharpe })}</p>
              <p className="text-random">{t("as_good", { as_good })}</p>
            </div>
          </div>
          <p className="relative mt-1.5 mb-8 h-6 text-sm font-bold whitespace-nowrap wide:hidden">
            {/* As wide as the text can be, so it stays inside. */}
            <span
              className="absolute w-46 text-center"
              style={{ left: `clamp(0px, calc(${fewPlace}% - 5.75rem), calc(100% - 11.5rem))` }}
            >
              {t("this", { sharpe })}
            </span>
          </p>
          <Picture bars={bars} few={false} className="h-42.5 phone:hidden" />
          <Picture bars={few} few className="h-37.5 wide:hidden" />
          <p className="mt-8 text-center text-sm text-muted">{t("axis")}</p>
        </div>
      </div>
      {size !== null && size > 1 && (
        <p className="mt-1 text-sm text-muted">{t("best_of", { configs: size })}</p>
      )}
      {chance.rounds_without_sharpe > 0 && (
        <p className="mt-1 text-sm text-muted">{t("without", { count: chance.rounds_without_sharpe })}</p>
      )}
    </>
  );
}
