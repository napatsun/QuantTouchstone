"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { type ComponentProps, type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { inLanguage } from "../i18n/languages";
import { formatGain, formatMoney } from "../lib/format";
import { dayOf, gain, LANDING, LAST, type Line, loadLines, money } from "../lib/landing";
import { BUTTON, Button } from "./button";
import { Choices } from "./choice";
import { LuckChart } from "./luck-chart";
import { LuckTable } from "./luck-table";

const { counts, days, years, strategies } = LANDING;
const DONE = counts.length - 1;
const STAGE_MS = 400; // the whole count takes 2.4 seconds

/** From here on there is room for all lines, and no phone loads them. The same as `md` in Tailwind. */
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

/** What the line is, on a phone. Always as high, so that nothing below it moves. */
const LineName = ({ className = "", ...rest }: ComponentProps<"p">) => (
  <p
    {...rest}
    className={`flex h-6.5 items-center gap-1.5 whitespace-nowrap before:h-1 before:w-4 before:rounded-full before:bg-strategy max-[374px]:text-sm max-[359px]:before:hidden md:hidden ${className}`}
  />
);

/** A color of the ranges, on a phone. */
const Range = ({ color, children }: { color: string; children: ReactNode }) => (
  <span className="flex items-center gap-[3px] min-[375px]:gap-1.5">
    <span aria-hidden className={`size-3 rounded-[2px] border border-random ${color}`} />
    {children}
  </span>
);

/**
 * "Skill or luck?" (spec 09, section 6). The line looks good, and then it is the best of 1,000 random
 * ones. It needs no API. Before the answer nothing in the page says it, also not to a screen reader.
 *
 * The HTML of the server has what a phone shows and what a wide screen shows, and CSS hides one. As
 * soon as the page runs, only the one that is seen exists, so the answer is there once.
 */
export function Luck() {
  const t = useTranslations("luck");
  const language = useLocale();
  /** The place in `counts`. Null before anything was compared. */
  const [stage, setStage] = useState<number | null>(null);
  const [view, setView] = useState<"bands" | "lines">("bands");
  const [isTable, setIsTable] = useState(false);
  const [lines, load] = useLines();
  const isWide = useSyncExternalStore(onWidth, () => matchMedia(WIDE).matches, () => null);
  const [onPhone, onWide] = [isWide !== true, isWide !== false];
  /** Where somebody points at the chart. */
  const [point, setPoint] = useState<number | null>(null);
  const table = useId();

  const isCounting = stage !== null && stage < DONE;
  const isDone = stage === DONE;
  useEffect(() => {
    if (!isCounting) {
      return;
    }
    const timer = setTimeout(() => {
      setStage(stage + 1);
      if (stage + 1 === DONE && isWide === false) {
        setPoint(null); // it would stand where the answer has to be
      }
    }, STAGE_MS);
    return () => clearTimeout(timer);
  }, [stage, isCounting, isWide]);

  function press() {
    if (isCounting) {
      return;
    }
    setPoint(null);
    if (isDone) {
      setStage(null);
      setView("bands");
    } else {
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
  /** On a phone the day and its gain stand where the name and the gain of the line are. */
  const held = isWide === false ? point : null;
  const start = formatMoney(LANDING.start).replace(".0", "");
  return (
    <section
      aria-label={t("label")}
      className="-mx-6 mt-3.5 overflow-hidden border-y border-line bg-surface max-md:flex max-md:flex-col max-md:pb-3 md:mx-0 md:mt-9 md:rounded-card md:border-x"
    >
      {/* On a phone these blocks are rows of the section, with the chart above the buttons. */}
      <div className="flex-wrap justify-between gap-x-10 gap-y-5 px-7 pt-6 pb-4 max-md:contents md:flex">
        <div className="min-w-0 grow basis-80 max-md:contents">
          <div className="relative max-md:order-1 max-md:px-6 max-md:pt-3 md:min-h-28">
            {/* Only the answer is read out, and only once it is there. */}
            <div role="status">
              {isDone && (
                <>
                  <h2
                    lang="en"
                    className="font-display text-answer tracking-[-0.02em] max-md:flex max-md:h-11 max-md:items-center max-md:text-answer-phone"
                  >
                    <span className="highlight-luck">Just luck.</span>
                  </h2>
                  {onWide && (
                    <p className="mt-1 text-lead text-muted max-md:hidden">
                      <b className="text-text">{t("answer")}</b> {t("reason", { strategies })}
                    </p>
                  )}
                  {onPhone && (
                    // It stays for a screen reader, which would else hear it again after every tap.
                    <LineName className={`mt-0.5 font-bold ${held === null ? "" : "opacity-0"}`}>
                      {t("phone.winner", { strategies })}
                    </LineName>
                  )}
                </>
              )}
            </div>
            {!isDone && (
              <>
                <h2 className="text-question font-bold max-md:flex max-md:h-11 max-md:items-center max-md:text-question-phone max-md:whitespace-nowrap">
                  {t(!isCounting ? "question" : isWide ? "counting" : "phone.counting")}
                </h2>
                {onWide && (
                  <p className="mt-1 text-lead text-muted max-md:hidden">
                    {now ? t("counted", { count: now.count, strategies }) : t("question_text")}
                  </p>
                )}
                {onPhone && (
                  <LineName className={`mt-0.5 text-muted ${held === null ? "" : "opacity-0"}`}>
                    {t("phone.strategy")}
                  </LineName>
                )}
              </>
            )}
            {held !== null && (
              <LineName aria-hidden className="absolute bottom-0 left-6 text-muted">
                {t("chart.day", { day: dayOf(held), days })}
              </LineName>
            )}
          </div>
          <div className="flex gap-2.5 max-md:order-4 max-md:mt-2.5 max-md:px-6 max-md:*:min-h-12 max-md:*:whitespace-nowrap max-md:*:last:grow max-[359px]:*:px-3 max-[359px]:*:text-sm md:mt-4 md:flex-wrap md:gap-3">
            <Button
              kind={isDone ? "other" : "work"}
              // On a phone the count stands on it. A screen reader hears only the answer.
              aria-label={isCounting ? t("compare", { strategies }) : undefined}
              onClick={press}
            >
              {isDone
                ? t("again")
                : now && !isWide
                  ? t("counted", { count: now.count, strategies })
                  : t("compare", { strategies })}
            </Button>
            {isDone && (
              <Link
                href={inLanguage(language, "/check")}
                className={`${BUTTON.work} inline-flex items-center max-md:justify-center`}
              >
                {t("own_trades")}
              </Link>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end justify-between gap-3 text-right max-md:contents">
          <div className="max-md:order-2 max-md:px-6 max-md:text-left">
            {onWide && (
              <div className="max-md:hidden">
                <p className="inline-block rounded-control border border-control px-2 text-sm font-bold">
                  {t("simulated")}
                </p>
                <p className="mt-1 text-muted">{t("example", { days, years })}</p>
              </div>
            )}
            <p className="text-figure font-bold max-md:text-figure-phone max-md:whitespace-nowrap">
              {formatGain(gain(LANDING.line[held ?? LAST]))}
              {onPhone && (
                <span className="text-sm font-normal text-muted md:hidden">
                  {" "}
                  {held === null ? t("phone.span", { years }) : t("phone.since")}
                </span>
              )}
            </p>
            {onWide && (
              <p className="text-muted max-md:hidden">
                {t("unit", { start, end: formatMoney(money(LANDING.line[LAST])) })}
              </p>
            )}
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
      <LuckChart
        random={now ? { ...now, isDone, lines: all } : null}
        point={point}
        setPoint={setPoint}
        isPhone={isWide === false}
      />
      <div className="flex min-h-11 flex-row-reverse items-start justify-between gap-x-6 gap-y-2 text-sm text-muted max-md:order-5 max-md:mx-6 max-md:mt-1.5 max-md:items-center max-md:gap-x-2 max-[359px]:min-h-16.5 md:border-t md:border-line-soft md:px-7 md:py-3">
        <Button
          kind="other"
          aria-expanded={isTable}
          aria-controls={isTable ? table : undefined}
          onClick={() => setIsTable(!isTable)}
          className="whitespace-nowrap max-md:min-w-11 max-md:border-0 max-md:px-0 max-md:text-right max-md:font-normal max-md:text-text max-md:underline max-md:decoration-control max-md:underline-offset-4 max-md:hover:text-link"
        >
          {onPhone && (
            <span className="md:hidden">{t(isTable ? "phone.hide" : "phone.show")}</span>
          )}
          {onWide && (
            <span className="max-md:hidden">{t(isTable ? "table.hide" : "table.show")}</span>
          )}
        </Button>
        {onPhone && (
          <div className="leading-[22px] md:hidden">
            {now ? (
              <>
                <p className="flex flex-wrap gap-x-[5px] min-[375px]:gap-x-[9px]">
                  {t("phone.ranges")}
                  <Range color="bg-random-50">50%</Range>
                  <Range color="bg-random-90">90%</Range>
                  <Range color="bg-random-99">99%</Range>
                </p>
                <p className="flex items-center gap-1.5 before:h-0.5 before:w-3.5 before:bg-random">
                  {t("phone.median")}
                </p>
              </>
            ) : (
              <p>{t("phone.hint")}</p>
            )}
          </div>
        )}
        {onWide && (
          <div className="py-2 max-md:hidden">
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
        )}
      </div>
      {isTable && <LuckTable id={table} isDone={isDone} />}
    </section>
  );
}
