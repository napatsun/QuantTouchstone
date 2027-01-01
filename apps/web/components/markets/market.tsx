"use client";

import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import { choice } from "../../lib/api/choice";
import type { Meta } from "../../lib/api/client";
import { isHosted } from "../../lib/api/server";
import { type Answer as AnswerOf, useAnswer } from "../../lib/api/use-answer";
import { useView } from "../../lib/api/view";
import { formatChange, formatDate } from "../../lib/format";
import { type Period, PERIODS, type Query, readQuery, type View, VIEWS, writeQuery } from "../../lib/markets/query";
import { capDayOf, type Heatmap } from "../../lib/markets/stocks";
import { FIELD, useWidth } from "../backtest/parts";
import { Button } from "../button";
import { Choices } from "../choice";
import { Answer, Bone, Empty } from "../states";
import { OwnerBadge } from "../strip";
import { MarketMap } from "./map";
import { Side } from "./side";
import { StockTable } from "./table";
import { useStockName } from "./texts";

type Body = { data: Heatmap; meta: Meta };

export function MarketOfAddress() {
  return <Market search={useSearchParams().toString()} />;
}

/** The whole market at a glance (spec 01, F-01; spec 09, section 6). */
export function Market({ search }: { search: string }) {
  const { period, view } = readQuery(search);
  const whose = useView();
  // The period is a part of the key: while another one loads, no old number is under its name.
  const answer = useAnswer<Body>(["heatmap", period], (api, signal) =>
    api.GET("/api/v1/markets/heatmap", { params: { query: { period } }, signal }),
  );
  const go = (changes: Partial<Query>) =>
    window.history.replaceState(null, "", window.location.pathname + writeQuery(search, changes) + window.location.hash);
  const isMissing = answer.state === "problem" && answer.problem.status === 404 && whose === "mine";
  return (
    <>
      <Top answer={answer} period={period} view={view} go={go} />
      {isMissing ? (
        <NoPrices />
      ) : (
        <Answer
          of={answer}
          skeleton={<Skeleton />}
          empty={{ is: ({ data }) => data.items.every(({ price }) => price === null), show: <NoPrices /> }}
        >
          {(body) => <Shown key={whose} body={body} view={view} />}
        </Answer>
      )}
    </>
  );
}

const Skeleton = () => (
  <div className="grid gap-x-7 min-[1000px]:grid-cols-[minmax(0,1fr)_284px]">
    <div>
      <Bone className="h-24 w-60 md:h-14" />
      <Bone className="mt-2 h-155 w-full md:h-135" />
    </div>
    <Bone className="h-135 w-full max-[999px]:hidden" />
  </div>
);

/** In `hosted` there is no price of Alpaca for anybody (spec 05, section 1). Say so, and draw nothing. */
function NoPrices() {
  const t = useTranslations("markets.no_prices");
  const isMine = useView() === "mine";
  const [hosted, setHosted] = useState(false);
  useEffect(() => {
    let isHere = true;
    void isHosted().then((found) => isHere && setHosted(found));
    return () => {
      isHere = false;
    };
  }, []);
  return (
    <Empty
      title={t("title")}
      text={t(!isMine ? "demo" : hosted ? "hosted" : "local")}
      button={
        isMine ? (
          <Button kind="work" onClick={() => choice.choose("demo")}>
            {t("to_demo")}
          </Button>
        ) : undefined
      }
    />
  );
}

function Top(props: { answer: AnswerOf<Body>; period: Period; view: View; go: (changes: Partial<Query>) => void }) {
  const t = useTranslations("markets");
  const { answer, period, go } = props;
  const isPhone = useWidth() === "phone";
  const views = VIEWS.filter((one) => isPhone || one !== "groups");
  const view = views.includes(props.view) ? props.view : "map";
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-line max-md:mb-2 md:border-b md:pb-3.5">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 max-md:w-full">
        <h1 className="text-title-phone font-bold md:text-title">{t("title")}</h1>
        <div className="text-muted max-md:w-full max-md:text-sm">
          {answer.state === "ready" ? (
            <Against map={answer.data.data} />
          ) : answer.state === "loading" ? (
            <Bone className="my-0.5 h-5 w-64 max-w-full" />
          ) : null}
        </div>
        <OwnerBadge />
      </div>
      <div className="flex items-center gap-x-3 max-md:w-full max-md:flex-col max-md:items-stretch">
        <div className="whitespace-nowrap md:w-92 max-[359px]:text-sm">
          <Choices
            legend={t("period")}
            isLegendHidden
            isWide
            value={period}
            choices={PERIODS.map((value) => ({ value, text: t(`periods.${value}`) }))}
            onChoose={(next) => go({ period: next })}
          />
        </div>
        <div className="relative flex min-h-11 items-center border-line md:rounded-field has-focus-visible:outline-2 has-focus-visible:outline-link max-md:border-b">
          <label htmlFor="market-view" className="grow text-muted md:sr-only">
            {t("view")}
          </label>
          <span aria-hidden className="font-bold md:hidden">
            {t(`views.${view}`)}
          </span>
          <ChevronDown aria-hidden className="ml-2 size-4.5 text-muted md:hidden" />
          <select
            id="market-view"
            value={view}
            onChange={(event) => go({ view: event.target.value as View })}
            className={`${FIELD} max-md:absolute max-md:inset-0 max-md:cursor-pointer max-md:opacity-0`}
          >
            {views.map((value) => (
              <option key={value} value={value}>
                {t(`views.${value}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

/** What the market as a whole did. SPY is a fund, and is never called the index. */
function Against({ map }: { map: Heatmap }) {
  const t = useTranslations("markets");
  const language = useLocale();
  const nameOf = useStockName();
  const { benchmark, reference_day: day, period } = map;
  const through = day === null ? t("against.no_day") : t("against.through", { day: formatDate(day, language) });
  if (benchmark === null) {
    return <p>{through}</p>;
  }
  const name =
    benchmark.asset_class === "index" && benchmark.name_en !== null
      ? nameOf({ name_en: benchmark.name_en, name_th: benchmark.name_th })
      : t("against.fund", { symbol: benchmark.symbol });
  if (benchmark.change === null) {
    return (
      <p>
        {t("against.none", { name })} {through}
      </p>
    );
  }
  const values = {
    name,
    change: formatChange(benchmark.change),
    period: t(`in.${period}`),
    b: (text: ReactNode) => <strong className="text-text">{text}</strong>,
  };
  return benchmark.as_of !== null && benchmark.as_of !== day ? (
    <p>
      {t.rich("against.other_day", { ...values, day: formatDate(benchmark.as_of, language) })}{" "}
      {day !== null && t("against.stocks_through", { day: formatDate(day, language) })}
    </p>
  ) : (
    <p>
      {t.rich("against.same_day", values)} {through}
    </p>
  );
}

function Shown({ body, view }: { body: Body; view: View }) {
  const isPhone = useWidth() === "phone";
  const { data: map, meta } = body;
  const groups = <Side map={map} />;
  if (isPhone && view === "groups") {
    return (
      <>
        {groups}
        <Ground map={map} meta={meta} />
      </>
    );
  }
  return (
    <div className="grid gap-x-7 gap-y-8 min-[1000px]:grid-cols-[minmax(0,1fr)_284px]">
      <div className="min-w-0">
        {view === "table" ? <StockTable map={map} isPhone={isPhone} /> : <MarketMap map={map} isPhone={isPhone} />}
        {isPhone && <Ground map={map} meta={meta} />}
      </div>
      {!isPhone && (
        <div className="min-[1000px]:border-l min-[1000px]:border-line min-[1000px]:pl-7">
          {groups}
          <Ground map={map} meta={meta} />
        </div>
      )}
    </div>
  );
}

/** What the numbers are made of. */
function Ground({ map, meta }: { map: Heatmap; meta: Meta }) {
  const t = useTranslations("markets.ground");
  const names = useTranslations("markets.sources");
  const language = useLocale();
  const { counts, reference_day: day, items } = map;
  const capDay = capDayOf(items);
  const sources = meta.sources.map((code) => {
    const key = code as Parameters<typeof names>[0];
    return names.has(key) ? names(key) : code;
  });
  return (
    <div className="mt-5 grid gap-1.5 text-sm text-muted">
      <p>
        {day === null ? t("closing") : t("closing_day", { day: formatDate(day, language) })}{" "}
        {t("complete", { count: counts.members - counts.incomplete, members: counts.members })}
      </p>
      {counts.without_market_cap > 0 && <p>{t("no_cap", { count: counts.without_market_cap })}</p>}
      {counts.other_day > 0 && <p>{t("other_day", { count: counts.other_day })}</p>}
      {capDay !== null && capDay !== day && <p>{t("cap_day", { day: formatDate(capDay, language) })}</p>}
      <p>{t("sources", { names: sources.join(", ") })}</p>
    </div>
  );
}
