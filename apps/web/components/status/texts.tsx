"use client";

import { useLocale, useTranslations } from "next-intl";
import { Fragment } from "react";

import { formatCount, formatDate } from "../../lib/format";
import type { Row, Source } from "../../lib/status/sources";
import type { Head, Summary, Tail } from "../../lib/status/summary";
import { wordParts } from "../../lib/status/words";

/** Thai has no space between words, but it has one next to Latin letters and numbers. */
export const spaced = (text: string): string =>
  text.replace(/([ก-๙])([A-Za-z0-9])/g, "$1 $2").replace(/([A-Za-z0-9%)])([ก-๙])/g, "$1 $2");
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A text whose words stay whole at the end of a line. `isNarrow`: in a column of the table. */
export const Words = ({ children, isNarrow }: { children: string; isNarrow?: boolean }) =>
  wordParts(children, isNarrow).map((part, at) =>
    at % 2 === 1 ? (
      <span key={at} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      <Fragment key={at}>{part}</Fragment>
    ),
  );

/** A job that this page does not know keeps its own name, as plain text. */
const ownName = ({ job, provider }: Source): string => `${job} (${provider})`;

export function useRowTexts() {
  const t = useTranslations("status");
  return {
    name: ({ name, source }: Row) => (name === null ? ownName(source) : t(`rows.${name}.name`)),
    /** In the middle of a sentence. */
    inline: ({ name, source }: Row) => (name === null ? ownName(source) : t(`rows.${name}.inline`)),
    from: ({ name }: Row) => (name === null ? t("list.unknown") : t(`rows.${name}.from`)),
    effect: ({ name }: Row) => (name === null ? t("unknown_effect") : t(`rows.${name}.effect`)),
  };
}

export function useTailText(): (tail: Tail) => string {
  const t = useTranslations("status.summary.tail");
  const { inline } = useRowTexts();
  return (tail) => {
    switch (tail.kind) {
      case "late":
      case "late_ago":
        return t(tail.kind, { name: inline(tail.row), days: tail.days });
      case "never":
      case "incomplete":
      case "failed":
        return t(tail.kind, { name: inline(tail.row) });
      case "partial":
        return tail.counts === null
          ? t("partial_plain", { name: inline(tail.row) })
          : t("partial", {
              name: inline(tail.row),
              received: formatCount(tail.counts.received),
              expected: formatCount(tail.counts.expected),
            });
      case "late_many":
      case "lacking_many":
      case "failed_many":
      case "partial_many":
        return t(tail.kind, { count: tail.count });
      case "late_and_lacking":
        return t(tail.kind, { late: tail.late, lacking: tail.lacking });
      case "failed_and_partial":
        return t(tail.kind, { failed: tail.failed, partial: tail.partial });
      default:
        return t(tail.kind);
    }
  };
}

/** The one sentence on top of the page. */
export function useSentence(): (summary: Summary) => string {
  const t = useTranslations("status.summary");
  const language = useLocale();
  const tailText = useTailText();
  const { inline } = useRowTexts();

  function headText(head: Head): string {
    switch (head.kind) {
      case "late":
        return t("head.late", { days: head.days, date: formatDate(head.through, language) });
      case "late_ago":
        return t("head.late_ago", { days: head.days });
      case "behind":
        return t("head.behind", { date: formatDate(head.through, language) });
      case "none":
        return "";
      default:
        return t(`head.${head.kind}`);
    }
  }

  function text(summary: Summary): string {
    if (summary.kind === "nothing_yet") {
      return t("nothing_yet");
    }
    const { head, tail } = summary;
    if (head.kind === "none") {
      const own = tail === null ? "" : capital(tailText(tail));
      return tail?.kind === "nothing_late" ? t("then", { head: own, tail: t("no_prices") }) : own;
    }
    const first = headText(head);
    if (tail === null) {
      return first;
    }
    if (head.kind === "current" && tail.kind === "late") {
      return t("only_late", { head: first, name: inline(tail.row), days: tail.days });
    }
    if (tail.kind === "nothing_late" || tail.kind === "running") {
      return t("then", { head: first, tail: capital(tailText(tail)) });
    }
    return t(head.kind === "current" ? "but" : "and", { head: first, tail: tailText(tail) });
  }
  return (summary) => spaced(text(summary));
}
