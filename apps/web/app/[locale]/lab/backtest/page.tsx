import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Backtest } from "../../../../components/backtest/backtest";
import { PageTexts } from "../../../../components/page-texts";
import type { Language } from "../../../../i18n/languages";

type Props = PageProps<"/[locale]/lab/backtest">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "backtest" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    <PageTexts parts={["backtest", "runs", "verdicts", "states", "errors"]}>
      <Backtest />
    </PageTexts>
  );
}
