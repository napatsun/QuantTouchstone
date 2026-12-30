import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { connection } from "next/server";

import { ReportPage } from "../../../../../components/audit/report";
import { PageTexts } from "../../../../../components/page-texts";
import type { Language } from "../../../../../i18n/languages";
import { REPORT_TEXTS } from "../../../../../lib/audit/parts";

type Props = PageProps<"/[locale]/lab/audit/[id]">;

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The same for every report: a title can end up on paper and in the history of the browser. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "report" });
  return { title: t("title") };
}

export default async function Page({ params, searchParams }: Props) {
  await connection(); // the addresses are not known before, and a page that is kept has an old nonce
  const { locale, id } = await params;
  setRequestLocale(locale as Language);
  const { repeats } = await searchParams;
  return (
    <PageTexts parts={REPORT_TEXTS}>
      <ReportPage id={id} repeats={typeof repeats === "string" && ID.test(repeats) ? repeats : undefined} />
    </PageTexts>
  );
}
