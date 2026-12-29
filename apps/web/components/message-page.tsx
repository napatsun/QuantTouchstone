import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { inLanguage } from "../i18n/languages";

/** A page with an English headline and what it means in the language of the page. */
export function MessagePage(props: { headline: string; title: string; text: string }) {
  const t = useTranslations("shell");
  return (
    <>
      <h1>
        <span lang="en" className="headline block text-headline-page">
          {props.headline}
        </span>
        <span className="mt-4 block text-xl font-bold">{props.title}</span>
      </h1>
      <p className="mt-2 max-w-2xl text-lead text-muted">{props.text}</p>
      <Link
        href={inLanguage(useLocale(), "/")}
        className="mt-8 inline-flex min-h-11 items-center rounded-control border border-control px-4 hover:text-link"
      >
        {t("to_first_page")}
      </Link>
    </>
  );
}
