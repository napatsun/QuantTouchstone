"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { inLanguage } from "../../i18n/languages";
import type { Family, Run, Strategy } from "../../lib/backtest/form";
import {
  barsOf,
  BEST_FIRST,
  type Column,
  COLUMNS,
  differences,
  LATEST,
  PHONE_COLUMNS,
  repeated,
  type Sort,
  sorted,
} from "../../lib/backtest/runs";
import {
  formatCount,
  formatDate,
  formatDateTime,
  formatGain,
  formatPlain,
  formatShare,
  formatSignedSharpe,
} from "../../lib/format";
import { NoValue } from "../states";
import { LINK, useStrategyTexts } from "./parts";

const FORMATS: Record<Column, (value: number) => string> = {
  sharpe: formatSignedSharpe,
  cagr: formatGain,
  volatility: (value) => formatShare(value),
  max_drawdown: (value) => formatShare(value),
  entries: formatCount,
  held_share: (value) => formatShare(value, 0),
};

/** SMA 20/100, with the parameters in the order of the API. */
export function useRunName(strategies: Strategy[]): (run: Pick<Run, "strategy" | "params">) => string {
  const { row } = useStrategyTexts();
  return ({ strategy, params }) => {
    const order = strategies.find(({ code }) => code === strategy)?.parameters.map(({ name }) => name);
    const values = (order ?? Object.keys(params)).map((name) => formatPlain(params[name] ?? 0));
    return [row(strategy), values.join("/")].join(" ").trim();
  };
}

/** What tells rows with the same name apart. */
function useDetails(runs: Run[], nameOf: (run: Run) => string): (run: Run) => string {
  const [t, facts] = [useTranslations("backtest.table"), useTranslations("backtest.facts")];
  const language = useLocale();
  const different = differences(runs);
  const twice = repeated(runs, (run) => `${nameOf(run)} ${run.strategy === "random" ? run.seed : ""}`);
  return (run) => {
    const texts = {
      asset: run.symbol,
      days: facts("range", {
        start: formatDate(run.start, language),
        end: formatDate(run.end, language),
      }),
      costs: t("costs", {
        commission: run.costs.commission_bps,
        slippage: run.costs.slippage_bps,
      }),
      rf:
        "annual" in run.rf
          ? t("rf_yearly", {
              rate: formatPlain(Number((run.rf.annual * 100).toFixed(10))),
            })
          : t("rf_series"),
    };
    return [
      ...(run.strategy === "random" ? [t("seed", { seed: String(run.seed) })] : []),
      ...different.map((one) => texts[one]),
      ...(twice.has(run.id) ? [t("at", { time: formatDateTime(run.created_at, language) })] : []),
    ].join(" · ");
  };
}

/** Why there are not as many runs as counted variants. */
function useCountNote({ n_runs, n_trials, external_trials }: Family): string | null {
  const t = useTranslations("backtest.table");
  if (n_runs === n_trials) {
    return null;
  }
  const own = n_trials - external_trials;
  return [
    t("counted", { trials: n_trials }),
    ...(external_trials > 0 ? [t("with_external", { external: external_trials })] : []),
    ...(own < n_runs ? [t("with_repeats")] : []),
    ...(own > n_runs ? [t("with_neighbours")] : []),
  ].join(" · ");
}

/** `all`: on a phone, after which run one asked for every row. A new run shows the latest ones again. */
export type TableState = { sort: Sort | null; all: string | null };
export const TABLE_START: TableState = { sort: null, all: null };

export function RunsTable(props: {
  family: Family;
  runs: Run[];
  hasMore: boolean;
  strategies: Strategy[];
  isPhone: boolean;
  isSame: (run: Run) => boolean;
  newRun: string | null;
  state: TableState;
  onState: (state: TableState) => void;
  onUse: (run: Run) => void;
}) {
  const t = useTranslations("backtest.table");
  const why = useTranslations("backtest.no_values");
  const [ofRun, verdicts] = [useTranslations("backtest.run"), useTranslations("verdicts.audit")];
  const language = useLocale();
  const { family, runs, isPhone, state, onState } = props;
  const nameOf = useRunName(props.strategies);
  const detailsOf = useDetails(runs, nameOf);
  const note = useCountNote(family);
  const newest = runs[0]?.id ?? "";
  const isShort = isPhone && runs.length > LATEST && state.all !== newest;
  // A phone starts with the newest first, everything else with the best Sharpe.
  const sort = isShort ? null : (state.sort ?? (isPhone && runs.length <= LATEST ? null : BEST_FIRST));
  const rows = isShort ? runs.slice(0, LATEST) : sort === null ? runs : sorted(runs, sort, nameOf);
  const columns: readonly Column[] = isPhone ? PHONE_COLUMNS : COLUMNS;
  const bars = barsOf(runs);

  const heading = (by: Sort["by"]) => {
    const isSorted = sort?.by === by;
    const Arrow = sort?.isUp ? ArrowUp : ArrowDown;
    return (
      <th
        key={by}
        scope="col"
        aria-sort={isShort ? undefined : isSorted ? (sort.isUp ? "ascending" : "descending") : "none"}
        className={`py-0.5 font-normal ${by === "name" ? "pl-2 text-left" : "pl-2 text-right last:pr-2"} ${isSorted ? "font-bold text-text" : ""}`}
      >
        {isShort ? (
          t(by)
        ) : (
          <button
            type="button"
            onClick={() =>
              onState({
                ...state,
                sort: { by, isUp: isSorted ? !sort.isUp : by === "name" },
              })
            }
            className="relative inline-flex min-h-7 items-center gap-0.5 after:absolute after:-inset-x-1 after:-inset-y-2 hover:text-link"
          >
            {by !== "name" && isSorted && <Arrow aria-hidden className="size-3.5" />}
            {t(by)}
            {by === "name" && isSorted && <Arrow aria-hidden className="size-3.5" />}
          </button>
        )}
      </th>
    );
  };

  const value = (run: Run, column: Column) => {
    const number = run.metrics[column];
    if (number !== null) {
      return FORMATS[column](number);
    }
    const reason = run.notes[column]?.empty;
    return <NoValue why={why(reason === "TOO_FEW_DAYS" || reason === "NOT_DEFINED" ? reason : "other")} />;
  };

  return (
    <section aria-labelledby="runs-title" className={isPhone ? "mt-8" : "mt-4"}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 id="runs-title" className={isPhone ? "text-lg font-bold" : "font-bold"}>
          {isPhone && sort === null ? t("title_phone") : t("title", { runs: family.n_runs })}
        </h2>
        {!isShort && runs.length > 1 && !(isPhone && sort === null) && (
          <p className="text-muted">{t("hint")}</p>
        )}
        {isPhone && sort === null && (
          <p className="w-full text-sm text-muted">{t("title", { runs: family.n_runs })}</p>
        )}
        {note !== null && <p className="w-full text-sm text-muted">{note}</p>}
        {props.hasMore && (
          <p className="w-full text-sm text-muted">
            {t("shown", { shown: runs.length, runs: family.n_runs })}
          </p>
        )}
      </div>
      {runs.length === 0 ? (
        <p className="mt-3 text-muted">{t("empty")}</p>
      ) : (
        <table className="mt-1.5 w-full table-auto">
          <thead className="border-b border-line text-sm text-muted">
            <tr>
              {heading("name")}
              {!isPhone && <td aria-hidden />}
              {columns.map(heading)}
            </tr>
          </thead>
          <tbody className="font-figures">
            {rows.map((run) => {
              const [name, details] = [nameOf(run), detailsOf(run)];
              const isSame = props.isSame(run);
              const isNew = run.id === props.newRun;
              const { sharpe } = run.metrics;
              const bar = sharpe === null ? null : bars.of(sharpe);
              return (
                <tr
                  key={run.id}
                  aria-current={isSame || undefined}
                  data-new={isNew || undefined}
                  className="h-11 border-line-soft hover:bg-strip aria-current:bg-strip aria-current:font-bold max-md:border-b md:h-7.75 [&>td]:pl-2 [&>td:last-child]:pr-2"
                >
                  <th
                    scope="row"
                    className={`relative pl-2 text-left ${isSame ? "font-bold" : "font-normal"}`}
                  >
                    {isNew && <span aria-hidden className="absolute inset-y-0 left-0 w-0.75 bg-brand" />}
                    <button
                      type="button"
                      onClick={() => props.onUse(run)}
                      aria-label={t("use", {
                        name: [name, details].filter(Boolean).join(" · "),
                      })}
                      className="min-h-7.75 text-left -outline-offset-1 hover:text-link max-md:min-h-11"
                    >
                      {name}
                      {isNew && <span className="ml-2 text-sm font-normal text-brand">{t("new")}</span>}
                      {details !== "" && (
                        <span className="block pb-1 text-sm font-normal text-muted">{details}</span>
                      )}
                    </button>
                    {run.latest_audit !== null && (
                      <Link
                        href={inLanguage(language, `/lab/audit/${run.latest_audit.id}`)}
                        aria-label={`${ofRun("was_audited", {
                          verdict: verdicts(`${run.latest_audit.verdict}.meaning`),
                        })} · ${ofRun("see")}: ${[name, details].filter(Boolean).join(" · ")}`}
                        className={`${LINK} text-sm font-normal max-md:mb-1.5 max-md:block md:ml-2.5`}
                      >
                        {ofRun("was_audited", { verdict: verdicts(`${run.latest_audit.verdict}.meaning`) })}
                      </Link>
                    )}
                  </th>
                  {!isPhone && (
                    <td aria-hidden className="w-1/5 max-w-40 min-w-16">
                      <div className="relative h-3.5">
                        {bar !== null && (
                          <span
                            data-bar
                            className={`absolute inset-y-0.5 min-w-px ${(sharpe ?? 0) < 0 ? "bg-loss" : "bg-gain"}`}
                            style={{
                              left: `${bar.left}%`,
                              width: `${bar.width}%`,
                            }}
                          />
                        )}
                        <span
                          className="absolute -inset-y-0.5 w-px bg-control"
                          style={{ left: `${bars.zero}%` }}
                        />
                      </div>
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column} className="text-right whitespace-nowrap">
                      {value(run, column)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {isShort && (
        <button
          type="button"
          className={`${LINK} mt-3 min-h-11`}
          onClick={() => onState({ sort: BEST_FIRST, all: newest })}
        >
          {t("all", { runs: runs.length })}
        </button>
      )}
    </section>
  );
}
