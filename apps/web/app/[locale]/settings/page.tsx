import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageTexts } from "../../../components/page-texts";
import { PageTitle } from "../../../components/page-title";
import { Settings } from "../../../components/settings";
import type { Language } from "../../../i18n/languages";

export async function generateMetadata({ params }: PageProps<"/[locale]/settings">): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "shell.pages" });
  return { title: t("settings") };
}

export default async function Page({ params }: PageProps<"/[locale]/settings">) {
  setRequestLocale((await params).locale as Language);
  const t = await getTranslations("settings");
  return (
    <>
      <PageTitle title={t("title")} text={t("text")} />
      <PageTexts parts={["settings"]}>
        <Settings />
      </PageTexts>
    </>
  );
}
