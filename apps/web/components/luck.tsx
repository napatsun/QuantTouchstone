"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { inLanguage } from "../i18n/languages";
import { formatGain, formatMoney } from "../lib/format";
import { gain, LANDING, LAST, type Line, loadLines, money } from "../lib/landing";
import { BUTTON, Button } from "./button";
import { Choices } from "./choice";
import { LuckChart } from "./luck-chart";
import { LuckTable } from "./luck-table";

const { counts, days, years, strategies } = LANDING;
const DONE = counts.length - 1;
const STAGE_MS = 400; // the whole count takes 2.4 seconds

/** From here on there is room for all lines, and no phone loads them. */
const WIDE = "(min-width: 768px)";
function onWidth(listener: () => void) {
  const query = matchMedia(WIDE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

type Loaded = Line[] | "no" | "loading" | "failed";

/** All lines, loaded when they are asked for and kept after that. */
function useLines(): [Loaded, () => void] {
  const [lines, setLines] = useState<Loaded>("no");
  const leaving = useRef<AbortController>(null);
  useEffect(() => () => leaving.current?.abort(), []);
  function load() {
    if (lines !== "no" && lines !== "failed") {
      return;
    }
    const { signal } = (leaving.current = new AbortController());
    setLines("loading");
    loadLines(signal).then(
      (all) => signal.aborted || setLines(all),
      () => signal.aborted || setLines("failed"),
    );
  }
  return [lines, load];
}

const Key = ({ sample, children }: { sample: string; children: ReactNode }) => (
  <li className="flex items-center gap-2">
    <span aria-hidden className={`w-5 ${sample}`} />
    {children}
  </li>
);

/**
 * "Skill or luck?" (spec 09, section 6). The line looks good, and then it is the best of 1,000 random
 * ones. It needs no API. Before the answer nothing in the page says it, also not to a screen reader.
 */
export function Luck() {
  const t = useTranslations("luck");
  const language = useLocale();
  /** The place in `counts`. Null before anything was compared. */
  const [stage, setStage] = useState<number | null>(null);
  const [view, setView] = useState<"bands" | "lines">("bands");
  const [isTable, setIsTable] = useState(false);
  const [lines, load] = useLines();
  const isWide = useSyncExternalStore(onWidth, () => matchMedia(WIDE).matches, () => false);
  const table = useId();

  const isCounting = stage !== null && stage < DONE;
  const isDone = stage === DONE;
  useEffect(() => {
    if (!isCounting) {
      return;
    }
    const timer = setTimeout(() => setStage(stage + 1), STAGE_MS);
    return () => clearTimeout(timer);
  }, [stage, isCounting]);

  function press() {
    if (isDone) {
      setStage(null);
      setView("bands");
    } else if (!isCounting) {
      setStage(matchMedia("(prefers-reduced-motion: reduce)").matches ? DONE : 0);
    }
  }
  function choose(next: "bands" | "lines") {
    setView(next);
    if (next === "lines") {
      load();
    }
  }

  const now = stage === null ? undefined : counts[stage];
  const all = isDone && isWide && view === "lines" && typeof lines === "object" ? lines : null;
  const hasFailed = view === "lines" && lines === "failed";
  const start = formatMoney(LANDING.start).replace(".0", "");
  return (
    <section
      aria-label={t("label")}
      className="-mx-6 mt-9 overflow-hidden border-y border-line bg-surface md:mx-0 md:rounded-card md:border-x"
    >
      <div className="flex flex-wrap justify-between gap-x-10 gap-y-5 px-6 pt-6 pb-4 md:px-7">
        <div className="min-w-0 grow basis-80">
          <div className="min-h-37 md:min-h-28">
            {/* Only the answer is read out, and only once it is there. */}
            <div role="status">
              {isDone && (
                <>
                  <h2 lang="en" className="font-display text-answer tracking-[-0.02em]">
                    <span className="highlight-luck">Just luck.</span>
                  </h2>
                  <p className="mt-1 text-lead text-muted">
                    <b className="text-text">{t("answer")}</b> {t("reason", { strategies })}
                  </p>
                </>
              )}
            </div>
            {!isDone && (
              <>
                <h2 className="text-question font-bold">{t(isCounting ? "counting" : "question")}</h2>
                <p className="mt-1 text-lead text-muted">
                  {now ? t("counted", { count: now.count, strategies }) : t("question_text")}
                </p>
              </>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button kind={isDone ? "other" : "work"} onClick={press}>
              {isDone ? t("again") : t("compare", { strategies })}
            </Button>
            {isDone && (
              <Link
                href={inLanguage(language, "/check")}
                className={`${BUTTON.work} inline-flex items-center`}
              >
                {t("own_trades")}
              </Link>
            )}
          </div>
        </div>
        <div className="flex flex-col justify-between gap-3 md:items-end md:text-right">
          <div>
            <p className="inline-block rounded-control border border-control px-2 text-sm font-bold">
              {t("simulated")}
            </p>
            <p className="mt-1 text-muted">{t("example", { days, years })}</p>
            <p className="text-figure font-bold">{formatGain(gain(LANDING.line[LAST]))}</p>
            <p className="text-muted">
              {t("unit", { start, end: formatMoney(money(LANDING.line[LAST])) })}
            </p>
          </div>
          <div className="min-h-11.5 max-md:hidden">
            {isDone && (
              <Choices
                legend={t("view.label")}
                isLegendHidden
                value={view}
                onChoose={choose}
                choices={[
                  { value: "bands", text: t("view.bands") },
                  { value: "lines", text: t("view.lines") },
                ]}
              />
            )}
          </div>
        </div>
      </div>
      <div role="status" className="px-6 max-md:hidden md:px-7">
        {isDone && view === "lines" && lines === "loading" && (
          <p className="pb-3 text-muted">{t("view.loading")}</p>
        )}
        {isDone && hasFailed && (
          <p className="flex flex-wrap items-center gap-3 pb-3 text-warn">
            {t("view.failed")}
            <Button kind="other" onClick={load}>
              {t("view.retry")}
            </Button>
          </p>
        )}
      </div>
      <LuckChart random={now ? { ...now, isDone, lines: all } : null} />
      <div className="flex flex-col items-start gap-x-6 gap-y-2 border-t border-line-soft px-6 py-3 text-sm text-muted md:flex-row-reverse md:justify-between md:px-7">
        <Button
          kind="other"
          aria-expanded={isTable}
          aria-controls={isTable ? table : undefined}
          onClick={() => setIsTable(!isTable)}
        >
          <span className="whitespace-nowrap">{t(isTable ? "table.hide" : "table.show")}</span>
        </Button>
        <div className="py-2">
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            <Key sample="h-1 bg-strategy">{t("chart.strategy")}</Key>
            {now && all === null && (
              <>
                <Key sample="h-0.5 bg-random">{t("chart.median")}</Key>
                <Key sample="h-px bg-random">{t("chart.samples")}</Key>
                <Key sample="h-3.5 rounded-[3px] bg-random-50">{t("chart.half")}</Key>
                <Key sample="h-3.5 rounded-[3px] bg-random-90">90%</Key>
                <Key sample="h-3.5 rounded-[3px] bg-random-99">99%</Key>
              </>
            )}
          </ul>
          <p className="mt-1">
            {all === null
              ? t("chart.hint", { start })
              : t("chart.hint_lines", { strategies, start })}
          </p>
        </div>
      </div>
      {isTable && <LuckTable id={table} isDone={isDone} />}
    </section>
  );
}
