"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { type Answer as AnswerOf, useAnswer } from "../../lib/api/use-answer";
import { useView } from "../../lib/api/view";
import { type Close, pastDays, pastOf, pastStart } from "../../lib/simulation/scale";
import type { Model } from "../../lib/simulation/settings";
import { type Done, type Now, type Store, storeOf } from "../../lib/simulation/store";
import { LINK, useWidth } from "../backtest/parts";
import { Answer, Bone, Loading, ProblemMessage, Stale, Waking } from "../states";
import { OwnerBadge } from "../strip";
import { Chart, Legend, type Lines, useReading } from "./chart";
import { Assumptions, ChanceLines, Chances, DayTable, Tails } from "./panel";
import { HorizonButtons, SettingsRow, SettingsRows } from "./settings";
import { Again, isBusy, Newer, Note, Stopped, useWhich, useWorkText } from "./status";

/** Simulate the price of one asset (spec 09, section 6). */
export function Simulation() {
  const t = useTranslations("simulation");
  const view = useView();
  const [rounds, setRounds] = useState<number | null>(null);
  const isOpen = view === "demo" || view === "mine";
  return (
    <>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4 max-md:mb-2.5">
        <h1 className="text-title-phone font-bold md:text-title">{t("title")}</h1>
        {/* Always in sight: what follows is no forecast. */}
        <p className="text-muted max-md:w-full max-[389px]:text-sm">
          <span className="md:hidden">{t("lead.plain")}</span>
          <span className="max-md:hidden">
            {isOpen && rounds !== null ? t("lead.rounds", { rounds }) : t("lead.plain")}
          </span>
        </p>
        <OwnerBadge />
      </div>
      <Gate key={view} onRounds={setRounds} />
    </>
  );
}

const Skeleton = () => (
  <>
    <Bone className="h-50 w-full md:h-100" />
    <Bone className="mt-3 h-11 w-full md:hidden" />
  </>
);

/** Nothing of the owner is drawn unless the login is accepted. */
function Gate({ onRounds }: { onRounds: (rounds: number | null) => void }) {
  const view = useView();
  const state = useAnswer<never>(["simulation"], () => new Promise(() => undefined), { isOff: true });
  return view === "demo" || view === "mine" ? (
    <Workbench view={view} isWaking={state.state === "waking"} onRounds={onRounds} />
  ) : (
    <Answer of={state} skeleton={<Skeleton />}>
      {() => null}
    </Answer>
  );
}

const useInstrument = (id: number | null) =>
  useAnswer(
    ["instrument", id ?? undefined],
    (api, signal) =>
      api.GET("/api/v1/instruments/{instrument_id}", {
        params: { path: { instrument_id: id ?? 0 } },
        signal,
      }),
    { isOff: id === null },
  );

function Workbench(props: {
  view: "demo" | "mine";
  isWaking: boolean;
  onRounds: (rounds: number | null) => void;
}) {
  const t = useTranslations("simulation");
  const { view, onRounds } = props;
  const [store] = useState(() => storeOf(view));
  const now = useSyncExternalStore(store.subscribe, store.now, store.now);
  useEffect(() => store.open(), [store]);
  const isPhone = useWidth() === "phone";
  const { shown, work } = now;
  const rounds = shown?.result.rounds ?? null;
  useEffect(() => onRounds(rounds), [rounds, onRounds]);

  const own = useInstrument(now.asset?.id ?? null);
  const price = own.state === "ready" ? own.data.data.price : null;
  const settings = { store, now, close: price?.close ?? null, isDemo: view === "demo" };

  const isNewer =
    shown !== null && now.isCurrent && price !== null && !isBusy(work) && shown.result.last_day < price.as_of;
  const notes = (
    <>
      {own.state === "ready" && <Stale meta={own.data.meta} />}
      {work.state === "stopped" && (
        <Stopped
          trouble={work}
          symbol={now.asset?.symbol ?? ""}
          old={now.isCurrent ? null : shown}
          store={store}
          canAgain={now.asset !== null || view === "demo"}
        />
      )}
      {isNewer && <Newer from={shown.result.last_day} to={price.as_of} store={store} />}
    </>
  );
  const body: ReactNode =
    shown !== null ? null : props.isWaking ? (
      <Waking />
    ) : isBusy(work) ? (
      <Loading>
        <Skeleton />
      </Loading>
    ) : now.asset === null && work.state === "idle" ? (
      <p className="py-10 text-lg">{t("start")}</p>
    ) : null;

  return isPhone ? (
    <PhonePage {...{ store, now, notes, body }} rows={<SettingsRows {...settings} />} />
  ) : (
    <WidePage {...{ store, now, notes, body }} row={<SettingsRow {...settings} />} />
  );
}

// --- what both widths need

type Drawn = { past: Close[]; yearDays: number; note: ReactNode };

/** The closes before the start, and how long a year is. Both are needed for the axis. */
function useDrawn(done: Done): AnswerOf<Drawn> {
  const t = useTranslations("simulation.chart");
  const { last_day, start_price, horizon_days } = done.result;
  const days = pastDays(horizon_days);
  const instrument = useInstrument(done.asset.id);
  const start = pastStart(last_day, days);
  const prices = useAnswer(["prices", done.asset.id, start, last_day], (api, signal) =>
    api.GET("/api/v1/instruments/{instrument_id}/prices", {
      params: { path: { instrument_id: done.asset.id }, query: { from: start, to: last_day } },
      signal,
    }),
  );
  const rows = prices.state === "ready" ? prices.data.data.rows : null;
  const past = useMemo(
    () => (rows === null ? null : pastOf(rows, last_day, start_price, days)),
    [rows, last_day, start_price, days],
  );
  if (instrument.state !== "ready") {
    return instrument;
  }
  const yearDays = instrument.data.data.periods_per_year;
  if (prices.state === "problem") {
    const note = (
      <>
        {t("past_failed")}{" "}
        <button type="button" className={LINK} onClick={prices.retry}>
          {t("retry")}
        </button>
      </>
    );
    return { state: "ready", data: { past: NO_PAST, yearDays, note } };
  }
  if (prices.state !== "ready") {
    return prices;
  }
  return { state: "ready", data: { past: past ?? NO_PAST, yearDays, note: past === null && t("no_past") } };
}
const NO_PAST: Close[] = [];

const ChartBone = () => <Bone className="h-46 w-full md:h-108" />;

function State({ of: answer }: { of: Exclude<AnswerOf<unknown>, { state: "ready" }> }) {
  return answer.state === "problem" ? (
    <ProblemMessage problem={answer.problem} retry={answer.retry} />
  ) : (
    <Loading>
      <ChartBone />
    </Loading>
  );
}

type Shared = { store: Store; now: Now; notes: ReactNode; body: ReactNode };

// --- computer and tablet

function WidePage({ store, now, notes, body, row }: Shared & { row: ReactNode }) {
  const t = useTranslations("simulation");
  const which = useWhich();
  const text = useWorkText()(now.work);
  const { shown, model, shape, isCurrent } = now;
  return (
    <>
      {row}
      <div className="border-t border-line" />
      {/* Its height stays, so that the chart does not jump with every change. */}
      <p role="status" className="flex min-h-9 flex-wrap items-center gap-x-3 py-1.5">
        {text !== null && (
          <>
            <strong>{text}</strong>
            {shown !== null && !isCurrent && (
              <span className="text-muted">{t("work.old", { which: which(shown) })}</span>
            )}
          </>
        )}
        {text === null && now.issue !== null && shown !== null && (
          <span className="text-muted">{t("work.old", { which: which(shown) })}</span>
        )}
      </p>
      <div className="grid gap-3 empty:hidden [&:not(:empty)]:mb-4">{notes}</div>
      {body}
      {shown !== null && (
        <div
          aria-busy={text !== null}
          className={`grid gap-x-6 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_286px] ${text !== null && !isCurrent ? "opacity-50" : ""}`}
        >
          <div className="min-[1000px]:order-last min-[1000px]:border-l min-[1000px]:border-line min-[1000px]:pl-6">
            <Chances result={shown.result} model={model} />
            <div className="max-[999px]:hidden">
              <Ground done={shown} model={model} />
            </div>
          </div>
          <div className="min-w-0">
            {shape === "table" ? (
              <DayTable result={shown.result} model={model} isPhone={false} />
            ) : shape === "lines" ? (
              <WithLines key={`${shown.id} ${model}`} done={shown} model={model} store={store} />
            ) : (
              <WideChart done={shown} model={model} lines={null} />
            )}
          </div>
          <div className="max-w-120 min-[1000px]:hidden">
            <Ground done={shown} model={model} />
          </div>
        </div>
      )}
    </>
  );
}

const Ground = ({ done, model }: { done: Done; model: Model }) => {
  const t = useTranslations("simulation.assumptions");
  return (
    <section className="min-[1000px]:mt-6">
      <h2 className="mb-1.5 font-bold">{t("title")}</h2>
      <Assumptions result={done.result} />
      <div className="mt-3">
        <Tails result={done.result} model={model} />
      </div>
    </section>
  );
};

function WideChart({ done, model, lines }: { done: Done; model: Model; lines: Lines | null }) {
  const drawn = useDrawn(done);
  const [point, setPoint] = useState<number | null>(null);
  if (drawn.state !== "ready") {
    return <State of={drawn} />;
  }
  const { note, ...data } = drawn.data;
  return (
    <>
      <Chart
        key={done.id}
        {...data}
        {...{ model, lines, point, setPoint }}
        symbol={done.asset.symbol}
        result={done.result}
        isPhone={false}
      />
      {note && <p className="mt-2 text-sm text-muted">{note}</p>}
    </>
  );
}

/** Asked for only here, so never on a phone and never before somebody wants to see them. */
function WithLines({ done, model, store }: { done: Done; model: Model; store: Store }) {
  const t = useTranslations("simulation.paths");
  const answer = useAnswer(["paths", done.id, model], (api, signal) =>
    api.GET("/api/v1/montecarlo/{price_id}/paths", {
      params: { path: { price_id: done.id }, query: { model } },
      signal,
    }),
  );
  if (answer.state !== "ready") {
    const isGone = answer.state === "problem" && answer.problem.status === 404;
    return isGone ? (
      <Note kind="warn" role="alert" button={<Again store={store} />}>
        {t("NOT_KEPT")}
      </Note>
    ) : (
      <State of={answer} />
    );
  }
  const { paths, notes } = answer.data.data;
  if (paths === null) {
    const why = notes.paths?.empty;
    return (
      <Note kind="warn" role="alert" button={<Again store={store} />}>
        {t(why === "NOT_RECORDED" || why === "PURGED" ? why : "NOT_KEPT")}
      </Note>
    );
  }
  return <WideChart done={done} model={model} lines={paths} />;
}

// --- phone

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-b border-line-soft">
      <summary className="flex min-h-12.5 cursor-pointer list-none items-center justify-between font-bold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden className="size-4.5 text-muted group-open:rotate-180" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

function PhonePage({ store, now, notes, body, rows }: Shared & { rows: ReactNode }) {
  const t = useTranslations("simulation");
  const { shown, model } = now;
  return (
    <>
      <div className="-mx-6 border-y border-line bg-surface px-6 pt-2.5 pb-3">
        <div className="grid gap-3 empty:hidden [&:not(:empty)]:mb-3">{notes}</div>
        {body}
        {shown !== null && <PhoneResult key={shown.id} done={shown} now={now} />}
        <div className="mt-2.5">
          <HorizonButtons store={store} now={now} />
        </div>
      </div>
      {shown !== null && (
        <div className="border-b border-line-soft py-2.5">
          <Legend />
        </div>
      )}
      {rows}
      {shown !== null && (
        <>
          <div className="border-b border-line-soft py-2.5">
            <Tails result={shown.result} model={model} />
          </div>
          <Fold title={t("table.open")}>
            <DayTable result={shown.result} model={model} isPhone />
          </Fold>
          <Fold title={t("assumptions.title")}>
            <Assumptions result={shown.result} />
            <p className="mt-3 text-sm text-muted">{t("chart.axis")}</p>
          </Fold>
        </>
      )}
    </>
  );
}

/** Over the chart is the chance, or the day that a finger points at, or what is going on. */
function PhoneResult({ done, now }: { done: Done; now: Now }) {
  const t = useTranslations("simulation");
  const which = useWhich();
  const drawn = useDrawn(done);
  const [point, setPoint] = useState<number | null>(null);
  const text = useWorkText()(now.work);
  const { model, isCurrent } = now;
  const past = drawn.state === "ready" ? drawn.data.past : NO_PAST;
  const reading = useReading(done.result, model, past)(point ?? 0);
  const [first, , last] = reading.rows;
  const isOld = !isCurrent && (text !== null || now.issue !== null);
  return (
    <>
      <div className="min-h-14">
        <div role="status">
          {text !== null && (
            <>
              <p className="text-lg font-bold">{text}</p>
              {!isCurrent && (
                <p className="text-sm text-muted">{t("work.old_chart", { which: which(done) })}</p>
              )}
            </>
          )}
        </div>
        {text !== null ? null : point !== null ? (
          <>
            <p>
              <strong className="text-lg">{reading.title}</strong> {first?.join(" ")}
            </p>
            {last && (
              <p className="text-sm text-muted">{last.join(" ")}</p>
            )}
          </>
        ) : (
          <>
            {isOld && <p className="text-sm text-muted">{t("work.old", { which: which(done) })}</p>}
            <ChanceLines result={done.result} model={model} />
          </>
        )}
      </div>
      <div className={`mt-2 ${text !== null && !isCurrent ? "opacity-50" : ""}`}>
        {drawn.state !== "ready" ? (
          <State of={drawn} />
        ) : (
          <>
            <Chart
              past={drawn.data.past}
              yearDays={drawn.data.yearDays}
              {...{ model, point, setPoint }}
              symbol={done.asset.symbol}
              result={done.result}
              lines={null}
              isPhone
            />
            {drawn.data.note && <p className="mt-1 text-sm text-muted">{drawn.data.note}</p>}
          </>
        )}
      </div>
    </>
  );
}
