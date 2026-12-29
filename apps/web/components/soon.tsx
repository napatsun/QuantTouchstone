import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import type { Language } from "../i18n/languages";
import type { GroupName } from "../lib/navigation";
import { MessagePage } from "./message-page";

type Props = { params: Promise<{ locale: string }> };

/** The page of a group of the menu that has none yet. The issue of the real page replaces its file. */
export function soonPage(group: GroupName) {
  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const locale = (await params).locale as Language;
    const t = await getTranslations({ locale, namespace: "shell.groups" });
    return { title: t(group) };
  }

  async function Page({ params }: Props) {
    setRequestLocale((await params).locale as Language);
    const [t, name] = [await getTranslations("soon"), await getTranslations("shell.groups")];
    return (
      <MessagePage
        headline="Coming soon."
        title={t("title", { name: name(group) })}
        text={t(`groups.${group}`)}
      />
    );
  }

  return { generateMetadata, Page };
}
