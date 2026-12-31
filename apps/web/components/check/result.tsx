"use client";

import { useTranslations } from "next-intl";
import { Fragment, type ReactNode, useState } from "react";
import { flushSync } from "react-dom";

import {
  answerOf,
  caseOf,
  circled,
  costRows,
  costText,
  digitsToSee,
  dsrText,
  exactCostText,
  kindOf,
  missedTests,
  REQUIRED_DSR,
  shareText,
  showOf,
  unitOf,
} from "../../lib/check/result";
import type { Result } from "../../lib/check/store";
import { formatNumber } from "../../lib/format";
import { goTo, LINK, SMALL } from "../backtest/parts";
import { ResultChart } from "./chart";
import { Method } from "./method";
import { useMessageTexts } from "./texts";

const HIGHLIGHTS: Partial<Record<Result["verdict"], string>> = {
  NO_EVIDENCE: "highlight-luck",
  EVIDENCE_FOUND: "highlight-real",
};

const Part = (props: { name: string; title: string; children: ReactNode }) => (
  <section data-part={props.name} className="grid gap-1.5">
    <h2 className="font-bold">{props.title}</h2>
    {props.children}
  </section>
);

function useGot(result: Result): string {
  const t = useTranslations("check.result.got");
  const show = showOf(result);
  const kind = kindOf(result);
  const { total } = result.concentration;
  return t(result.format, {
    kind,
    total: kind === "gain" ? show.signed(total) : show.size(total),
    count: result.n_trades ?? result.n_days,
  });
}

/** What was found, in one sentence. */
function useLine(result: Result): string {
  const t = useTranslations("check.result.line");
  const texts = useMessageTexts();
  const got = useGot(result);
  const now = caseOf(result);
  return now === "unknown"
    ? ((result.reasons[0] && texts.reason(result.reasons[0])?.what) ?? "")
    : t(now, { got, n: result.n_tried });
}

/** The two tests decide. The band only shows how much luck can do (spec 07, section 10.6). */
function Why({ result, children }: { result: Result; children: ReactNode }) {
  const t = useTranslations("check.result.why");
  const texts = useMessageTexts();
  const { luck, n_tried } = result;
  const now = caseOf(result);
  const missed = missedTests(result);
  const share = luck.share_as_good == null ? null : shareText(luck.share_as_good);
  const dsr = luck.dsr == null ? null : { dsr: dsrText(luck.dsr), required: String(REQUIRED_DSR) };
  const tests =
    now === "found"
      ? dsr === null ? [] : [t("both", dsr)]
      : [...(missed.dsr && dsr !== null ? [t("dsr", dsr)] : []), ...(missed.interval ? [t("interval")] : [])];
  return (
    <Part name="why" title={t(result.verdict)}>
      {now === "unknown" ? (
        result.reasons.map((message) => {
          const reason = texts.reason(message);
          return (
            reason !== null && (
              <p key={message.key}>
                {reason.what} {reason.meaning} {reason.required}
              </p>
            )
          );
        })
      ) : (
        <p>
          {t(now)}{" "}
          {(now === "in" || now === "below") &&
            share !== null &&
            t("share", { share: share.key === "about" ? t("about", { share: share.share }) : t(share.key) })}
        </p>
      )}
      {luck.band == null ? (
        <p>{t("no_band")}</p>
      ) : (
        <p className="text-muted">
          {t("band", { used: luck.band.n_tried_used })}
          {luck.band.notes.map((note) => ` ${texts.text(note)}`)}
          {luck.band.n_tried_used !== n_tried && ` ${t("real_tries", { n: n_tried })}`}
        </p>
      )}
      <p className="text-muted">
        {tests.slice(0, -1).map((test) => (
          <span key={test} className="block">
            {test}
          </span>
        ))}
        {tests.at(-1)}{" "}
        {children}
      </p>
    </Part>
  );
}

/** Stands for the number in bold: the texts have no tags. */
const MARK = "\uE000";

function Best({ result }: { result: Result }) {
  const t = useTranslations("check.result.best");
  const { removed, total, remaining, message } = result.concentration;
  const show = showOf(result);
  const unit = unitOf(result);
  const shown = circled(result).length;
  const answer = answerOf(message);
  return (
    <Part name="best" title={t("title", { removed, unit })}>
      <p>
        {answer === "no_profit"
          ? t("no_profit")
          : t(answer === "spread" ? "spread" : "concentrated", {
              total: show.signed(total),
              remaining: MARK,
              unit,
              removed,
              size: removed > 3 ? "many" : "few",
            })
              .split(MARK)
              .map((text, at) => (
                <Fragment key={at}>
                  {at > 0 && <b>{show.signed(remaining)}</b>}
                  {text}
                </Fragment>
              ))}
      </p>
      {answer !== "no_profit" && shown > 0 && removed > shown && <p className="text-muted">{t("circles", { removed, shown })}</p>}
    </Part>
  );
}

function Costs({ result }: { result: Result }) {
  const t = useTranslations("check.result.costs");
  const show = showOf(result);
  const { extra_cost_bps: own, message, added } = result.costs;
  const answer = answerOf(message);
  const row = (key: string, cost: string, profit: string, isFirst = false) => (
    <tr key={key} className="border-b border-line-soft last:border-0">
      <th scope="row" className="py-1 text-left font-normal">
        {cost}
      </th>
      <td className={`py-1 pl-2 text-right ${isFirst ? "font-bold" : ""}`}>{profit}</td>
    </tr>
  );
  return (
    <Part name="costs" title={t("title")}>
      {answer === "not_enough_data" && <p>{t("not_enough_data")}</p>}
      {answer === "no_profit" && <p>{t("no_profit")}</p>}
      {added.length > 0 && (
        <table className="w-full">
          <thead className="text-sm text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1.5 text-left font-normal">
                {t("added")}
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right font-normal whitespace-nowrap">
                {t("left", { kind: kindOf(result) })}
              </th>
            </tr>
          </thead>
          <tbody>
            {row("none", t("none"), show.signed(result.concentration.total), true)}
            {costRows(result).map(({ cost, profit }) =>
              profit === null
                ? row("even", t("about", { cost: costText(cost) }), t("gone"))
                : row(String(cost), costText(cost), show.signed(profit)),
            )}
          </tbody>
        </table>
      )}
      {own !== null && own > 0 && (
        <p className="text-sm text-muted">{t("included", { cost: exactCostText(own) })}</p>
      )}
    </Part>
  );
}

function Drawdown({ result }: { result: Result }) {
  const t = useTranslations("check.result.drawdown");
  const { actual, simulated_95: worst } = result.drawdown;
  const percent = (value: number) => formatNumber(value, digitsToSee(value * 100, 1), { style: "percent" });
  return (
    <Part name="drawdown" title={t("title")}>
      <p>
        {actual === 0 ? t("never") : t("actual", { actual: percent(actual) })}{" "}
        {worst == null ? t("unknown") : t("simulated", { rounds: result.rounds, worst: percent(worst) })}{" "}
        {t(result.format === "trades" ? "closed" : "daily")}
      </p>
    </Part>
  );
}

export function ResultStep(props: { result: Result; name: string; onOther: () => void }) {
  const { result, name } = props;
  const t = useTranslations("check.result");
  const send = useTranslations("check.send");
  const [verdicts, notes] = [useTranslations("tradecheck.verdicts"), useTranslations("verdicts.notes")];
  const texts = useMessageTexts();
  const line = useLine(result);
  const [hasMethod, setHasMethod] = useState(false);
  const [hasLimits, setHasLimits] = useState(false);

  /** It opens below the charts, so one is brought there. */
  function toggleMethod() {
    flushSync(() => setHasMethod(!hasMethod));
    if (!hasMethod) {
      goTo("method-title");
    }
  }
  const other = (className: string) => (
    <button type="button" className={`${SMALL} phone:min-h-11 phone:px-4 ${className}`} onClick={props.onOther}>
      {send("other")}
    </button>
  );
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 pb-4 wide:border-b wide:border-line phone:pb-6">
        <div className="min-w-0">
          <h2
            lang="en"
            translate="no"
            data-verdict={result.verdict}
            className="headline text-headline-verdict-phone whitespace-nowrap wide:text-headline-verdict"
          >
            <span className={HIGHLIGHTS[result.verdict] ?? ""}>{verdicts(`${result.verdict}.headline`)}</span>
          </h2>
          <p data-line-text className="mt-1.5 wide:text-lead">
            <span className="font-bold">{verdicts(`${result.verdict}.meaning`)}</span>{" "}
            <span className="text-muted">{line}</span>
          </p>
        </div>
        {other("phone:hidden")}
      </div>
      <div className="grid phone:**:scroll-mb-20 split:grid-cols-[minmax(0,1fr)_348px]">
        <section
          aria-label={t("heading")}
          className="min-w-0 pt-4 phone:-mx-6 phone:border-y phone:border-line phone:bg-surface phone:px-6 phone:pb-5 split:border-r split:border-line split:pr-7 split:pb-6"
        >
          <ResultChart result={result} name={name} />
        </section>
        <div className="grid min-w-0 content-start gap-5 pt-6 split:pt-4 split:pb-6 split:pl-7">
          <Why result={result}>
            <button
              type="button"
              aria-expanded={hasMethod}
              aria-controls="method"
              className={LINK}
              onClick={toggleMethod}
            >
              {t(hasMethod ? "method.hide" : "method.see")}
            </button>
          </Why>
          <Best result={result} />
          <Costs result={result} />
          <Drawdown result={result} />
          {result.verdict !== "EVIDENCE_FOUND" && <p className="text-muted">{notes("no_evidence")}</p>}
          <div>
            <p className="text-muted">
              {t("limits.short")}{" "}
              <button
                type="button"
                aria-expanded={hasLimits}
                aria-controls="limits"
                className={`${LINK} whitespace-nowrap`}
                onClick={() => setHasLimits(!hasLimits)}
              >
                {t(hasLimits ? "limits.hide" : "limits.see")}
              </button>
            </p>
            <ul id="limits" hidden={!hasLimits} className="mt-2 list-disc pl-5 [&>li]:mb-1.5">
              {result.limitations.map((limitation) => (
                <li key={limitation.key}>{texts.text(limitation)}</li>
              ))}
            </ul>
          </div>
        </div>
        <section
          id="method"
          aria-labelledby="method-title"
          hidden={!hasMethod}
          className="mt-6 border-t border-line pt-5 split:col-span-2 split:mt-0"
        >
          <h2 id="method-title" tabIndex={-1} className="mb-3 text-lead font-bold">
            {t("method.title")}
          </h2>
          <Method result={result} />
        </section>
      </div>
      {other("mt-6 wide:hidden")}
    </>
  );
}
