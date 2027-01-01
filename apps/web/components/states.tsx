"use client";

import { Clock, LogOut, Server, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { Meta } from "../lib/api/client";
import type { Problem } from "../lib/api/problem";
import type { Answer as AnswerOf } from "../lib/api/use-answer";
import { formatDate } from "../lib/format";
import { Button } from "./button";

/** One grey block of a skeleton. Give it the size of what comes. */
export const Bone = ({ className }: { className: string }) => (
  <div className={`animate-pulse rounded-control bg-line-soft ${className}`} />
);

export function Loading({ children }: { children: ReactNode }) {
  const t = useTranslations("states");
  return (
    <div role="status">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

function Box(props: {
  icon?: ReactNode;
  role?: "status" | "alert";
  title: string;
  text: ReactNode;
  buttons?: ReactNode;
}) {
  return (
    <div role={props.role} className="flex max-w-2xl gap-4 rounded-card border border-line bg-surface p-5">
      {props.icon}
      <div className="min-w-0 grow">
        <p className="text-lg font-bold">{props.title}</p>
        <div className="mt-1 text-muted">{props.text}</div>
        {props.buttons !== undefined && <div className="mt-4 flex flex-wrap gap-2">{props.buttons}</div>}
      </div>
    </div>
  );
}
const ICON = "mt-1 size-5 shrink-0";

/** Only in `hosted`. The page goes on by itself. */
export function Waking() {
  const t = useTranslations("states.waking");
  return (
    <Box
      role="status"
      icon={<Server aria-hidden className={`${ICON} animate-pulse text-link`} />}
      title={t("title")}
      text={t("text")}
    />
  );
}

/** How to start, with one button if a button can help. */
export const Empty = (props: { title: string; text: string; button?: ReactNode }) => (
  <Box title={props.title} text={props.text} buttons={props.button} />
);

export function Expired({ signIn, toDemo }: { signIn: () => void; toDemo: () => void }) {
  const [t, login] = [useTranslations("states.expired"), useTranslations("login")];
  return (
    <Box
      role="alert"
      icon={<LogOut aria-hidden className={`${ICON} text-warn`} />}
      title={t("title")}
      text={t("text")}
      buttons={
        <>
          <Button kind="work" onClick={signIn}>
            {login("short")}
          </Button>
          <Button kind="other" onClick={toDemo}>
            {t("to_demo")}
          </Button>
        </>
      }
    />
  );
}

function Failed(props: { title: string; text: string; requestId?: string | null; retry?: () => void }) {
  const t = useTranslations("states.problem");
  return (
    <Box
      role="alert"
      icon={<TriangleAlert aria-hidden className={`${ICON} text-loss`} />}
      title={props.title}
      text={
        <>
          <p>{props.text}</p>
          {props.requestId != null && (
            <p className="mt-2 text-sm break-all">{t("request_id", { id: props.requestId })}</p>
          )}
        </>
      }
      buttons={
        props.retry && (
          <Button kind="work" onClick={props.retry}>
            {t("retry")}
          </Button>
        )
      }
    />
  );
}

/** What happened and what to do. A code that this page does not know gets the text for all others. */
export function useProblemText(): (problem: Problem) => string {
  const [t, errors] = [useTranslations("states.problem"), useTranslations("errors")];
  return ({ reason, code }) => {
    if (reason !== "answer") {
      return t(reason);
    }
    const key = code?.toLowerCase() as Parameters<typeof errors>[0] | undefined;
    return key !== undefined && errors.has(key) ? errors(key) : t("unknown");
  };
}

/** There is never a button to send a change again that may have arrived. */
export function ProblemMessage({ problem, retry }: { problem: Problem; retry?: () => void }) {
  const [t, errors] = [useTranslations("states.problem"), useTranslations("errors")];
  const text = useProblemText()(problem);
  const isKnown =
    problem.code !== null && errors.has(problem.code.toLowerCase() as Parameters<typeof errors>[0]);
  const canRetry = problem.reason !== "unsure" && (problem.canRetry || !isKnown);
  return (
    <Failed
      title={t(problem.reason === "answer" ? "title" : "no_answer_title")}
      text={text}
      requestId={problem.requestId}
      retry={canRetry ? retry : undefined}
    />
  );
}

/** Over data that is older than it should be. The data itself stays (spec 05, section 2). */
export function Stale({ meta }: { meta: Meta }) {
  const t = useTranslations("states.stale");
  const language = useLocale();
  if (meta.freshness !== "stale") {
    return null;
  }
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-warn">
      <span className="inline-flex items-center gap-1.5 rounded-control border border-warn px-2 text-sm font-bold">
        <Clock aria-hidden className="size-4" />
        {t("badge")}
      </span>
      {meta.as_of === null ? t("text_without_date") : t("text", { date: formatDate(meta.as_of, language) })}
    </p>
  );
}

/** Over a list from which something is missing. */
export function Partial({ shown, total }: { shown: number; total: number }) {
  const t = useTranslations("states");
  return shown < total ? (
    <p className="mb-4 text-warn">{t("partial", { shown, total, missing: total - shown })}</p>
  ) : null;
}

/** For a value that is empty: the reason, for the mouse and for a screen reader. */
export const NoValue = ({ why }: { why: string }) => (
  <span title={why}>
    <span aria-hidden>–</span>
    <span className="sr-only">{why}</span>
  </span>
);

/** Every state of spec 09, section 7, around the data of one answer of the API. */
export function Answer<T extends { meta: Meta }>(props: {
  of: AnswerOf<T>;
  /** Blocks with the size of the real thing, made of `Bone`. */
  skeleton: ReactNode;
  empty?: { is: (answer: T) => boolean; show: ReactNode };
  children: (answer: T) => ReactNode;
}) {
  const t = useTranslations("login.status");
  const problem = useTranslations("states.problem");
  const { of: answer } = props;
  switch (answer.state) {
    case "loading":
      return <Loading>{props.skeleton}</Loading>;
    case "waking":
      return <Waking />;
    case "expired":
      return <Expired signIn={answer.signIn} toDemo={answer.toDemo} />;
    case "login":
      return <Failed title={problem("title")} text={t(answer.status)} retry={answer.retry} />;
    case "problem":
      return <ProblemMessage problem={answer.problem} retry={answer.retry} />;
    case "ready":
      return (
        <>
          <Stale meta={answer.data.meta} />
          {props.empty?.is(answer.data) ? props.empty.show : props.children(answer.data)}
        </>
      );
  }
}
