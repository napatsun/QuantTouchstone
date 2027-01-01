import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import type { Language } from "../i18n/languages";
import type { GroupName } from "../lib/navigation";
import { MessagePage } from "./message-page";

type Props = { params: Promise<{ locale: string }> };

/** For a page that does not exist yet. The issue of the real page replaces the file that uses this. */
export function soonPage(group: Exclude<GroupName, "markets" | "tools">) {
  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const locale = (await params).locale as Language;
    const t = await getTranslations({ locale, namespace: "shell" });
    return { title: t(`groups.${group}`) };
  }

  async function Page({ params }: Props) {
    setRequestLocale((await params).locale as Language);
    const [t, name] = [await getTranslations("soon"), await getTranslations("shell")];
    return (
      <MessagePage
        title={t("title", { name: name(`groups.${group}`) })}
        text={t(`groups.${group}`)}
      />
    );
  }

  return { generateMetadata, Page };
}
