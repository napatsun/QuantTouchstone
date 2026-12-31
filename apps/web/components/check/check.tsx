"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { openHistory, startAgain } from "../../lib/check/history";
import { ColumnsStep } from "./columns";
import { PickStep } from "./pick";
import { ResultStep } from "./result";
import { useWork } from "./steps";

/** Trade Check in three steps (spec 09, section 6). */
export function Check() {
  const t = useTranslations("check");
  const now = useWork();
  const { step } = now;
  const title = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  useEffect(() => openHistory(), []);

  // A new step is like a new page: it starts at the top, and a screen reader hears its name.
  useEffect(() => {
    if (shown.current !== step) {
      shown.current = step;
      window.scrollTo(0, 0);
      title.current?.focus({ preventScroll: true });
    }
  }, [step]);

  // A file that is dropped beside the frame would open in the place of this page.
  useEffect(() => {
    const stop = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  return (
    <>
      <div
        className={
          step === 3 && now.result !== null
            ? "sr-only"
            : `mb-3.5 flex flex-wrap items-baseline gap-x-4 max-md:mb-0 md:mb-0 md:border-b md:border-line md:pb-3.5 ${step === 2 ? "phone:sr-only" : ""}`
        }
      >
        <h1 ref={title} tabIndex={-1} className="text-title-phone font-bold outline-none md:text-title">
          {t("title")}
          {step === 3 && <span>: {t("result.heading")}</span>}
        </h1>
        <p className="text-muted">{t("text")}</p>
      </div>
      {step === 1 || now.file === null ? (
        <PickStep now={now} />
      ) : step === 2 || now.result === null ? (
        <ColumnsStep now={now} file={now.file} />
      ) : (
        <ResultStep result={now.result} name={now.file.name} onOther={startAgain} />
      )}
    </>
  );
}
