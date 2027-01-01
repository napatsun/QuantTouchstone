import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";

import { Market, MarketOfAddress } from "../../../components/markets/market";
import { PageTexts } from "../../../components/page-texts";
import type { Language } from "../../../i18n/languages";

type Props = PageProps<"/[locale]/markets">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "markets" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    <PageTexts parts={["markets", "states", "errors"]}>
      {/* A static page does not know its address, so the HTML of the server has the first choices. */}
      <Suspense fallback={<Market search="" />}>
        <MarketOfAddress />
      </Suspense>
    </PageTexts>
  );
}
