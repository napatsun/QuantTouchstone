"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { Problem } from "../../lib/api/problem";
import { formatDate, formatPrice, formatShare } from "../../lib/format";
import type { Done, Store, Trouble, Work } from "../../lib/simulation/store";
import { SMALL } from "../backtest/parts";
import { useProblemText } from "../states";

/** Whose result it is, in the words of the settings. */
export function useWhich(): (done: Done) => string {
  const t = useTranslations("simulation.which");
  return ({ asset: { symbol }, result: { target_price: target, horizon_days: days } }) =>
    target === null ? t("plain", { symbol, days }) : t("target", { symbol, target: formatPrice(target), days });
}

export const isBusy = ({ state }: Work): boolean => state !== "idle" && state !== "stopped";

export function useWorkText(): (work: Work) => string | null {
  const t = useTranslations("simulation.work");
  return (work) => {
    switch (work.state) {
      case "idle":
      case "stopped":
        return null;
      case "running":
        return work.trouble === null ? t("running", { percent: formatShare(work.progress, 0) }) : t("trouble");
      case "queued":
      case "resuming":
        return t(work.trouble === null ? work.state : "trouble");
      default:
        return t(work.state);
    }
  };
}

function useTroubleText(): (trouble: Trouble, symbol: string) => string {
  const t = useTranslations("simulation.work");
  const problemText = useProblemText();
  return (trouble, symbol) => {
    if (trouble.kind !== "refused" && trouble.kind !== "failed") {
      return t(trouble.kind);
    }
    const { code, details } = trouble.problem;
    if (code === "RATE_LIMITED") {
      return t("rate_limited");
    }
    let text = problemText(trouble.problem);
    if (code === "INSUFFICIENT_DATA" && typeof details.days === "number" && typeof details.days_required === "number") {
      text = `${symbol}: ${t("too_short", { days: details.days, required: details.days_required })}`;
    } else if (code === "RF_REQUIRED" && typeof details.currency === "string") {
      text = t("no_rate", { currency: details.currency });
    }
    return t(trouble.kind, { text });
  };
}

/** Full seconds until then. */
function useSecondsTo(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const left = until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
  const isRunning = left > 0;
  useEffect(() => {
    if (isRunning) {
      const timer = setInterval(() => setNow(Date.now()), 250);
      return () => clearInterval(timer);
    }
  }, [isRunning]);
  return left;
}

/** Simulates the same again. After a 429 it opens when the time is over, and nothing is sent by itself. */
export function Again({ store, until = null }: { store: Store; until?: number | null }) {
  const t = useTranslations("simulation.work");
  const seconds = useSecondsTo(until);
  const isClosed = seconds > 0;
  return (
    <button
      type="button"
      aria-disabled={isClosed || undefined}
      onClick={() => isClosed || store.again()}
      className={`${SMALL} font-bold aria-disabled:cursor-default! aria-disabled:text-muted`}
    >
      {isClosed ? t("again_in", { seconds }) : t("again")}
    </button>
  );
}

export const Note = (props: { kind: "loss" | "warn"; role?: "alert"; button?: ReactNode; children: ReactNode }) => (
  <div
    className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-l-3 py-0.5 pl-3 ${props.kind === "loss" ? "border-loss" : "border-warn"}`}
  >
    <div role={props.role} className="min-w-0 basis-60 grow">
      {props.children}
    </div>
    {props.button}
  </div>
);

/** Why there is no result for the settings. The last result stays, and this says whose it is. */
export function Stopped(props: {
  trouble: Trouble;
  symbol: string;
  old: Done | null;
  store: Store;
  canAgain: boolean;
}) {
  const t = useTranslations("simulation.work");
  const { trouble, old, store } = props;
  const text = useTroubleText()(trouble, props.symbol);
  const which = useWhich();
  const requestId =
    trouble.kind === "refused" || trouble.kind === "failed" ? trouble.problem.requestId : null;
  const states = useTranslations("states.problem");
  const isFinal =
    trouble.kind === "no_price" ||
    (trouble.kind === "refused" && trouble.problem instanceof Problem && trouble.problem.code === "INSUFFICIENT_DATA");
  return (
    <Note
      kind="loss"
      role="alert"
      button={
        props.canAgain && !isFinal ? (
          <Again store={store} until={trouble.kind === "refused" ? trouble.until : null} />
        ) : undefined
      }
    >
      <p>{text}</p>
      {old !== null && <p className="text-muted">{t("old", { which: which(old) })}</p>}
      {requestId !== null && trouble.kind === "failed" && (
        <p className="text-sm break-all text-muted">{states("request_id", { id: requestId })}</p>
      )}
    </Note>
  );
}

export function Newer({ from, to, store }: { from: string; to: string; store: Store }) {
  const t = useTranslations("simulation.work");
  const language = useLocale();
  return (
    <Note kind="warn" button={<Again store={store} />}>
      <p>{t("newer", { from: formatDate(from, language), to: formatDate(to, language) })}</p>
    </Note>
  );
}
