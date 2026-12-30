import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { inLanguage } from "../i18n/languages";
import { PageTitle } from "./page-title";

/** A page that has only a message, and the way back. */
export function MessagePage(props: { title: string; text: string }) {
  const t = useTranslations("shell");
  return (
    <>
      <PageTitle title={props.title} text={props.text} />
      <Link
        href={inLanguage(useLocale(), "/")}
        className="mt-2 inline-flex min-h-11 items-center rounded-control border border-control px-4 hover:text-link"
      >
        {t("to_first_page")}
      </Link>
    </>
  );
}
