"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

import { withoutLanguage } from "../../i18n/languages";
import { goTo } from "../../lib/check/history";
import { lastStep, type Step, work } from "../../lib/check/store";
import { hasSteps } from "../../lib/navigation";

export const useWork = () => useSyncExternalStore(work.subscribe, work.now, work.now);

const STEPS: Step[] = [1, 2, 3];

/** Where other pages have the tabs of their group. A step that was not reached cannot be opened. */
export function Steps() {
  const t = useTranslations("shell.steps");
  const now = useWork();
  const last = lastStep(now);
  return (
    <nav aria-label={t("label")} className="border-b border-line max-md:mx-6 print:hidden">
      <ol className="-mb-px flex gap-6 overflow-x-auto max-[359px]:gap-3.5 md:mx-auto md:max-w-[1440px] md:px-7 md:text-tool">
        {STEPS.map((step) => {
          const isClosed = step > last;
          return (
            <li key={step} className="shrink-0">
              <button
                type="button"
                aria-current={step === now.step ? "step" : undefined}
                aria-disabled={isClosed || undefined}
                onClick={() => isClosed || goTo(step)}
                className="flex min-h-11 min-w-11 items-center border-b-2 border-transparent text-muted -outline-offset-2 hover:not-aria-disabled:text-link aria-disabled:cursor-default! aria-[current]:border-brand aria-[current]:font-bold aria-[current]:text-text"
              >
                {t(`${step}`)}
                {isClosed && <span className="sr-only"> ({t("closed")})</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Only over the sample: a file of the visitor is neither simulated nor of the owner of the site. */
export function SampleStrip() {
  const t = useTranslations("shell");
  const path = withoutLanguage(usePathname());
  const { file, step } = useWork();
  if (!hasSteps(path) || step === 1 || file?.isSample !== true) {
    return null;
  }
  return (
    <aside className="bg-strip px-6 py-1.5 text-center text-sm text-muted tool:md:py-0.75">
      {t("sample_strip")}
    </aside>
  );
}
