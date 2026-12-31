import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Check } from "../../../components/check/check";
import { PageTexts } from "../../../components/page-texts";
import type { Language } from "../../../i18n/languages";

type Props = PageProps<"/[locale]/check">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "check" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    <PageTexts parts={["check", "tradecheck", "verdicts", "states", "errors"]}>
      <Check />
    </PageTexts>
  );
}
