"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { isHosted, isWaking, onWaking } from "../../lib/api/server";
import { useView } from "../../lib/api/view";
import { type Column, columnIssues, COLUMNS, FORMATS, mustUseFlow, OPTIONAL } from "../../lib/check/columns";
import { goTo as goToStep } from "../../lib/check/history";
import {
  type Blocker,
  blockers,
  type Chosen,
  type Sender,
  type Sending,
  valuesOf,
  type Work,
  work,
} from "../../lib/check/store";
import type { Field } from "../../lib/check/values";
import { session } from "../../lib/login/session";
import { FIELD, goTo, HINT, LINK, RUN, SMALL, useWidth } from "../backtest/parts";
import { Choices } from "../choice";
import { useProblemText } from "../states";
import { FileButton, shortName, useFileProblem } from "./pick";

const fieldId = (field: string) => `check-${field}`;
const short = (text: string, most = 40) => {
  const letters = Array.from(text.slice(0, 2 * most + 2));
  return letters.length > most ? `${letters.slice(0, most).join("")}…` : text;
};

/** A column that is needed, the one of the file for it, and what its first row has. */
function ColumnRow({ column, file, now }: { column: Column; file: Chosen; now: Work }) {
  const t = useTranslations("check.columns");
  const id = fieldId(column);
  const value = now.mapping[column] ?? "";
  const issue = columnIssues(file.header, now.format!, now.mapping)[column];
  const first = value === "" ? "" : (file.first[file.header.indexOf(value)] ?? "");
  const isOptional = column === OPTIONAL;
  const isFlow = isOptional && mustUseFlow(file.header);
  const names = [...new Set(file.header)].filter((name) => name !== "");
  const hasNote = issue !== undefined || isFlow;
  const firstCell = (className: string) => (
    <span className={`min-w-0 truncate text-muted ${className}`}>{short(first)}</span>
  );
  return (
    <div className="border-line-soft phone:border-b wide:py-1">
      <div className="relative items-center has-focus-visible:outline-link phone:flex phone:min-h-12.5 phone:gap-3 phone:has-focus-visible:outline-2 wide:grid wide:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(0,2.5fr)] wide:gap-4">
        <label htmlFor={id} className="phone:shrink-0 phone:text-muted">
          {t(`names.${column}`)}
          {isOptional && <span className="text-sm text-muted max-[359px]:block"> ({t("optional")})</span>}
        </label>
        {/* On a phone the select lies unseen over the whole row. */}
        <span aria-hidden className="flex min-w-0 grow items-center justify-end gap-2.5 wide:hidden">
          {firstCell("text-sm")}
          <span className={`max-w-[60%] truncate font-bold ${issue === undefined ? "" : "text-loss"}`}>
            {value === "" ? t(isOptional ? "none" : "choose") : value}
          </span>
          <ChevronDown className="size-4.5 shrink-0 text-muted" />
        </span>
        <select
          id={id}
          value={value}
          aria-invalid={issue === undefined ? undefined : true}
          aria-describedby={hasNote ? `${id}-note` : undefined}
          onChange={(event) => work.setColumn(column, event.target.value)}
          className={`${FIELD} phone:absolute phone:inset-0 phone:cursor-pointer phone:opacity-0`}
        >
          {(value === "" || (isOptional && !isFlow)) && (
            <option value="">{t(isOptional ? "none" : "choose")}</option>
          )}
          {names.map((name) => (
            <option key={name} value={name}>
              {short(name)}
            </option>
          ))}
        </select>
        {firstCell("text-right phone:hidden")}
      </div>
      {hasNote && (
        <p
          id={`${id}-note`}
          className={`pb-2 text-sm wide:mt-1 wide:ml-[calc(26.6%+0.5rem)] ${issue === undefined ? "text-muted" : "text-loss"}`}
        >
          {issue === undefined ? t("flow") : t(`issues.${issue}`)}
        </p>
      )}
    </div>
  );
}

function ValueField(props: { field: Field; hint?: string; problem?: string; value: string }) {
  const t = useTranslations("check.values");
  const { field, hint, problem } = props;
  const id = fieldId(field);
  return (
    <div className="phone:border-b phone:border-line-soft phone:py-2">
      <div className="phone:flex phone:items-center phone:justify-between phone:gap-4">
        <label htmlFor={id} className="phone:min-w-0 phone:text-muted wide:mb-1.5 wide:block wide:font-bold">
          {t(field)}
        </label>
        <input
          id={id}
          value={props.value}
          inputMode={field === "tried" ? "numeric" : "decimal"}
          autoComplete="off"
          aria-invalid={problem === undefined ? undefined : true}
          aria-describedby={hint === undefined && problem === undefined ? undefined : `${id}-note`}
          onChange={(event) => work.setValue(field, event.target.value)}
          className={`${FIELD} phone:w-32 phone:shrink-0 phone:text-right phone:font-bold`}
        />
      </div>
      {(problem ?? hint) !== undefined && (
        <p id={`${id}-note`} className={problem === undefined ? HINT : "mt-1 text-sm text-loss"}>
          {problem ?? hint}
        </p>
      )}
    </div>
  );
}

/** Every problem that the API found, with its place and what to do. */
function Invalid({ sending, now }: { sending: Extract<Sending, { state: "invalid" }>; now: Work }) {
  const t = useTranslations("check.invalid");
  const [names, texts] = [useTranslations("check.columns.names"), useTranslations("tradecheck.problems")];
  const title = useRef<HTMLHeadingElement>(null);
  const { problems, count } = sending;
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "center" });
  }, [sending]);
  const columnText = (column: string | null) => {
    if (column === null) {
      return "–";
    }
    return names.has(column as Column)
      ? `${names(column as Column)} (${short(now.mapping[column as Column] || column)})`
      : short(column);
  };
  return (
    <section aria-labelledby="invalid-title" className="mb-6 border-l-3 border-loss pl-3">
      <h2 id="invalid-title" ref={title} tabIndex={-1} className="font-bold text-loss outline-none">
        {t("title")}
      </h2>
      <p>
        {count > problems.length ? t("some", { count, shown: problems.length }) : t("count", { count })}{" "}
        <span className="text-muted">{t("help")}</span>
      </p>
      <div tabIndex={0} role="region" aria-labelledby="invalid-title" className="mt-2 max-h-90 overflow-y-auto">
        <table className="w-full">
          <thead className="text-sm text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1.5 pr-3 text-left font-normal">
                {t("row")}
              </th>
              <th scope="col" className="py-1.5 pr-3 text-left font-normal">
                {t("column")}
              </th>
              <th scope="col" className="py-1.5 text-left font-normal">
                {t("problem")}
              </th>
            </tr>
          </thead>
          <tbody>
            {problems.map(({ code, row, column }, at) => (
              <tr key={at} data-problem={code} className="border-b border-line-soft align-top">
                <td className="py-1.5 pr-3 whitespace-nowrap">{row ?? t("whole")}</td>
                <td className="py-1.5 pr-3 wrap-anywhere">{columnText(column)}</td>
                <td className="py-1.5">
                  {texts.has(code as never) ? texts(code as never) : t("other", { code })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <FileButton className={RUN}>{t("choose")}</FileButton>
      </div>
    </section>
  );
}

/** Null until it is known. Only then a button can say that it works without a login. */
function useHosted(): boolean | null {
  const [is, setIs] = useState<boolean | null>(null);
  useEffect(() => {
    let isGone = false;
    void isHosted().then((found) => isGone || setIs(found));
    return () => {
      isGone = true;
    };
  }, []);
  return is;
}

const send = async (as: Sender) => {
  if ((await work.send(as)) && work.now().step === 2) {
    goToStep(3);
  }
};

/** What went wrong with the last request. Nothing is ever sent again by itself. */
function SendProblem({ sending }: { sending: Extract<Sending, { state: "problem" }> }) {
  const [t, states] = [useTranslations("check.send"), useTranslations("states.problem")];
  const problemText = useProblemText();
  const { problem } = sending;
  if (problem.status === 401) {
    return null; // the login says it, or the site is not open to everybody
  }
  return (
    <div role="alert" className="border-l-3 border-loss pl-3">
      <p className="font-bold">{t("failed")}</p>
      <p>{problem.reason === "answer" ? problemText(problem) : t(problem.reason)}</p>
      {problem.requestId !== null && (
        <p className="text-sm break-all text-muted">{states("request_id", { id: problem.requestId })}</p>
      )}
    </div>
  );
}

/** The button, or why there is none. */
function Action({ now, onBlocked, describedBy }: { now: Work; onBlocked: () => void; describedBy: string }) {
  const t = useTranslations("check.send");
  const login = useTranslations("login.status");
  const view = useView();
  const hosted = useHosted();
  const { sending } = now;
  const isBusy = sending.state === "busy";
  const found = blockers(now);
  const press = (as: Sender) => {
    if (found.length > 0) {
      onBlocked();
    } else if (!isBusy && !now.isReading) {
      void send(as);
    }
  };
  const button = (text: string, as: Sender, isOff = false) => (
    <button
      type="button"
      aria-disabled={isOff || isBusy || now.isReading || found.length > 0 || undefined}
      aria-describedby={found.length > 0 ? describedBy : undefined}
      onClick={() => isOff || press(as)}
      className={`${RUN} wide:w-full phone:shrink-0`}
    >
      {isBusy ? t("busy") : text}
    </button>
  );
  const usual = sending.state === "problem" ? t("again") : t("button");
  const isRefusedVisitor =
    sending.state === "problem" && sending.as === "demo" && sending.problem.status === 401;
  if (view === "mine") {
    return button(usual, "mine");
  }
  if (view === "checking") {
    return (
      <div>
        {button(usual, "demo", true)}
        <p className="sr-only">{login("checking")}</p>
      </div>
    );
  }
  if (view === "demo") {
    return hosted === true || isRefusedVisitor ? <p role="status">{t("hosted")}</p> : button(usual, "demo");
  }
  return (
    <div role="alert" className="grid gap-2">
      <p>{view === "sign_out_failed" ? login("sign_out_failed") : t(view)}</p>
      {hosted === true || isRefusedVisitor
        ? view !== "sign_out_failed" && <p>{t("hosted")}</p>
        : hosted === false && button(t("without_login"), "demo")}
      {view === "expired" && (
        <div>
          <button type="button" className={`${SMALL} min-h-11`} onClick={() => void session.signIn()}>
            {t("login")}
          </button>
          <p className={HINT}>{t("login_note")}</p>
        </div>
      )}
      {view === "unreachable" && (
        <button type="button" className={`${LINK} justify-self-start`} onClick={() => void session.check()}>
          {t("check_login")}
        </button>
      )}
    </div>
  );
}

export function ColumnsStep({ now, file }: { now: Work; file: Chosen }) {
  const t = useTranslations("check");
  const states = useTranslations("states.waking");
  const fileProblemText = useFileProblem();
  const isPhone = useWidth() === "phone";
  const isServerWaking = useSyncExternalStore(onWaking, isWaking, () => false);
  const [hasTried, setHasTried] = useState(false);
  const { format, sending } = now;
  const values = valuesOf(now);
  const found = blockers(now);
  const open = found.filter(({ field }) => (COLUMNS[format ?? "trades"] as readonly string[]).includes(field));
  const blockerText = ({ field, issue }: Blocker): string =>
    field === "format" || field === "capital" || field === "tried" || field === "cost"
      ? t(`values.issues.${issue}` as "values.issues.format")
      : t("values.issues.column", {
          name: t(`columns.names.${field}`),
          issue: t(`columns.issues.${issue}` as "columns.issues.missing"),
        });
  /** An empty field is only wrong once somebody wanted to go on. */
  const problemOf = (field: Field) => {
    const one = found.find((blocker) => blocker.field === field);
    return one !== undefined && (hasTried || !one.issue.endsWith("_empty")) ? blockerText(one) : undefined;
  };
  const count = t("columns.count", { rows: file.rows, unit: format ?? "rows" });
  const reason = found[0] === undefined ? null : blockerText(found[0]);
  const messages = (
    <>
      <div role="status" className="empty:hidden">
        {(sending.state === "busy" || now.isReading) && (
          <p className="text-muted">
            {now.isReading
              ? t("pick.reading")
              : isServerWaking
                ? `${states("title")} ${states("text")}`
                : t("send.busy")}
          </p>
        )}
      </div>
      {sending.state === "problem" && <SendProblem sending={sending} />}
    </>
  );
  const action = (
    <Action
      now={now}
      describedBy="check-reason"
      onBlocked={() => {
        setHasTried(true);
        goTo(fieldId(found[0]!.field));
      }}
    />
  );
  return (
    <>
      {/* What gets the focus must not lie under the bar and the menu at the bottom. */}
      <div className="grid phone:**:scroll-mb-44 split:grid-cols-[minmax(0,1fr)_328px]">
        <div className="min-w-0 pt-4 pb-6 split:border-r split:border-line split:pr-7">
          {now.fileProblem !== null && (
            <p role="alert" className="mb-4 text-loss">
              {fileProblemText(now.fileProblem)}
            </p>
          )}
          {sending.state === "invalid" && <Invalid sending={sending} now={now} />}
          <h2 className="font-bold phone:text-title-phone wide:mr-2 wide:inline">{t("columns.title")}</h2>
          <p className="text-muted wide:inline">
            <span className="wrap-anywhere">{shortName(file.name)}</span> {t("columns.has", { count })}{" "}
            {format !== null && (
              <span className={open.length > 0 ? "text-loss" : ""}>
                {open.length > 0 ? t("columns.open", { count: open.length }) : t("columns.all")}
              </span>
            )}
          </p>
          {now.asksFormat && (
            <div id={fieldId("format")} tabIndex={-1} className="mt-4 outline-none">
              <Choices
                legend={t("formats.title")}
                hint={t("formats.why")}
                value={format ?? undefined}
                onChoose={work.setFormat}
                choices={FORMATS.map((value) => ({ value, text: t(`formats.${value}`) }))}
              />
            </div>
          )}
          {format !== null && (
            <div className="mt-3 phone:border-t phone:border-line-soft">
              <div
                aria-hidden
                className="mb-1 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_minmax(0,2.5fr)] gap-4 border-b border-line pb-1.5 text-sm text-muted phone:hidden"
              >
                <span>{t("columns.needed")}</span>
                <span>{t("columns.in_file")}</span>
                <span className="text-right">{t("columns.first")}</span>
              </div>
              {COLUMNS[format].map((column) => (
                <ColumnRow key={column} {...{ column, file, now }} />
              ))}
            </div>
          )}
        </div>
        <section
          aria-labelledby="values-title"
          className="grid min-w-0 content-start gap-4 phone:gap-0 split:pt-4 split:pl-7"
        >
          <h2
            id="values-title"
            className="phone:border-b phone:border-line-soft phone:pb-2 phone:text-lead phone:font-bold wide:sr-only"
          >
            {t("values.title")}
          </h2>
          {format !== "equity" && (
            <ValueField field="capital" value={values.capital} problem={problemOf("capital")} />
          )}
          <ValueField
            field="tried"
            value={values.tried}
            hint={t("values.tried_hint")}
            problem={problemOf("tried")}
          />
          {format !== "equity" && (
            <ValueField
              field="cost"
              value={values.cost}
              hint={t("values.cost_hint")}
              problem={problemOf("cost")}
            />
          )}
          {!isPhone && (
            <div className="grid gap-2">
              {messages}
              {action}
              {reason !== null && (
                <p id="check-reason" className="text-sm text-muted">
                  {reason}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 phone:pt-4">
            <span className="text-muted">{t("not_stored")}</span>
            <FileButton className={`${SMALL} phone:min-h-11`}>{t("send.change")}</FileButton>
          </div>
          <p className="text-sm text-muted phone:mt-2">{t("reload")}</p>
          {now.result !== null && (
            <button type="button" className={`${LINK} justify-self-start phone:mt-4`} onClick={() => goToStep(3)}>
              {t("send.back_to_result")}
            </button>
          )}
        </section>
      </div>
      {isPhone && (
        // At the end of the page it lies in its own place, so it never covers what is below.
        <div
          data-run-bar
          className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-6 mt-6 grid gap-1.5 border-y border-line bg-surface px-6 py-2.5"
        >
          <div className="grid max-h-[35dvh] gap-1.5 overflow-y-auto empty:hidden">{messages}</div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 leading-snug">
              <p className="font-bold">{count}</p>
              <p id="check-reason" className="text-sm text-muted">
                {reason ?? t("not_stored")}
              </p>
            </div>
            {action}
          </div>
        </div>
      )}
    </>
  );
}

