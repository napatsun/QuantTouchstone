"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import { inLanguage } from "../../i18n/languages";
import type { Choice } from "../../lib/api/choice";
import type { Meta } from "../../lib/api/client";
import type { components } from "../../lib/api/schema";
import { cache, useAnswer } from "../../lib/api/use-answer";
import { useView } from "../../lib/api/view";
import { compare } from "../../lib/audit/compare";
import { deciding, type Report, type RunDetail } from "../../lib/audit/report";
import { lineOf } from "../../lib/audit/texts";
import { bodyOfRun, type Strategy } from "../../lib/backtest/form";
import { createTracker, isBusy } from "../../lib/backtest/job";
import { formatDate, formatDateTime } from "../../lib/format";
import { BUTTON } from "../button";
import { goTo, LINK, SMALL } from "../backtest/parts";
import { JobMessage, reportPath } from "../backtest/run";
import { useRunName } from "../backtest/table";
import { Answer, Bone, Empty, useProblemText } from "../states";
import { OwnerBadge } from "../strip";
import { ChanceChart } from "./chance";
import { EquityChart } from "./equity";
import { GateRows, GatesTitle, GateTable } from "./gates";
import { Method, RunFacts } from "./method";
import { useReason } from "./texts";

export const Skeleton = () => (
  <div className="grid gap-6 pt-1">
    <Bone className="h-24 w-full max-w-lg" />
    <div className="grid gap-6 split:grid-cols-[minmax(0,1fr)_470px]">
      <Bone className="h-80 w-full" />
      <Bone className="h-80 w-full" />
    </div>
  </div>
);

/** The name of the page for whoever cannot see that the tab says it. The verdict is always English. */
export function PageHeading() {
  const t = useTranslations("report");
  return <h1 className="sr-only">{t("title")}</h1>;
}

export function ToBacktest() {
  const t = useTranslations("report.empty");
  return (
    <Link
      href={inLanguage(useLocale(), "/lab/backtest")}
      className={`${BUTTON.work} inline-flex items-center`}
    >
      {t("button")}
    </Link>
  );
}

function Missing() {
  const t = useTranslations("report.missing");
  return (
    <Empty
      title={t("title")}
      text={t("text")}
      button={
        <>
          <Link
            href={inLanguage(useLocale(), "/lab/audit")}
            className={`${BUTTON.other} inline-flex items-center`}
          >
            {t("latest")}
          </Link>
          <ToBacktest />
        </>
      }
    />
  );
}

const reportKey = (id: string) => ["audit", id];
const useReport = (id: string, isOff = false) =>
  useAnswer(
    reportKey(id),
    (api, signal) =>
      api.GET("/api/v1/audits/{audit_id}", { params: { path: { audit_id: id } }, signal }),
    { isOff },
  );

/** One report. `repeats` is the one that it was made to repeat. */
export function ReportPage({ id, repeats }: { id: string; repeats?: string }) {
  const view = useView();
  return (
    <>
      <PageHeading />
      {/* Another view, or another report, starts with nothing of the one before. */}
      <LoadedReport key={`${view} ${id}`} id={id} repeats={repeats} />
    </>
  );
}

export function LoadedReport({ id, repeats }: { id: string; repeats?: string }) {
  const view = useView();
  const answer = useReport(id);
  const strategies = useAnswer(["strategies"], (api, signal) => api.GET("/api/v1/strategies", { signal }));
  const run = useAnswer(
    ["run", answer.state === "ready" ? answer.data.data.run_id : ""],
    (api, signal) =>
      api.GET("/api/v1/backtests/{run_id}", {
        params: { path: { run_id: answer.state === "ready" ? answer.data.data.run_id : "" } },
        signal,
      }),
    { isOff: answer.state !== "ready" },
  );
  const problemText = useProblemText();
  // An address that is no ID at all is refused in another way.
  if (answer.state === "problem" && [404, 422].includes(answer.problem.status ?? 0)) {
    return <Missing />;
  }
  return (
    <Answer of={answer} skeleton={<Skeleton />}>
      {({ data, meta }) => (
        <Shown
          view={view === "mine" ? "mine" : "demo"}
          report={data}
          meta={meta}
          repeats={repeats}
          run={run.state === "ready" ? run.data.data : null}
          runProblem={
            run.state === "problem" ? { text: problemText(run.problem), retry: run.retry } : null
          }
          strategies={strategies.state === "ready" ? strategies.data.data.items : []}
        />
      )}
    </Answer>
  );
}

const HIGHLIGHTS: Partial<Record<Report["verdict"], string>> = {
  NO_EVIDENCE: "highlight-luck",
  EVIDENCE_FOUND: "highlight-real",
};

/** The short sentence, and the paragraph with the reasons of the gates that made the verdict. */
function useVerdictTexts(report: Report) {
  const t = useTranslations("report");
  const lines = useTranslations("report.line");
  const reasonOf = useReason();
  const line = lineOf(report);
  const key = line?.key as Parameters<typeof lines>[0] | undefined;
  return {
    line: line !== null && key !== undefined && lines.has(key) ? lines(key, line.values as never) : null,
    reasons:
      report.verdict === "EVIDENCE_FOUND"
        ? [t("found", { n_trials: report.n_trials })]
        : deciding(report).flatMap((gate) => {
            const reason = reasonOf(gate);
            return reason === null ? [] : [`${reason.what} ${reason.meaning}`];
          }),
  };
}

type Warning = components["schemas"]["WarningItem"];
const DAYS = ["start", "end"];

function WarningBox(props: {
  report: Report;
  meta: Meta;
  isOff: boolean;
  onAgain: () => void;
  onRerun: (() => void) | null;
}) {
  const t = useTranslations("report");
  const [own, others] = [useTranslations("audit.warnings"), useTranslations("runs.warnings")];
  const language = useLocale();
  // Both say the same about dividends if the report has it already.
  const inReport = new Set(props.report.warnings.map(({ code }) => code));
  const later = props.meta.warnings.filter(({ code }) => code !== "DIVIDEND_GAP" || !inReport.has(code));
  const all = [
    ...later.map((warning) => ({ warning, texts: others })),
    ...props.report.warnings.map((warning) => ({ warning, texts: own as unknown as typeof others })),
  ];
  if (all.length === 0) {
    return null;
  }
  const text = ({ code, args }: Warning, texts: typeof others): string => {
    const values = Object.fromEntries(
      Object.entries(args).map(([name, value]) => [
        name,
        DAYS.includes(name) ? formatDate(String(value), language) : value,
      ]),
    );
    const found = [texts, others].find((one) => one.has(code as never));
    return found === undefined ? others("other", { code }) : found(code as never, values as never);
  };
  const hasOtherData = later.some(({ code }) => code === "DATA_CHANGED");
  const button = (label: string, onClick: () => void) => (
    <button
      type="button"
      aria-disabled={props.isOff}
      className={`${SMALL} mt-1.5 block aria-disabled:opacity-45 print:hidden`}
      onClick={onClick}
    >
      {label}
    </button>
  );
  return (
    <section aria-labelledby="warnings-title" className="mb-4 max-w-4xl border-l-3 border-warn pl-3">
      <h2 id="warnings-title" className="font-bold text-warn">
        {t("warnings")}
      </h2>
      <ul className="grid gap-2">
        {all.map(({ warning, texts }, place) => (
          <li key={place} data-warning={warning.code}>
            {text(warning, texts)}
            {/* With other data, an audit of the old run would say nothing about today. */}
            {warning.code === "TRIALS_ADDED_SINCE" && !hasOtherData && button(t("again"), props.onAgain)}
            {warning.code === "DATA_CHANGED" &&
              props.onRerun !== null &&
              button(t("rerun"), props.onRerun)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Whether the report is the same as the one that it repeats. */
function Repeated({ report, before: id }: { report: Report; before: string }) {
  const t = useTranslations("report.repeated");
  const names = useTranslations("report.names");
  const language = useLocale();
  const problemText = useProblemText();
  const answer = useReport(id);
  if (answer.state === "problem") {
    return (
      <Note>
        <p>{t("problem", { text: problemText(answer.problem) })}</p>
      </Note>
    );
  }
  if (answer.state !== "ready") {
    return null;
  }
  const { data: before, meta } = answer.data;
  const found = compare(
    before,
    report,
    meta.warnings.some(({ code }) => code === "DATA_CHANGED"),
  );
  if (found === null) {
    return null;
  }
  const { parts, causes, gates, isChartMissing } = found;
  const list = parts.map((part) =>
    part === "gates" ? t("gates", { names: gates.map((gate) => names(gate)).join(", ") }) : t(part),
  );
  return (
    <Note>
      <p className="font-bold">{t("title")}</p>
      {parts.length === 0 ? (
        <p>{t(isChartMissing ? "same_old" : "same")}</p>
      ) : (
        <>
          <p>{t("different", { parts: list.join(", ") })}</p>
          {isChartMissing && <p>{t("no_chart")}</p>}
          <p>
            {causes.length === 0
              ? t("unknown")
              : causes
                  .map((cause) =>
                    cause === "n" ? t("n", { before: before.n_trials, after: report.n_trials }) : t(cause),
                  )
                  .join(" ")}
          </p>
        </>
      )}
      <Link className={`${LINK} print:hidden`} href={reportPath(language, id)}>
        {t("before")}
      </Link>
    </Note>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <div role="status" data-repeated className="mb-4 max-w-4xl border-l-3 border-control pl-3">
    {children}
  </div>
);

/** On paper a table repeats its head on every page. Nothing else does that in all browsers. */
function Paper({ children }: { children: ReactNode }) {
  const t = useTranslations("shell");
  const view = useView();
  return (
    <div data-paper className="print:table print:w-full">
      <div aria-hidden className="hidden break-inside-avoid print:table-header-group">
        <div className="table-cell pb-3">
          <p
            className={`border px-3 py-1 text-center text-sm font-bold ${view === "mine" ? "border-warn text-warn" : "border-line text-muted"}`}
          >
            {t(view === "mine" ? "owner_badge" : "demo_strip")}
          </p>
        </div>
      </div>
      <div className="print:table-row-group">
        <div className="print:table-cell">{children}</div>
      </div>
    </div>
  );
}

function Shown(props: {
  view: Choice;
  report: Report;
  meta: Meta;
  repeats?: string;
  run: RunDetail | null;
  runProblem: { text: string; retry: () => void } | null;
  strategies: Strategy[];
}) {
  const t = useTranslations("report");
  const [verdicts, notes] = [useTranslations("verdicts.audit"), useTranslations("verdicts.notes")];
  const [states, shell] = [useTranslations("states.problem"), useTranslations("shell")];
  const language = useLocale();
  const router = useRouter();
  const { view, report, run, strategies } = props;
  const nameOf = useRunName(strategies);
  const [isOpen, setIsOpen] = useState(false);
  const { line, reasons } = useVerdictTexts(report);

  const [tracker] = useState(() => createTracker(view, `audit-job-${report.id}`));
  useEffect(() => tracker.begin(), [tracker]);
  const job = useSyncExternalStore(tracker.subscribe, tracker.now, tracker.now);
  const isOff = isBusy(job);
  const made = job.state === "ended" ? job.report : null;
  // With other data it is another run, and there is nothing to compare.
  const isChain = job.state !== "idle" && job.isChain;
  useEffect(() => {
    if (made !== null) {
      void cache.invalidateQueries({ queryKey: [view, ...reportKey(report.id)] });
      router.push(reportPath(language, made, isChain ? undefined : report.id));
    }
  }, [made, isChain, router, language, report.id, view]);

  /** It opens below both charts, so one is brought there. */
  function toggleMethod() {
    flushSync(() => setIsOpen(!isOpen));
    if (!isOpen) {
      goTo("method-title");
    }
  }
  const again = () => tracker.audit(report.run_id, report.family_id);
  const repeat = () =>
    tracker.audit(report.run_id, report.family_id, { seed: report.seed, paths: report.config.rounds });

  const name = run === null ? "" : `${run.symbol} ${nameOf(run)}`;
  const needsNote = report.verdict === "NO_EVIDENCE" || report.verdict === "INCONCLUSIVE";
  const buttons = (className: string) => (
    <div className={`flex flex-wrap gap-2 print:hidden ${className}`}>
      <button
        type="button"
        aria-disabled={isOff}
        className={`${SMALL} phone:min-h-11 phone:px-4 aria-disabled:opacity-45`}
        onClick={repeat}
      >
        {t("repeat")}
      </button>
      <button
        type="button"
        className={`${SMALL} phone:min-h-11 phone:px-4`}
        onClick={() => window.print()}
      >
        {t("print")}
      </button>
    </div>
  );
  const note = (className: string) =>
    needsNote && <p className={`text-muted ${className}`}>{notes("no_evidence")}</p>;

  return (
    <Paper>
      <div className="mb-2 empty:hidden print:hidden">
        <OwnerBadge />
      </div>
      <WarningBox
        {...{ report, isOff }}
        meta={props.meta}
        onAgain={again}
        onRerun={run && (() => tracker.start(bodyOfRun(run), true))}
      />
      {props.repeats !== undefined && <Repeated report={report} before={props.repeats} />}
      {job.state !== "idle" && (
        <div className="mb-4 max-w-xl print:hidden">
          <JobMessage job={job} tracker={tracker} runs={[]} strategies={strategies} />
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 pb-4 wide:border-b wide:border-line phone:pb-6">
        <div className="min-w-0">
          <h2
            lang="en"
            translate="no"
            data-verdict={report.verdict}
            className="headline text-headline-verdict-phone whitespace-nowrap wide:text-headline-verdict"
          >
            <span className={HIGHLIGHTS[report.verdict] ?? ""}>{verdicts(`${report.verdict}.headline`)}</span>
          </h2>
          <p className="mt-1.5 wide:text-lead">
            <span className="font-bold">{verdicts(`${report.verdict}.meaning`)}</span>{" "}
            <span className="text-muted">{line}</span>
          </p>
        </div>
        {buttons("phone:hidden")}
      </div>
      <div className="grid split:grid-cols-[minmax(0,1fr)_470px] split:grid-rows-[auto_1fr_auto]">
        <section
          aria-label={t("equity.about", { name })}
          className="min-w-0 pt-4 phone:-mx-6 phone:border-y phone:border-line phone:bg-surface phone:px-6 phone:pb-5 split:border-r split:border-line split:pr-7 print:break-inside-avoid"
        >
          {run !== null ? (
            <EquityChart run={run} name={name} />
          ) : props.runProblem !== null ? (
            <div role="alert">
              <p>{t("settings_problem", { text: props.runProblem.text })}</p>
              <button type="button" className={`${SMALL} mt-2`} onClick={props.runProblem.retry}>
                {states("retry")}
              </button>
            </div>
          ) : (
            <Bone className="h-80 w-full" />
          )}
        </section>
        <section className="min-w-0 pt-6 split:col-start-2 split:row-span-2 split:row-start-1 split:pt-4 split:pb-6 split:pl-7">
          <GatesTitle report={report} />
          <GateTable report={report} />
          <GateRows report={report} />
          <p className="mt-3 phone:hidden">{reasons.join(" ")}</p>
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls="method"
            className={`${LINK} mt-3 print:hidden`}
            onClick={toggleMethod}
          >
            {t(isOpen ? "hide_method" : "see_method")}
          </button>
          {note("mt-3 phone:hidden")}
          {/* The foot of the page has it on a screen. */}
          <p className="mt-3 hidden text-sm text-muted print:block">{shell("disclaimer")}</p>
        </section>
        <section className="min-w-0 pt-6 split:border-r split:border-line split:pr-7 split:pb-6 print:break-inside-avoid">
          <ChanceChart report={report} isBusy={isOff} onAgain={again} />
        </section>
        <section
          id="method"
          aria-labelledby="method-title"
          className={`mt-6 border-t border-line pt-5 split:col-span-2 split:mt-0 print:block ${isOpen ? "" : "hidden"}`}
        >
          <h2 id="method-title" tabIndex={-1} className="mb-3 text-lead font-bold">
            {t("method.title")}
          </h2>
          {run !== null && (
            <div className="mb-5 hidden print:block">
              <RunFacts {...{ run, name }} />
            </div>
          )}
          <Method report={report} run={run} />
        </section>
      </div>
      {note("mt-6 wide:hidden")}
      <p className="mt-4 text-sm text-muted print:hidden">
        {t("at", { time: formatDateTime(report.created_at, language) })}
      </p>
      {buttons("mt-5 wide:hidden")}
    </Paper>
  );
}
