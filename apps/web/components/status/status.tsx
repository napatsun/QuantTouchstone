"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { useAnswer } from "../../lib/api/use-answer";
import { formatDate, formatDateTime } from "../../lib/format";
import { type DataStatus, hasInternalProblem, lastFetched, sortSources } from "../../lib/status/sources";
import { summarize } from "../../lib/status/summary";
import { Answer, Bone } from "../states";
import { OwnerBadge } from "../strip";
import { Approvals } from "./approvals";
import { Credits, List, ROW } from "./list";
import { Gaps, Notices } from "./notices";
import { useSentence, Words } from "./texts";

/** How old the data is and what waits for the owner (spec 09, section 6). */
export function Status() {
  const answer = useAnswer(["status"], (api, signal) => api.GET("/api/v1/status/data", { signal }));
  if (answer.state !== "ready") {
    return (
      <>
        <Top />
        <div className="pt-4">
          <Answer of={answer} skeleton={<Skeleton />}>
            {() => null}
          </Answer>
        </div>
      </>
    );
  }
  // Without the label "stale" of other pages: the sentence on top says up to which day there are prices.
  const { data, meta } = answer.data;
  return meta.is_demo ? <Demo data={data} /> : <Mine data={data} />;
}

const Top = ({ children }: { children?: ReactNode }) => {
  const t = useTranslations("status");
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 md:border-b md:border-line md:pb-3.5">
      <h1 className="text-title-phone font-bold md:text-title">{t("title")}</h1>
      <OwnerBadge />
      {children}
    </div>
  );
};

const Skeleton = () => (
  <div className="split:grid split:grid-cols-[minmax(0,1fr)_500px] split:gap-14">
    <div>
      <Bone className="h-8 w-4/5 md:h-11" />
      <Bone className="mt-2 h-8 w-3/5 md:h-11" />
      <Bone className="mt-8 h-24 w-full max-w-xl" />
    </div>
    <Bone className="mt-8 h-90 w-full split:mt-0" />
  </div>
);

/** The answer on the left and the days on the right. On a phone the answer comes first. */
const Columns = ({ left, right }: { left: ReactNode; right: ReactNode }) => (
  <div className="split:grid split:grid-cols-[minmax(0,1fr)_528px]">
    <div className="min-w-0 pt-1.5 md:pt-5 split:pr-10 split:pb-6">{left}</div>
    <div className="min-w-0 pt-7 split:border-l split:border-line split:pt-5 split:pb-6 split:pl-7">{right}</div>
  </div>
);

const Sentence = ({ children }: { children: string }) => (
  <p className="text-status font-bold text-pretty md:text-section md:leading-[1.4]">
    <Words>{children}</Words>
  </p>
);

function Demo({ data }: { data: DataStatus }) {
  const t = useTranslations("status");
  const language = useLocale();
  const source = data.sources.find(({ job }) => job === "demo_build");
  const state = source?.status === "succeeded" ? "ready" : source?.status === "partial" ? "failed" : source?.status;
  const known = state === "ready" || state === "running" || state === "failed" ? state : "never";
  return (
    <>
      <Top />
      <Columns
        left={
          <>
            <Sentence>{t(`demo.${known}`)}</Sentence>
            <p className="mt-2 max-w-xl text-muted"><Words>{t("demo.about")}</Words></p>
            {data.dividend_gaps.length > 0 && (
              <section className="mt-7">
                <h2 className="text-base font-bold"><Words>{t("demo.gaps")}</Words></h2>
                <p className="text-muted"><Words>{t("demo.gaps_about")}</Words></p>
                <Gaps gaps={data.dividend_gaps} />
              </section>
            )}
          </>
        }
        right={
          <section>
            <h2 className="text-base font-bold">{t("list.title")}</h2>
            <p className={ROW}>
              <span>
                {t("demo.row")} <span className="ml-1 text-sm text-muted">{t("demo.from")}</span>
              </span>
              <span className="ml-auto whitespace-nowrap">
                {source?.data_through ? formatDate(source.data_through, language) : t("list.never")}
              </span>
            </p>
          </section>
        }
      />
    </>
  );
}

function Mine({ data }: { data: DataStatus }) {
  const t = useTranslations("status");
  const language = useLocale();
  const [now] = useState(() => Date.now());
  const sentence = useSentence();
  const sorted = sortSources(data.sources);
  const summary = summarize(sorted, now);
  const fetched = lastFetched(sorted);
  const problems = sorted.internal.filter(hasInternalProblem).length;
  const isHosted = summary.kind === "said" && summary.head.kind === "none";
  const time = fetched !== null && t("fetched", { time: formatDateTime(fetched, language) });
  return (
    <>
      <Top>{time && <p className="ml-auto text-sm text-muted max-md:hidden">{time}</p>}</Top>
      <Columns
        left={
          <>
            <Sentence>{sentence(summary)}</Sentence>
            {isHosted && summary.tail?.kind !== "nothing_late" && (
              <p className="mt-1 text-muted"><Words>{t("summary.no_prices")}</Words></p>
            )}
            {problems > 0 && <p className="mt-1 text-muted"><Words>{t("summary.internal", { count: problems })}</Words></p>}
            <Approvals />
            <Notices data={data} sorted={sorted} />
          </>
        }
        right={<List sorted={sorted} bytes={data.database_bytes} time={time || null} />}
      />
      <Credits sources={data.sources} />
    </>
  );
}
