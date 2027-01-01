import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageTexts } from "../../../../components/page-texts";
import { Simulation } from "../../../../components/simulation/simulation";
import type { Language } from "../../../../i18n/languages";

type Props = PageProps<"/[locale]/lab/monte-carlo">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "simulation" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    // The field for the asset is that of the backtest.
    <PageTexts parts={["simulation", "backtest", "states", "errors"]}>
      <Simulation />
    </PageTexts>
  );
}
