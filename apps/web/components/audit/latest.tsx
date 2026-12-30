"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { useAnswer } from "../../lib/api/use-answer";
import { useView } from "../../lib/api/view";
import { TAB_AGAIN } from "../navigation";
import { Answer, Empty } from "../states";
import { LoadedReport, PageHeading, Skeleton, ToBacktest } from "./report";

let opened = 0;

/**
 * The latest report of the view. It is chosen once, so nothing changes below somebody who reads.
 * Opening the page again, or pressing its tab again, chooses anew. The address stays as it is, so the
 * way back of the browser is not caught here.
 */
export function LatestReport() {
  const view = useView();
  const [turn, setTurn] = useState(() => ++opened);
  useEffect(() => {
    const again = () => setTurn(++opened);
    window.addEventListener(TAB_AGAIN, again);
    return () => window.removeEventListener(TAB_AGAIN, again);
  }, []);
  return (
    <>
      <PageHeading />
      <Latest key={`${view} ${turn}`} turn={turn} />
    </>
  );
}

function Latest({ turn }: { turn: number }) {
  const t = useTranslations("report.empty");
  const [chosen, setChosen] = useState<string | null>(null);
  const answer = useAnswer(["latest-audit", turn], (api, signal) =>
    api.GET("/api/v1/audits", { params: { query: { limit: 1 } }, signal }),
  );
  const newest = answer.state === "ready" ? (answer.data.data.items[0]?.id ?? null) : null;
  if (chosen === null && newest !== null) {
    setChosen(newest);
  }
  // Also when the login is over: then the report itself says so.
  if (chosen !== null) {
    return <LoadedReport id={chosen} />;
  }
  return (
    <Answer of={answer} skeleton={<Skeleton />}>
      {() => <Empty title={t("title")} text={t("text")} button={<ToBacktest />} />}
    </Answer>
  );
}
