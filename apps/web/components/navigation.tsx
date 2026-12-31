"use client";

import { BarChart3, ChartLine, ChartPie, MessageSquare, SlidersHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { inLanguage, withoutLanguage } from "../i18n/languages";
import {
  type GroupName,
  groupOf,
  groupPath,
  GROUPS,
  hasSteps,
  isUnder,
  readyPages,
} from "../lib/navigation";
import { Steps } from "./check/steps";

const ICONS: Record<GroupName, typeof ChartLine> = {
  markets: ChartLine,
  lab: BarChart3,
  portfolio: ChartPie,
  assistant: MessageSquare,
  tools: SlidersHorizontal,
};

/** The five groups: in the top bar, and at the bottom of a phone. */
export function MainMenu({ place }: { place: "top" | "bottom" }) {
  const t = useTranslations("shell");
  const language = useLocale();
  const current = groupOf(withoutLanguage(usePathname()));
  const isTop = place === "top";
  return (
    <nav
      aria-label={t("menu")}
      className={
        isTop
          ? "order-last hidden w-full md:block lg:order-none lg:w-auto lg:grow print:hidden"
          : "fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
      }
    >
      <ul className={isTop ? "flex flex-wrap gap-x-7 tool:lg:max-xl:gap-x-5" : "grid grid-cols-5"}>
        {GROUPS.map((group) => {
          const Icon = ICONS[group.name];
          const isCurrent = group === current;
          return (
            <li key={group.name}>
              <Link
                href={inLanguage(language, groupPath(group))}
                aria-current={isCurrent ? "true" : undefined}
                className={
                  isTop
                    ? "flex min-h-11 min-w-11 items-center hover:text-link aria-[current]:font-bold"
                    : "flex -mt-px min-h-16 flex-col items-center justify-center gap-0.5 border-t-3 border-transparent text-sm text-muted -outline-offset-2 aria-[current]:border-brand aria-[current]:font-bold aria-[current]:text-text"
                }
              >
                {!isTop && <Icon aria-hidden className="size-5" />}
                {t(`groups.${group.name}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The tab of the page that is open was pressed. */
export const TAB_AGAIN = "tab-again";

/**
 * The pages of the group, once it has more than one. The line below them is as wide as the screen, and
 * on a phone as wide as the content. The mark of the page covers it.
 */
export function Tabs({ groups = GROUPS }: { groups?: typeof GROUPS }) {
  const t = useTranslations("shell");
  const language = useLocale();
  const path = withoutLanguage(usePathname());
  const group = groupOf(path, groups);
  const pages = readyPages(group?.pages ?? []);
  const list = useRef<HTMLUListElement>(null);
  // Only the list moves. `scrollIntoView` would move the page too.
  useEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>("[aria-current]");
    if (list.current && tab) {
      const [box, own] = [list.current.getBoundingClientRect(), tab.getBoundingClientRect()];
      list.current.scrollLeft += Math.min(0, own.left - box.left) || Math.max(0, own.right - box.right);
    }
  }, [path]);
  if (hasSteps(path)) {
    return <Steps />;
  }
  if (group === undefined || pages.length < 2) {
    return null;
  }
  return (
    <nav aria-label={t(`groups.${group.name}`)} className="border-b border-line max-md:mx-6 print:hidden">
      <ul
        ref={list}
        className="-mb-px flex gap-6 overflow-x-auto md:mx-auto md:max-w-[1440px] md:px-7 md:text-tool"
      >
        {pages.map((page) => (
          <li key={page.name} className="shrink-0">
            <Link
              href={inLanguage(language, page.path)}
              aria-current={isUnder(path, page.path) ? "page" : undefined}
              // The address stays the same, so the page has to hear of it.
              onClick={() => path === page.path && window.dispatchEvent(new Event(TAB_AGAIN))}
              // A browser leaves a tab half in sight, and its mark of the focus with it.
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
              className="flex min-h-11 min-w-11 items-center border-b-2 border-transparent text-muted -outline-offset-2 hover:text-link aria-[current]:border-brand aria-[current]:font-bold aria-[current]:text-text"
            >
              {t(`pages.${page.name}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
