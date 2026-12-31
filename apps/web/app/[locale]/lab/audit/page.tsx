import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { LatestReport } from "../../../../components/audit/latest";
import { PageTexts } from "../../../../components/page-texts";
import type { Language } from "../../../../i18n/languages";
import { REPORT_TEXTS } from "../../../../lib/audit/parts";

type Props = PageProps<"/[locale]/lab/audit">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "report" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    <PageTexts parts={REPORT_TEXTS}>
      <LatestReport />
    </PageTexts>
  );
}
