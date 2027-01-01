import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageTexts } from "../../../components/page-texts";
import { Status } from "../../../components/status/status";
import type { Language } from "../../../i18n/languages";

type Props = PageProps<"/[locale]/status">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "status" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return (
    <PageTexts parts={["status", "states", "errors"]}>
      <Status />
    </PageTexts>
  );
}
