import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Privacy } from "../../../components/privacy";
import type { Language } from "../../../i18n/languages";

type Props = PageProps<"/[locale]/privacy">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Language;
  const t = await getTranslations({ locale, namespace: "privacy" });
  return { title: t("title") };
}

export default async function Page({ params }: Props) {
  setRequestLocale((await params).locale as Language);
  return <Privacy />;
}
