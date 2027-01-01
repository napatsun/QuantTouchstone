"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import { inLanguage } from "../../i18n/languages";
import type { components } from "../../lib/api/schema";
import type { Problem } from "../../lib/api/problem";
import type { Run, Strategy } from "../../lib/backtest/form";
import { waitOf } from "../../lib/api/jobs";
import type { Job, Running, Tracker } from "../../lib/backtest/job";
import { countBars } from "../../lib/backtest/runs";
import { formatDate, formatGain, formatShare, formatSignedSharpe } from "../../lib/format";
import { useProblemText } from "../states";
import { LINK, SMALL } from "./parts";
import { useRunName } from "./table";

/** What was counted, and what this run adds in the color of the strategy. */
export function CountBars({ now, more }: { now: number; more: number }) {
  const t = useTranslations("backtest.count");
  const bars = countBars(now, more);
  return (
    <>
      <div aria-hidden className="flex h-8 items-end gap-[clamp(1px,1%,4px)]" data-bars>
        {Array.from({ length: bars.now + bars.more }, (_, place) => (
          <span
            key={place}
            className={`max-w-1.75 min-w-0 flex-1 ${place < bars.now ? "h-4.5 bg-random-50" : "h-7.5 bg-strategy"}`}
          />
        ))}
      </div>
      {bars.each > 1 && <p className="text-sm text-muted">{t("each", { each: bars.each })}</p>}
    </>
  );
}

export function useCountText(): (now: number, more: number) => string {
  const t = useTranslations("backtest.count");
  return (now, more) =>
    more === 0 ? t("none") : more === 1 ? t("one", { number: now + 1 }) : t("many", { more });
}

type Warning = components["schemas"]["WarningItem"];
const DAYS = ["start", "end", "asked_start", "asked_end", "last_start", "last_end"];

/** Every warning of the preview, as a sentence (spec 05, section 2). */
export function Warnings({ warnings, onExternal }: { warnings: Warning[]; onExternal: () => void }) {
  const [t, own] = [useTranslations("runs.warnings"), useTranslations("backtest.warnings")];
  const language = useLocale();
  if (warnings.length === 0) {
    return null;
  }
  const text = ({ code, args }: Warning) => {
    const values = Object.fromEntries(
      Object.entries(args).map(([name, value]) => [
        name,
        DAYS.includes(name) ? formatDate(String(value), language) : value,
      ]),
    );
    return t.has(code as never) ? t(code as never, values as never) : t("other", { code });
  };
  return (
    <section
      id="warnings"
      tabIndex={-1}
      aria-labelledby="warnings-title"
      className="border-l-3 border-warn pl-3"
    >
      <h2 id="warnings-title" className="font-bold text-warn">
        {own("title", { count: warnings.length })}
      </h2>
      <ul className="grid gap-2">
        {warnings.map((warning, place) => (
          <li key={place} className="text-sm">
            {text(warning)}
            {warning.code === "TRIED_IN_OTHER_FAMILY" && (
              <button type="button" className={`${LINK} mt-1 block`} onClick={onExternal}>
                {own("to_external")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Command({ command }: { command: string }) {
  const t = useTranslations("backtest.run");
  const [copied, setCopied] = useState<"no" | "copied" | "copy_failed">("no");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied("copied");
    } catch {
      setCopied("copy_failed");
    }
  }
  return (
    <div className="mt-2 text-text">
      <p>{t("command")}</p>
      <pre
        tabIndex={0}
        className="my-1.5 max-h-32 overflow-auto rounded-field border border-line bg-surface p-2 text-sm whitespace-pre-wrap break-all"
      >
        {command}
      </pre>
      <button type="button" className={SMALL} onClick={() => void copy()}>
        {t("copy")}
      </button>
      <span role="status" className="ml-2 text-muted">
        {copied !== "no" && t(copied)}
      </span>
    </div>
  );
}

const fieldsOf = ({ details }: Problem): string[] =>
  Array.isArray(details.fields)
    ? details.fields.map((one: { problem?: unknown }) => String(one.problem))
    : [];

/** Why the API said no, with what is special about a backtest. */
export function useRefusal(): (problem: Problem) => string {
  const [t, asset] = [useTranslations("backtest.run"), useTranslations("backtest.asset")];
  const problemText = useProblemText();
  return (problem) => {
    const wait = waitOf(problem);
    if (wait !== null) {
      return t("wait", { seconds: Math.ceil(wait / 1000) });
    }
    if (problem.code === "NOT_FOUND") {
      return t("no_family");
    }
    if (problem.code === "CONFLICT" && problem.details.reason === "family_is_hidden") {
      return t("hidden");
    }
    return fieldsOf(problem).includes("has_no_open_price") ? asset("no_open_price") : problemText(problem);
  };
}

export function Refusal({ problem, children }: { problem: Problem; children?: ReactNode }) {
  const states = useTranslations("states.problem");
  const text = useRefusal()(problem);
  const { command } = problem.details;
  return (
    <>
      <p>{text}</p>
      {typeof command === "string" && <Command command={command} />}
      {problem.requestId !== null && problem.status !== null && problem.status >= 500 && (
        <p className="text-sm break-all text-muted">{states("request_id", { id: problem.requestId })}</p>
      )}
      {children}
    </>
  );
}

export const reportPath = (language: Parameters<typeof inLanguage>[0], report: string, repeats?: string) =>
  inLanguage(language, `/lab/audit/${report}`) + (repeats === undefined ? "" : `?repeats=${repeats}`);

/** Which of the two steps it is, and of which run. */
function StepLine({ job, name }: { job: Running; name: string | null }) {
  const t = useTranslations("backtest.run");
  const parts = [
    ...(job.isChain ? [t("step", { step: job.kind === "backtest" ? 1 : 2 })] : []),
    ...(name === null ? [] : [name]),
  ];
  return parts.length === 0 ? null : <p className="text-sm text-muted">{parts.join(" · ")}</p>;
}

type MessageProps = { job: Job; tracker: Tracker; runs: Run[]; strategies: Strategy[] };

/** What happens to the job, or how it ended. It never says that a result is good or bad. */
export function JobMessage(props: MessageProps) {
  const t = useTranslations("backtest.run");
  const { job, tracker } = props;
  const language = useLocale();
  const nameOf = useRunName(props.strategies);
  const [errors, refusal] = [useTranslations("errors"), useRefusal()];
  if (job.state === "idle") {
    return null;
  }

  const isAudit = job.kind === "audit";
  const ofRun = props.runs.find(({ id }) => id === job.run);
  const about = isAudit && ofRun ? t("about", { name: nameOf(ofRun), symbol: ofRun.symbol }) : null;
  /** After an audit that has no result: the backtest is not lost, and it can be audited again. */
  const again = () =>
    isAudit && (
      <>
        <p>{t("kept")}</p>
        <button
          type="button"
          className={`${SMALL} mt-1.5`}
          onClick={() => job.run !== null && tracker.audit(job.run, job.family)}
        >
          {t("again")}
        </button>
      </>
    );

  let content: ReactNode;
  let isBad = false;
  switch (job.state) {
    case "sending":
      content = t(isAudit ? "audit_sending" : "sending");
      break;
    case "watching":
      content = (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="font-bold">
              {job.cancelling === "sent"
                ? t("cancelling")
                : job.status === "queued"
                  ? t("queued")
                  : t(isAudit ? "auditing" : "running", { percent: formatShare(job.progress, 0) })}
            </p>
            <button
              type="button"
              aria-disabled={job.cancelling === "sent"}
              className={SMALL}
              onClick={tracker.cancel}
            >
              {t("cancel")}
            </button>
          </div>
          {job.isChain && <p className="text-sm">{t("stay")}</p>}
          {job.trouble !== null && <p className="text-sm text-warn">{t("trouble")}</p>}
          {typeof job.cancelling === "object" && (
            <p className="text-sm text-loss">{t("cancel_failed", { text: refusal(job.cancelling) })}</p>
          )}
        </>
      );
      break;
    case "unsure":
      content = (
        <>
          <p>
            {t(
              isAudit
                ? job.isPending
                  ? "audit_unsure_pending"
                  : "audit_unsure"
                : job.isPending
                  ? "unsure_pending"
                  : "unsure",
            )}
          </p>
          <button
            type="button"
            aria-disabled={job.isAsking}
            className={`${SMALL} mt-1.5`}
            onClick={tracker.checkNow}
          >
            {t(job.isAsking ? "checking" : "check")}
          </button>
        </>
      );
      break;
    case "checked":
      content = isAudit ? (
        <>
          <p>{t(job.isPending ? "audit_still_pending" : "audit_not_arrived")}</p>
          {again()}
        </>
      ) : (
        t(job.run !== null ? "arrived" : job.isPending ? "still_pending" : "not_arrived")
      );
      break;
    case "refused":
      isBad = true;
      content = (
        <>
          {"command" in job.problem.details ? (
            <Refusal problem={job.problem} />
          ) : (
            <p>{t(isAudit ? "audit_refused" : "refused", { text: refusal(job.problem) })}</p>
          )}
          {again()}
        </>
      );
      break;
    case "ended": {
      const run = ofRun;
      isBad = !["succeeded", "cancelled", "stopped"].includes(job.status);
      if (job.status === "stopped" || job.status === "run_gone") {
        content = t(job.status);
      } else if (isAudit) {
        const key = (job.code ?? "internal").toLowerCase() as "internal";
        content =
          job.status === "succeeded" ? (
            <>
              {t("audited")}{" "}
              {job.report !== null && (
                <Link className={LINK} href={reportPath(language, job.report)}>
                  {t("see")}
                </Link>
              )}
            </>
          ) : (
            <>
              <p>
                {job.status === "failed"
                  ? t("audit_failed", { text: errors(errors.has(key) ? key : "internal") })
                  : t(`audit_${job.status}`)}
              </p>
              {again()}
            </>
          );
      } else if (job.status === "succeeded") {
        const { sharpe, cagr, max_drawdown } = run?.metrics ?? {};
        content = run
          ? t("done", {
              name: nameOf(run),
              symbol: run.symbol,
              sharpe: sharpe == null ? t("no_value") : formatSignedSharpe(sharpe),
              cagr: cagr == null ? t("no_value") : formatGain(cagr),
              drawdown: formatShare(max_drawdown ?? 0),
            })
          : t("done_plain");
      } else if (job.status === "failed") {
        const key = (job.code ?? "internal").toLowerCase() as "internal";
        content = t("failed", {
          text: errors(errors.has(key) ? key : "internal"),
        });
      } else {
        content = t(job.status);
      }
    }
  }
  const canClose = job.state === "ended" || job.state === "refused" || job.state === "checked";
  return (
    <div
      role={isBad ? "alert" : "status"}
      data-job={job.state}
      className={`flex items-start gap-2 border-l-3 pl-3 ${isBad ? "border-loss" : "border-control"}`}
    >
      <div className="min-w-0 grow">
        <StepLine job={job} name={about} />
        {content}
      </div>
      {canClose && (
        <button
          type="button"
          aria-label={t("dismiss")}
          onClick={tracker.dismiss}
          className="relative -mt-0.5 flex size-8 shrink-0 items-center justify-center after:absolute after:-inset-1.5"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
