import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PageTexts } from "../../../components/page-texts";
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
      <h1>
        <span lang="en" className="headline block text-headline-page">
          Settings
        </span>
        <span className="mt-4 block text-xl font-bold">{t("title")}</span>
      </h1>
      <p className="mt-2 max-w-2xl text-lead text-muted">{t("text")}</p>
      <PageTexts parts={["settings"]}>
        <Settings />
      </PageTexts>
    </>
  );
}
