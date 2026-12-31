"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";

import type { Format } from "../../lib/check/columns";
import { goTo } from "../../lib/check/history";
import { type FileProblem, type Work, work } from "../../lib/check/store";
import { LINK, RUN } from "../backtest/parts";

const OTHER = "min-h-11.5 rounded-field border border-line px-4 hover:text-link";

export function useFileProblem(): (problem: FileProblem) => string {
  const [own, all] = [useTranslations("check.pick.problems"), useTranslations("tradecheck.problems")];
  return (problem) =>
    problem === "NOT_READ" || problem === "ONE_FILE" || problem === "SAMPLE" ? own(problem) : all(problem);
}

/** The button of the browser for files, behind one of ours. */
export function FileButton(props: { className: string; children: ReactNode; onChosen?: () => void }) {
  const t = useTranslations("check.pick");
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={props.className} onClick={() => input.current?.click()}>
        {props.children}
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        aria-label={t("label")}
        onChange={async (event) => {
          const chosen = Array.from(event.target.files ?? []);
          event.target.value = ""; // the same file can be chosen again after a correction
          if (await work.choose(chosen)) {
            props.onChosen?.();
          }
        }}
      />
    </>
  );
}

const toColumns = () => goTo(2);
const trySample = async (format: Format) => {
  if (await work.chooseSample(format)) {
    toColumns();
  }
};

export function PickStep({ now }: { now: Work }) {
  const t = useTranslations("check");
  const problemText = useFileProblem();
  const [isOver, setIsOver] = useState(false);
  const kind = (format: Format) => (
    <div className="border-line-soft py-3 not-last:border-b">
      <h3 className="font-bold">{t(`formats.${format}`)}</h3>
      <p className="text-muted">{t(`pick.kinds.${format}`)}</p>
      <p className="mt-1.5 flex flex-wrap gap-x-6 gap-y-3">
        <a href={`/samples/${format}.csv`} download={`${format}.csv`} className={LINK}>
          {t("pick.kinds.download", { name: `${format}.csv` })}
        </a>
        {format === "equity" && (
          <button type="button" className={LINK} onClick={() => void trySample("equity")}>
            {t("pick.kinds.try")}
          </button>
        )}
      </p>
    </div>
  );
  return (
    <div className="grid phone:**:scroll-mb-20 split:grid-cols-[minmax(0,1fr)_372px]">
      <div className="min-w-0 pt-4 pb-6 split:border-r split:border-line split:pr-7">
        <div
          data-drop
          onDragOver={(event) => {
            event.preventDefault();
            setIsOver(true);
          }}
          onDragLeave={(event) =>
            event.currentTarget.contains(event.relatedTarget as Node | null) || setIsOver(false)
          }
          onDrop={async (event) => {
            event.preventDefault();
            setIsOver(false);
            if (await work.choose(event.dataTransfer.files)) {
              toColumns();
            }
          }}
          className={`wide:rounded-field wide:border wide:border-dashed wide:p-8 ${isOver ? "wide:border-text wide:bg-strip" : "wide:border-control"}`}
        >
          <h2 className="text-lg font-bold phone:hidden">{t("pick.drop")}</h2>
          <p className="text-muted phone:hidden">{t("pick.limits")}</p>
          <div className="flex flex-wrap gap-2.5 wide:mt-4">
            <FileButton className={`${RUN} phone:min-h-13.5 phone:w-full`} onChosen={toColumns}>
              <span className="phone:hidden">{t("pick.choose")}</span>
              <span className="wide:hidden">{t("pick.choose_phone")}</span>
            </FileButton>
            <button
              type="button"
              className={`${OTHER} phone:order-last`}
              onClick={() => void trySample("trades")}
            >
              {t("pick.sample")}
            </button>
            <p className="w-full wide:mt-1.5">
              <span className="font-bold">{t("not_stored")}</span>{" "}
              <span className="text-muted wide:hidden">{t("pick.limits")}</span>
            </p>
          </div>
          <div role="status" className="empty:hidden">
            {now.isReading && <p className="mt-2 text-muted">{t("pick.reading")}</p>}
          </div>
          {now.fileProblem !== null && (
            <p role="alert" className="mt-2 text-loss">
              {problemText(now.fileProblem)}
            </p>
          )}
          {now.file !== null && (
            <p className="mt-3">
              <span className="wrap-anywhere text-muted">
                {t("pick.chosen", { name: shortName(now.file.name) })}
              </span>{" "}
              <button type="button" className={LINK} onClick={toColumns}>
                {t("pick.continue")}
              </button>
            </p>
          )}
        </div>
        <section className="pt-6">
          <h2 className="font-bold max-md:text-lead">{t("pick.questions.title")}</h2>
          <ul className="mt-1.5 grid wide:grid-cols-2 wide:gap-x-6">
            {(["luck", "few", "costs", "drawdown"] as const).map((one) => (
              <li key={one} className="border-t border-line-soft py-2 max-md:py-3">
                {t(`pick.questions.${one}`)}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="min-w-0 split:pt-4 split:pl-7">
        <h2 className="text-lead font-bold phone:border-b phone:border-line-soft phone:pb-2">
          {t("pick.kinds.title")}
        </h2>
        {kind("trades")}
        {kind("equity")}
      </section>
    </div>
  );
}

const LONGEST = 60;
export const shortName = (name: string): string => {
  const letters = Array.from(name);
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST).join("")}…` : name;
};
