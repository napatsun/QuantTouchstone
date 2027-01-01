"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FocusEvent, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";

import type { Choice } from "../../lib/api/choice";
import type { Meta } from "../../lib/api/client";
import { Problem } from "../../lib/api/problem";
import { cache, useAnswer } from "../../lib/api/use-answer";
import { useView } from "../../lib/api/view";
import {
  bodyOf,
  type Family,
  FIRST_STRATEGY,
  type Form,
  formOf,
  isSame,
  issuesOf,
  newForm,
  paramField,
  type Preview,
  startParams,
  type Strategy,
  withAsset,
} from "../../lib/backtest/form";
import { waitOf } from "../../lib/api/jobs";
import { createTracker, isBusy, runsKey, type Tracker } from "../../lib/backtest/job";
import { formatCount, formatDate, formatPlain } from "../../lib/format";
import { Answer, Bone } from "../states";
import { OwnerBadge } from "../strip";
import { AssetField, AssetRow, useAssetName } from "./asset";
import { PriceChart } from "./chart";
import { type Draft, NewFamily, NO_DRAFT } from "./new-family";
import {
  goTo,
  HINT,
  LINK,
  RUN,
  Select,
  SMALL,
  Stepper,
  useIssueText,
  useLater,
  useStrategyTexts,
  useWidth,
} from "./parts";
import { CountBars, JobMessage, Refusal, reportPath, useCountText, Warnings } from "./run";
import { Costs, External, Extra, Hypothesis } from "./settings";
import { RunsTable, TABLE_START, type TableState } from "./table";

export const PREVIEW_MS = 400;
const FAMILIES = 200;
const RUNS = 200;
const DEMO_ASSET = "DM01";

type Previewed = { data: Preview; meta: Meta };

/** Set up a backtest and see everything that was tried for one hypothesis (spec 09, section 6). */
export function Backtest() {
  const t = useTranslations("backtest");
  const view = useView();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <div className="mb-3.5 flex flex-wrap items-baseline gap-x-6 gap-y-1 md:mb-0 md:border-b md:border-line md:pb-3.5">
        <h1 className="text-title-phone font-bold md:text-title">{t("title")}</h1>
        <p className="w-full text-muted md:hidden">{t("lead")}</p>
        <OwnerBadge />
        <div ref={setSlot} className="ml-auto max-md:hidden" />
      </div>
      {/* Another view starts with nothing of the one before. */}
      <Loaded key={view} slot={slot} />
    </>
  );
}

const Skeleton = () => (
  <div className="grid gap-6 pt-4 min-[1000px]:grid-cols-[1fr_300px]">
    <div className="grid content-start gap-3 max-[999px]:order-last">
      <Bone className="h-62.5 w-full" />
      {[0, 1, 2, 3].map((row) => (
        <Bone key={row} className="h-7.75 w-full" />
      ))}
    </div>
    <div className="grid content-start gap-4">
      {[0, 1, 2, 3, 4].map((row) => (
        <Bone key={row} className="h-11 w-full" />
      ))}
    </div>
  </div>
);

function Loaded({ slot }: { slot: HTMLElement | null }) {
  const view = useView();
  const strategies = useAnswer(["strategies"], (api, signal) => api.GET("/api/v1/strategies", { signal }));
  const families = useAnswer(["families"], (api, signal) =>
    api.GET("/api/v1/families", {
      params: { query: { limit: FAMILIES } },
      signal,
    }),
  );
  // Every state but `ready` is the same for both, so the one of the families is enough to see.
  return (
    <Answer of={strategies} skeleton={<Skeleton />}>
      {(known) => (
        <Answer of={families} skeleton={<Skeleton />}>
          {(found) => (
            <Families
              view={view === "mine" ? "mine" : "demo"}
              slot={slot}
              strategies={known.data.items}
              families={found.data.items}
              hasMore={found.data.next_cursor !== null}
            />
          )}
        </Answer>
      )}
    </Answer>
  );
}

function Families(props: {
  view: Choice;
  slot: HTMLElement | null;
  strategies: Strategy[];
  families: Family[];
  hasMore: boolean;
}) {
  const t = useTranslations("backtest.family");
  const { view, families } = props;
  const [tracker] = useState(() => createTracker(view));
  useEffect(() => tracker.begin(), [tracker]);
  const [chosen, setChosen] = useState<string | null>(() => {
    const job = tracker.now(); // from before the page was loaded again
    return job.state === "idle" ? null : job.family;
  });
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const [isNew, setIsNew] = useState(false);
  const family = families.find(({ id }) => id === chosen) ?? families[0];

  const form = (onCancel?: () => void) => (
    <NewFamily
      view={view}
      draft={draft}
      onDraft={setDraft}
      onMade={({ id }) => {
        setChosen(id);
        setDraft(NO_DRAFT);
        setIsNew(false);
      }}
      onCancel={onCancel}
    />
  );
  if (family === undefined) {
    return (
      <section aria-labelledby="first" className="max-w-xl pt-4">
        <h2 id="first" className="text-lg font-bold">
          {t("first_title")}
        </h2>
        <p className="mt-1 mb-5 text-muted">{t("why")}</p>
        {form()}
      </section>
    );
  }
  return (
    <Workbench
      {...props}
      family={family}
      tracker={tracker}
      onFamily={setChosen}
      isNew={isNew}
      onNew={() => {
        flushSync(() => setIsNew(true));
        goTo("new-name");
      }}
      newFamily={
        isNew && (
          <div className="mt-3 border-l-3 border-control pb-1 pl-3.5">{form(() => setIsNew(false))}</div>
        )
      }
    />
  );
}

/** What was typed for one family. It is above everything that moves when the screen changes its width. */
type Held = {
  family: string;
  form: Form;
  external: string | null;
  table: TableState;
};

function Workbench(props: {
  view: Choice;
  slot: HTMLElement | null;
  strategies: Strategy[];
  families: Family[];
  hasMore: boolean;
  family: Family;
  tracker: Tracker;
  onFamily: (id: string) => void;
  isNew: boolean;
  onNew: () => void;
  newFamily: ReactNode;
}) {
  const t = useTranslations("backtest");
  const texts = useStrategyTexts();
  const { view, family, strategies, tracker } = props;
  const width = useWidth();
  const isPhone = width === "phone";
  const job = useSyncExternalStore(tracker.subscribe, tracker.now, tracker.now);

  // --- the runs of the family, and where the fields start

  const answer = useAnswer(runsKey(family.id), (api, signal) =>
    api.GET("/api/v1/backtests", {
      params: { query: { family_id: family.id, limit: RUNS } },
      signal,
    }),
  );
  const found = answer.state === "ready" ? answer.data.data : null;
  const runs = found?.items ?? [];
  const isFirst = view === "demo" && found !== null && runs.length === 0;
  const demo = useAnswer(
    ["search", DEMO_ASSET],
    (api, signal) =>
      api.GET("/api/v1/instruments/search", {
        params: { query: { q: DEMO_ASSET } },
        signal,
      }),
    { isOff: !isFirst },
  );
  const [held, setHeld] = useState<Held | null>(null);
  const isWaiting = found === null || (isFirst && demo.state !== "ready" && demo.state !== "problem");
  if (held?.family !== family.id && !isWaiting) {
    const [latest] = runs;
    const example =
      demo.state === "ready" && isFirst
        ? demo.data.data.items.find(({ symbol }) => symbol === DEMO_ASSET)
        : undefined;
    const first = strategies.find(({ code }) => code === FIRST_STRATEGY) ?? strategies[0];
    if (first !== undefined) {
      const form = latest
        ? formOf(latest)
        : newForm(first, example ? { id: example.id, symbol: example.symbol } : null);
      setHeld({ family: family.id, form, external: null, table: TABLE_START });
    }
  }
  const now = held?.family === family.id ? held : null;
  const form = now?.form ?? null;
  const strategy = strategies.find(({ code }) => code === form?.strategy);
  const asset = form?.asset ?? null;
  const assetName = useAssetName(asset);

  function setForm(next: Form) {
    tracker.leave(); // what it says is about other values
    setHeld(now && { ...now, form: next });
  }

  // --- the preview of exactly these values

  const issues = form && strategy ? issuesOf(form, strategy) : {};
  const [firstIssue] = Object.keys(issues);
  const body =
    form && strategy && asset && firstIssue === undefined ? bodyOf(form, strategy, family.id, asset) : null;
  const wanted = body === null ? "" : JSON.stringify(body);
  const asked = useLater(wanted, PREVIEW_MS);
  const preview = useAnswer(
    ["preview", asked],
    (api, signal) =>
      api
        .POST("/api/v1/backtests/preview", {
          body: JSON.parse(asked) as NonNullable<typeof body>,
          signal,
        })
        .catch((error: unknown) => {
          // It writes nothing, so it does not matter whether it arrived.
          throw error instanceof Problem && error.reason === "unsure" ? new Problem("no_answer") : error;
        }),
    { isOff: asked === "" },
  );
  const [last, setLast] = useState<{ of: string; answer: Previewed } | null>(null);
  const isCurrent = wanted !== "" && wanted === asked;
  const about = `${family.id} ${asset?.id}`;
  if (isCurrent && preview.state === "ready" && last?.answer !== preview.data) {
    setLast({ of: about, answer: preview.data });
  }
  const current = isCurrent && preview.state === "ready" ? preview.data : null;
  /** While the next one is on its way, the numbers of the one before stay. */
  const shown = current ?? (last?.of === about ? last.answer : null);
  const problem = isCurrent && preview.state === "problem" ? preview.problem : null;
  const lost = problem ?? (answer.state === "problem" ? answer.problem : null);
  useEffect(() => {
    if (lost?.code === "NOT_FOUND") {
      void cache.invalidateQueries({ queryKey: [view, "families"] }); // one of the demo can be over
    }
  }, [lost, view]);
  useEffect(() => {
    const wait = problem && waitOf(problem);
    if (wait) {
      const timer = setTimeout(() => void cache.resetQueries({ queryKey: [view, "preview", asked] }), wait);
      return () => clearTimeout(timer);
    }
  }, [problem, view, asked]);

  // --- why it cannot run now

  const [isOpen, setIsOpen] = useState(false);
  const needsRate = shown?.data.blocking.includes("RF_REQUIRED") === true;
  function show(field: string) {
    const isFolded = [
      "start",
      "end",
      "rf",
      "seed",
      ...(isPhone ? ["commission", "slippage", "external"] : []),
    ];
    if (isFolded.includes(field)) {
      flushSync(() => setIsOpen(true));
    }
    goTo(field);
  }
  const labelOf = (field: string) =>
    form && field.startsWith(paramField(""))
      ? texts.param(form.strategy, field.slice(paramField("").length))
      : t(`fields.${field}` as "fields.rf");
  let reason: { text: string; field?: string } | null = null;
  if (isBusy(job)) {
    reason = { text: t("run.why_busy") };
  } else if (form !== null && asset === null) {
    reason = { text: t("run.why_no_asset"), field: "asset" };
  } else if (firstIssue !== undefined) {
    reason = {
      text: t("run.why_issue", { field: labelOf(firstIssue) }),
      field: firstIssue,
    };
  } else if (problem !== null) {
    reason = { text: t("run.why_problem") };
  } else if (current === null) {
    reason = { text: t("run.why_checking") };
  } else if (current.data.blocking.includes("RF_REQUIRED")) {
    reason = { text: t("run.why_rf"), field: "rf" };
  } else if (current.data.blocking.length > 0) {
    reason = { text: t("run.why_problem") };
  }
  function run(isAudited: boolean) {
    if (reason === null && body !== null) {
      tracker.start(body, isAudited);
    }
  }

  // --- the run that has these values already, and its audit

  const language = useLocale();
  const router = useRouter();
  /** The runs are in the order of the API, so this is the newest one. */
  const same =
    body !== null && shown !== null && isCurrent
      ? runs.find((one) => isSame(one, body, shown.data))
      : undefined;
  const report =
    job.state === "ended" && job.kind === "audit" && job.isWaitedFor && job.family === family.id
      ? job.report
      : null;
  useEffect(() => {
    if (report !== null) {
      router.push(reportPath(language, report));
    }
  }, [report, router, language]);

  // --- the parts of the page

  const countText = useCountText();
  const counted = shown?.data.n_trials_now ?? family.n_trials;
  const adding = current?.data.trials_to_add ?? null;
  const countLine = adding === null ? null : countText(counted, adding);
  const warnings = current?.meta.warnings ?? [];
  const newRun = job.state === "ended" || job.state === "checked" ? job.run : null;
  const newer = shown?.meta.as_of ?? null;
  const hasNewer =
    asset !== null &&
    newer !== null &&
    newer !== shown?.data.end &&
    runs.some(({ instrument_id }) => instrument_id === asset.id);

  const familyField = (
    <div>
      <Select
        id="family"
        isRow={isPhone}
        label={t("family.label")}
        value={family.id}
        shown={family.name}
        options={props.families.map(({ id, name }) => ({
          value: id,
          text: name,
        }))}
        hint={
          <>
            <Hypothesis key={family.id} family={family}>
              {!props.isNew && (
                <button type="button" className={`${LINK} text-text`} onClick={props.onNew}>
                  {t("family.new")}
                </button>
              )}
            </Hypothesis>
            {props.hasMore && <p className={HINT}>{t("family.many", { count: props.families.length })}</p>}
          </>
        }
        onChoose={(id) => {
          tracker.leave();
          props.onFamily(id);
        }}
      />
      {props.newFamily}
    </div>
  );

  let fields: ReactNode = answer.state === "problem" ? null : <Bone className="h-44 w-full" />;
  let costs: ReactNode = null;
  let extra: ReactNode = null;
  if (form !== null && strategy !== undefined && now !== null) {
    const AssetPart = isPhone ? AssetRow : AssetField;
    fields = (
      <>
        <AssetPart asset={asset} shown={assetName} onChoose={(next) => setForm(withAsset(form, next))} />
        <div>
          <Select
            id="strategy"
            isRow={isPhone}
            label={t("strategy")}
            value={form.strategy}
            shown={texts.short(form.strategy)}
            options={strategies.map(({ code }) => ({
              value: code,
              text: texts.name(code),
            }))}
            hint={
              <p className={isPhone ? "mt-2.5 text-sm text-muted" : HINT}>{texts.about(form.strategy)}</p>
            }
            onChoose={(code) => {
              const next = strategies.find((one) => one.code === code);
              if (next !== undefined) {
                setForm({ ...form, strategy: code, params: startParams(next) });
              }
            }}
          />
        </div>
        {strategy.parameters.length > 0 && <Params {...{ strategy, form, issues }} onForm={setForm} />}
      </>
    );
    const own = {
      form,
      issues,
      strategy,
      preview: shown?.data ?? null,
      onForm: setForm,
    };
    costs = (
      <>
        <Costs {...own} />
        <External
          key={family.id}
          view={view}
          family={family}
          draft={now.external}
          onDraft={(external) => setHeld((before) => before && { ...before, external })}
        />
      </>
    );
    extra = (
      <Extra
        key="extra"
        {...own}
        {...{ view, isPhone, needsRate }}
        isOpen={isOpen}
        onOpen={setIsOpen}
        newer={hasNewer ? newer : null}
      >
        {isPhone && costs}
      </Extra>
    );
  }

  const why = (
    <p id="why" className={isPhone ? "text-sm text-muted" : "text-muted"}>
      {reason?.text}{" "}
      {reason?.field !== undefined && (
        <button type="button" className={LINK} onClick={() => show(reason.field ?? "")}>
          {t("run.to_field")}
        </button>
      )}
    </p>
  );
  const verdicts = useTranslations("verdicts.audit");
  const lastAudit = same?.latest_audit ?? null;
  const audited = same !== undefined && !isBusy(job) && (
    <p data-same className={isPhone ? "text-sm" : ""}>
      {lastAudit === null ? (
        <>
          <span className="text-muted">{t("run.not_audited")}</span>{" "}
          <button
            type="button"
            className={LINK}
            onClick={() => tracker.audit(same.id, family.id)}
          >
            {t("run.audit")}
          </button>
        </>
      ) : (
        <>
          {t("run.was_audited", { verdict: verdicts(`${lastAudit.verdict}.meaning`) })} ·{" "}
          <Link className={LINK} href={reportPath(language, lastAudit.id)}>
            {t("run.see")}
          </Link>
        </>
      )}
    </p>
  );
  const only = (
    <button
      type="button"
      aria-disabled={reason !== null}
      aria-describedby={reason === null ? "only-hint" : "why"}
      onClick={() => run(false)}
      className={
        isPhone
          ? `${LINK} text-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-45`
          : `${SMALL} shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-45`
      }
    >
      {t("run.only")}
    </button>
  );
  const onlyHint = (
    <p id="only-hint" className="text-sm text-muted">
      {t("run.only_hint")}
    </p>
  );
  const button = (
    <button
      type="button"
      aria-disabled={reason !== null}
      aria-describedby={reason === null ? "count" : "why"}
      onClick={() => run(true)}
      className={`${RUN} ${isPhone ? "shrink-0" : "w-full"}`}
    >
      {t("run.button")}
    </button>
  );
  const previewProblem = problem !== null && (
    <div role="alert" className="border-l-3 border-loss pl-3">
      <Refusal problem={problem}>
        {problem.canRetry && preview.state === "problem" && (
          <button type="button" className={LINK} onClick={preview.retry}>
            {t("run.retry")}
          </button>
        )}
      </Refusal>
    </div>
  );
  const message = <JobMessage {...{ job, tracker, runs, strategies }} />;
  const warningList = <Warnings warnings={warnings} onExternal={() => show("external")} />;
  const bars = <CountBars now={counted} more={adding ?? 0} />;

  const chart =
    asset === null ? (
      <p className="text-muted">{form === null ? null : t("chart.no_asset")}</p>
    ) : (
      <PriceChart
        asset={asset}
        days={shown && { start: shown.data.start, end: shown.data.end }}
        isPhone={isPhone}
      />
    );
  const table = (
    <Answer
      key="table"
      of={answer}
      skeleton={
        <div className="mt-4 grid gap-2">
          {[0, 1, 2, 3].map((row) => (
            <Bone key={row} className="h-7.75 w-full" />
          ))}
        </div>
      }
    >
      {({ data }) => (
        <RunsTable
          {...{ family, strategies, isPhone, newRun }}
          runs={data.items}
          hasMore={data.next_cursor !== null}
          isSame={(one) => body !== null && shown !== null && isSame(one, body, shown.data)}
          state={now?.table ?? TABLE_START}
          onState={(next) => setHeld((before) => before && { ...before, table: next })}
          onUse={(one) => setForm(formOf(one))}
        />
      )}
    </Answer>
  );

  if (isPhone) {
    return (
      <>
        <div className="border-t border-line-soft">
          {familyField}
          <div className="mt-2 border-t border-line-soft">{fields}</div>
        </div>
        <section className="-mx-6 mt-7 grid gap-3 border-y border-line bg-surface px-6 py-5">
          <h2 className="text-lg font-bold">{t("count.title", { count: counted })}</h2>
          <div>{bars}</div>
          <p className="text-muted">{t("count.why")}</p>
          {warningList}
          {previewProblem}
        </section>
        <section className="mt-6" aria-labelledby="data-title">
          <h2 id="data-title" className="mb-1.5 text-lg font-bold">
            {t("chart.title")}
          </h2>
          {chart}
          <Facts preview={shown?.data ?? null} isList />
        </section>
        {extra}
        {table}
        <div className="mt-6 border-t border-line-soft pt-3">
          <p className="text-sm font-bold">{t("run.only")}</p>
          {onlyHint}
        </div>
        {/* At the end of the page it lies in its own place, so it never covers what is below. */}
        <div
          data-run-bar
          className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-6 mt-6 grid gap-1.5 border-y border-line bg-surface px-6 py-2.5 print:hidden"
        >
          {job.state !== "idle" && <div className="max-h-[35dvh] overflow-y-auto">{message}</div>}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 leading-snug">
              <p id="count" aria-live="polite" className="font-bold">
                {countLine ?? (reason === null ? null : t("count.title", { count: counted }))}
              </p>
              {reason !== null ? (
                why
              ) : warnings.length > 0 ? (
                <button
                  type="button"
                  className={`${LINK} text-sm text-warn`}
                  onClick={() => goTo("warnings")}
                >
                  {t("warnings.title", { count: warnings.length })}
                </button>
              ) : (
                <p className="text-sm text-muted">{t("count.title", { count: counted })}</p>
              )}
            </div>
            {button}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            {only}
            {audited}
          </div>
        </div>
      </>
    );
  }

  const results = (
    <div
      key="results"
      className="min-w-0 pt-4 max-[999px]:mt-6 max-[999px]:border-t max-[999px]:border-line min-[1000px]:border-r min-[1000px]:border-line min-[1000px]:pr-7"
    >
      {chart}
      {table}
    </div>
  );
  const isWide = width === "desktop";
  const isTalking = previewProblem !== false || job.state !== "idle";
  const action = (
    <>
      {isTalking && (
        <div className="grid gap-2.5 min-[1000px]:max-h-[35dvh] min-[1000px]:overflow-y-auto">
          {previewProblem}
          {message}
        </div>
      )}
      {reason !== null && why}
      {audited}
      {button}
      <div className="grid justify-items-start gap-1.5">
        {only}
        {onlyHint}
      </div>
    </>
  );
  const fieldsAndCount = (
    <div
      key="settings"
      className="grid min-w-0 content-start gap-4 pt-4 max-[999px]:grid-cols-2 max-[999px]:gap-x-7 min-[1000px]:gap-3.5 min-[1000px]:pb-4"
    >
      <div className="grid content-start gap-4 min-[1000px]:gap-3.5">
        {familyField}
        {fields}
      </div>
      <div className="grid content-start gap-4 min-[1000px]:gap-3.5">
        {costs}
        {extra}
        <div>
          {bars}
          <p className="mt-1.5" id="count" aria-live="polite">
            {countLine !== null && <span className="font-bold">{countLine} </span>}
            <span className="text-muted">{t("count.why")}</span>
          </p>
        </div>
        {warningList}
        {!isWide && action}
      </div>
    </div>
  );
  const settings = isWide ? (
    <div key="settings" className="flex min-w-0 flex-col pl-7" onFocus={keepAboveBar}>
      {fieldsAndCount}
      {/* It stays at the bottom of the screen, and at the end of the column it covers nothing. */}
      <div
        data-run-bar
        className="sticky bottom-0 z-10 mt-auto grid gap-2.5 border-t border-line bg-bg py-2.5 print:static"
      >
        {action}
      </div>
    </div>
  ) : (
    fieldsAndCount
  );
  return (
    <>
      {props.slot !== null && createPortal(<Facts preview={shown?.data ?? null} />, props.slot)}
      <div className="grid min-[1000px]:grid-cols-[minmax(0,1fr)_328px]">
        {isWide ? [results, settings] : [settings, results]}
      </div>
    </>
  );
}

/** A field that the keyboard reaches under the bar moves up. A press of the pointer moves nothing. */
function keepAboveBar({ currentTarget, target }: FocusEvent<HTMLElement>) {
  const bar = currentTarget.querySelector("[data-run-bar]");
  if (bar === null || bar.contains(target) || !target.matches(":focus-visible")) {
    return;
  }
  const hidden = target.getBoundingClientRect().bottom + 12 - bar.getBoundingClientRect().top;
  if (hidden > 0) {
    window.scrollBy({ top: hidden });
  }
}

function Params(props: {
  strategy: Strategy;
  form: Form;
  issues: ReturnType<typeof issuesOf>;
  onForm: (form: Form) => void;
}) {
  const { strategy, form, issues, onForm } = props;
  const issueText = useIssueText(strategy);
  return (
    <div className="grid grid-cols-2 items-start gap-3.5 max-md:mt-3">
      {strategy.parameters.map((parameter) => {
        const issue = issues[paramField(parameter.name)];
        return (
          <Stepper
            key={`${strategy.code} ${parameter.name}`}
            {...{ strategy, parameter }}
            value={form.params[parameter.name] ?? ""}
            problem={issue && issueText(issue)}
            onText={(text) =>
              onForm({
                ...form,
                params: { ...form.params, [parameter.name]: text },
              })
            }
          />
        );
      })}
    </div>
  );
}

/** What the run will use. All of it is from the preview. */
function Facts({ preview, isList = false }: { preview: Preview | null; isList?: boolean }) {
  const t = useTranslations("backtest.facts");
  const language = useLocale();
  if (preview === null) {
    return null;
  }
  const { rf, rf_source, costs } = preview;
  let rate = t("missing");
  if (rf !== null) {
    rate =
      "annual" in rf
        ? t("yearly", {
            rate: formatPlain(Number((rf.annual * 100).toFixed(10))),
          })
        : t("series");
  }
  if (rf_source === "demo" || rf_source === "env") {
    rate += ` ${t(rf_source === "demo" ? "from_demo" : "from_env")}`;
  }
  const facts = [
    [
      t("days"),
      t("range", {
        start: formatDate(preview.start, language),
        end: formatDate(preview.end, language),
      }),
    ],
    isList
      ? [
          t("costs"),
          t("costs_value", {
            total: formatPlain(Number((costs.commission_bps + costs.slippage_bps).toFixed(4))),
          }),
        ]
      : [t("count"), formatCount(preview.days)],
    [t("rf"), rate],
  ];
  return (
    <dl className={isList ? "mt-3 border-t border-line-soft" : "flex flex-wrap gap-x-6"}>
      {facts.map(([name, value]) => (
        <div
          key={name}
          className={
            isList
              ? "flex min-h-12.5 items-center justify-between gap-4 border-b border-line-soft"
              : "flex gap-2"
          }
        >
          <dt className="shrink-0 text-muted">{name}</dt>
          <dd className={isList ? "text-right" : ""}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
