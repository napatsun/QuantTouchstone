"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import { useAnswer } from "../../lib/api/use-answer";
import { formatDate, formatExact } from "../../lib/format";
import {
  decide,
  isSame,
  KEY,
  type Outcome,
  reload,
  type Said,
  type Seen,
  seenOf,
  type ShareCount,
} from "../../lib/status/approvals";
import { Answer, useProblemText } from "../states";
import { Command } from "./command";
import { Words } from "./texts";

const SHAPE =
  "inline-flex min-h-12 items-center justify-center rounded-field px-5 font-bold max-md:grow max-md:basis-0 md:min-h-11.5 md:min-w-30 aria-disabled:cursor-not-allowed! aria-disabled:opacity-45";
const SOLID = `${SHAPE} bg-primary text-on-primary`;
const OPEN = `${SHAPE} border border-control bg-surface hover:text-link`;

/** What the owner does with one company. Every company has its own. */
type Work = {
  seen: Seen | null;
  sending: "approve" | "revoke" | "reload" | null;
  said: Said | null;
  isUnknown: boolean;
};
const IDLE: Work = { seen: null, sending: null, said: null, isUnknown: false };

/** After these it is known that nothing changed, and after those that something did. */
const UNSENT: Said["kind"][] = ["not_sent", "rate_limited"];
const SAVED: Said["kind"][] = ["approved", "revoked", "approved_gone", "revoked_gone", "saved_not_loaded"];

function useSaid(): (said: Said, symbol: string) => string {
  const t = useTranslations("status.shares.messages");
  const problemText = useProblemText();
  return (said, symbol) => {
    switch (said.kind) {
      case "approved":
        return t("approved", { symbol, use: formatExact(said.use) });
      case "rate_limited":
        return t("rate_limited", { seconds: said.seconds });
      case "other":
        return t("other", { symbol, text: problemText(said.problem) });
      default:
        return t(said.kind, { symbol });
    }
  };
}

/** The list, for whoever needs it. It is asked for once. */
export const useShares = () => useAnswer(KEY, (api, signal) => api.GET("/api/v1/share-approvals", { signal }));

/** Share counts that wait for the owner. It asks for itself, so its problems stay its own. */
export function Approvals(props: {
  /** An update is going on, and until it ends nothing can be decided. */
  isLocked: boolean;
  /** Under the list, about what is decided and not used yet. */
  note: ReactNode;
  onDecision: (wasSaved: boolean) => void;
}) {
  const { isLocked, onDecision } = props;
  const lock = useId();
  const t = useTranslations("status.shares");
  const saidText = useSaid();
  const answer = useShares();
  const [works, setWorks] = useState<Record<string, Work>>({});
  const [spoken, setSpoken] = useState("");
  const busy = useRef(new Set<string>());
  const isThere = useRef(true);
  useEffect(() => {
    isThere.current = true;
    return () => void (isThere.current = false);
  }, []);
  const change = useCallback(
    (symbol: string, changes: Partial<Work>) =>
      setWorks((all) => ({ ...all, [symbol]: { ...(all[symbol] ?? IDLE), ...changes } })),
    [],
  );

  const items = answer.state === "ready" ? answer.data.data.items : null;
  // Numbers under the button "confirm" never change: what was seen is closed once the list says else.
  const outdated = Object.entries(works).filter(
    ([symbol, { seen, sending }]) =>
      items !== null && seen !== null && sending === null &&
      !isSame(seen, items.find((item) => item.symbol === symbol)),
  );
  if (outdated.length > 0) {
    const closed = outdated.map(([symbol]) => {
      const isGone = !items!.some((item) => item.symbol === symbol);
      return [symbol, { ...IDLE, said: { kind: isGone ? "gone" : "changed" } }] as const;
    });
    setWorks({ ...works, ...Object.fromEntries(closed) });
    setSpoken(closed.map(([symbol, { said }]) => saidText(said as Said, symbol)).join(" "));
  }

  /** One request at a time for a company. A second press does nothing. */
  async function work(symbol: string, sending: Work["sending"], act: () => Promise<Outcome | null>) {
    if (busy.current.has(symbol)) {
      return;
    }
    busy.current.add(symbol);
    change(symbol, { sending, said: null });
    setSpoken("");
    const outcome = await act();
    busy.current.delete(symbol);
    if (!isThere.current) {
      return;
    }
    if (outcome === null) {
      change(symbol, IDLE);
      return;
    }
    const { said, isUnknown, staysOpen } = outcome;
    if (sending !== "reload" && !UNSENT.includes(said.kind)) {
      onDecision(SAVED.includes(said.kind));
    }
    change(symbol, { sending: null, said, isUnknown, ...(staysOpen ? {} : { seen: null }) });
    setSpoken(saidText(said, symbol));
  }
  const again = (symbol: string, said: Said | null) =>
    work(symbol, "reload", async () => {
      try {
        await reload();
        return null;
      } catch {
        return { said: said ?? { kind: "unsure" }, isUnknown: true, staysOpen: false };
      }
    });

  let content: ReactNode = null;
  if (items !== null) {
    const names = new Set(items.map(({ symbol }) => symbol));
    const gone = Object.entries(works).filter(([symbol, { said }]) => said !== null && !names.has(symbol));
    const isWaiting = items.some(({ status }) => status === "waiting");
    content = items.length + gone.length > 0 && (
      <>
        <h2 className="text-base font-bold">{t(isWaiting ? "waiting" : "approved_title")}</h2>
        {items.map((item) => {
          const { symbol, accession } = item;
          const own = works[symbol] ?? IDLE;
          return (
            <Card
              key={symbol}
              item={item}
              work={own}
              lock={isLocked ? lock : undefined}
              open={() => {
                setSpoken("");
                change(symbol, { ...IDLE, seen: seenOf(item) });
              }}
              close={() => change(symbol, IDLE)}
              approve={(seen) => void work(symbol, "approve", () => decide({ do: "approve", symbol, seen }))}
              revoke={() => void work(symbol, "revoke", () => decide({ do: "revoke", symbol, accession }))}
              reload={() => void again(symbol, own.said)}
            />
          );
        })}
        {gone.map(([symbol, { said }]) => (
          <p key={symbol} className="border-l-3 border-warn py-0.5 pl-3 not-first:mt-3">
            <Words>{saidText(said!, symbol)}</Words>
          </p>
        ))}
        {items.length > 0 && (
          <>
            {/* It always has its room, so that nothing moves when an update begins or ends. */}
            <p id={lock} className={`mt-1 text-sm text-muted ${isLocked ? "" : "invisible"}`}>
              <Words>{t("locked")}</Words>
            </p>
            {props.note}
          </>
        )}
      </>
    );
  } else if (answer.state === "loading") {
    // Mostly nothing waits, so there is no headline and no room for it yet.
    content = <p className="text-sm text-muted">{t("messages.reloading")}</p>;
  } else if (answer.state !== "expired" && answer.state !== "login") {
    // The page around it says the other two for everything.
    content = (
      <>
        <h2 className="mb-2 text-base font-bold">{t("problem_title")}</h2>
        <Answer of={answer} skeleton={null}>
          {() => null}
        </Answer>
      </>
    );
  }
  return (
    <>
      <p role="status" className="sr-only">
        {spoken}
      </p>
      {content && <section className="mt-6 max-w-[640px] md:mt-7">{content}</section>}
    </>
  );
}

function Card(props: {
  item: ShareCount;
  work: Work;
  /** The id of the reason why nothing can be decided now. */
  lock: string | undefined;
  open: () => void;
  close: () => void;
  approve: (seen: Seen) => void;
  revoke: () => void;
  reload: () => void;
}) {
  const t = useTranslations("status.shares");
  const saidText = useSaid();
  const { item, work } = props;
  const { symbol } = item;
  const { seen, sending, said, isUnknown } = work;
  const title = useRef<HTMLHeadingElement>(null);
  const isUsed = useRef(false);
  const stage = isUnknown ? "unknown" : seen !== null ? "confirm" : item.status;

  // To the new step, but only for somebody who did something here and did not go elsewhere since.
  const before = useRef(stage + String(item.automatic_stopped));
  useEffect(() => {
    const now = stage + String(item.automatic_stopped);
    if (before.current === now) {
      return;
    }
    before.current = now;
    const { activeElement: active } = document;
    const isHere = active === null || active === document.body || title.current?.parentElement?.contains(active);
    if (isUsed.current && isHere) {
      title.current?.focus();
    }
  }, [stage, item.automatic_stopped]);

  const press = (act: () => void) => () => {
    isUsed.current = true;
    if (sending === null) {
      act();
    }
  };
  const isBusy = sending !== null || undefined;
  const decides = (act: () => void) => ({
    "aria-disabled": isBusy || props.lock !== undefined || undefined,
    "aria-describedby": props.lock,
    onClick: press(() => props.lock === undefined && act()),
  });
  const ofSymbol = (
    <>
      {" "}
      <span className="sr-only">{t("of", { symbol })}</span>
    </>
  );
  const isApproved = item.status === "approved" && item.approval !== null;

  let heading = t("title", { symbol });
  let body: ReactNode;
  let buttons: ReactNode;
  if (isUnknown) {
    buttons = (
      <button type="button" aria-disabled={isBusy} onClick={press(props.reload)} className={OPEN}>
        {t(sending === "reload" ? "messages.reloading" : "messages.reload")}
        {ofSymbol}
      </button>
    );
  } else if (seen !== null) {
    heading = t("confirm.title", { symbol });
    body = <Numbers seen={seen} />;
    buttons = (
      <>
        <button type="button" {...decides(() => props.approve(seen))} className={SOLID}>
          {t(sending === "approve" ? "confirm.sending" : "confirm.yes")}
          {ofSymbol}
        </button>
        <button type="button" aria-disabled={isBusy} onClick={press(props.close)} className={OPEN}>
          {t("confirm.no")}
          {ofSymbol}
        </button>
      </>
    );
  } else if (isApproved) {
    heading = t(item.approval!.decided_by === "owner" ? "approved.title" : "approved.by_system", { symbol });
    body = (
      <p className="text-muted">
        <Words>{t("approved.use", { use: formatExact(item.approval!.use_shares) })}</Words>
      </p>
    );
    buttons = (
      <button type="button" {...decides(props.revoke)} className={OPEN}>
        {t(sending === "revoke" ? "approved.sending" : "approved.revoke")}
        {ofSymbol}
      </button>
    );
  } else {
    body = <First item={item} />;
    buttons = (
      <>
        {seenOf(item) !== null && (
          <button type="button" {...decides(props.open)} className={SOLID}>
            {t("approve")}
            {ofSymbol}
          </button>
        )}
        {item.report_url !== null && (
          <a href={item.report_url} target="_blank" rel="noreferrer" className={OPEN}>
            {t("report")} <span className="sr-only">{t("report_of", { symbol })}</span>
          </a>
        )}
      </>
    );
  }
  return (
    <section className="border-line-soft py-2 not-last:mb-2 not-last:border-b not-last:pb-4">
      <h3 ref={title} tabIndex={-1} className="font-bold wrap-break-word outline-offset-4">
        <Words>{heading}</Words>
      </h3>
      {stage === "waiting" && <p className="text-sm text-muted wrap-break-word">{item.name}</p>}
      {said !== null && (said.kind !== "approved" && said.kind !== "revoked") && (
        <p className="my-2 border-l-3 border-warn py-0.5 pl-3">
          <Words>{saidText(said, symbol)}</Words>
          {said.kind === "other" && said.problem.requestId !== null && <RequestId id={said.problem.requestId} />}
        </p>
      )}
      {body}
      <div className="mt-3 flex flex-wrap gap-2.5 empty:hidden">{buttons}</div>
    </section>
  );
}

function RequestId({ id }: { id: string }) {
  const t = useTranslations("states.problem");
  return <span className="block text-sm break-all text-muted">{t("request_id", { id })}</span>;
}

/** What the report says, and what the web or only the command can do about it. */
function First({ item }: { item: ShareCount }) {
  const t = useTranslations("status.shares");
  const { symbol, left_out_shares: left, proposed_shares: use, current_shares: current } = item;
  return (
    <>
      <div className="text-muted">
        <p><Words>{t("cover", { cover: formatExact(item.cover_shares) })}</Words></p>
        {seenOf(item) !== null && use !== null && (
          <p>
            <Words>
              {left === 0 || left === null
                ? t("proposal_all")
                : t("proposal", { left: formatExact(left), use: formatExact(use) })}
            </Words>
          </p>
        )}
        <p>
          <Words>{current === null ? t("now_empty") : t("now_last", { current: formatExact(current) })}</Words>
        </p>
        {item.report_url === null && <p><Words>{t("no_report")}</Words></p>}
      </div>
      {item.automatic_stopped && <p className="mt-2"><Words>{t("revoked", { symbol })}</Words></p>}
      {!item.can_approve && <Blocked item={item} />}
    </>
  );
}

const WHY = ["NO_PROPOSAL", "PROPOSAL_OUT_OF_RANGE", "UNVESTED_SHARES", "OTHER_DAY", "AFTER_MERGER"];

function Blocked({ item }: { item: ShareCount }) {
  const t = useTranslations("status.shares.blocked");
  const { symbol, command } = item;
  const blanks = [...new Set(command?.match(/(?<= )(N|TEXT|YYYY-MM-DD)(?= |$)/g))];
  return (
    <div className="mt-2">
      <p><Words>{t("text", { symbol })}</Words></p>
      <ul className="list-disc pl-5">
        {item.blocked_by.map((code) => (
          <li key={code}><Words>{WHY.includes(code) ? t(code) : t("other", { code })}</Words></li>
        ))}
      </ul>
      {command !== null && (
        <Command
          label={t("command", { symbol })}
          note={blanks.length > 0 ? t("fill", { blanks: blanks.join(", ") }) : undefined}
        >
          {command}
        </Command>
      )}
    </div>
  );
}

/** Every digit of what will be sent. They are of the moment at which this was opened. */
function Numbers({ seen }: { seen: Seen }) {
  const t = useTranslations("status.shares.confirm");
  const language = useLocale();
  const left = seen.cover_shares - seen.use_shares;
  const line = "flex flex-wrap justify-between gap-x-4 border-b border-line-soft py-1.5";
  return (
    <>
      <dl className="mt-1 max-w-[440px]">
        <div className={line}>
          <dt><Words>{t("cover", { date: formatDate(seen.cover_as_of, language) })}</Words></dt>
          <dd className="ml-auto font-figures">{formatExact(seen.cover_shares)}</dd>
        </div>
        <div className={line}>
          <dt>{t("left")}</dt>
          <dd className="ml-auto font-figures">{left === 0 ? "0" : formatExact(-left)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-4 border-t border-control py-1.5 font-bold">
          <dt>{t("use")}</dt>
          <dd className="ml-auto font-figures">{formatExact(seen.use_shares)}</dd>
        </div>
      </dl>
      <p className="mt-2"><Words>{t("later")}</Words></p>
      <div className="mt-2 text-sm text-muted">
        <p>{t("method")}</p>
        <p lang="en" className="text-text wrap-anywhere">
          {seen.method}
        </p>
        {seen.average_shares !== null && (
          <p className="mt-1.5"><Words>{t("compared", { count: formatExact(seen.average_shares) })}</Words></p>
        )}
      </div>
    </>
  );
}
