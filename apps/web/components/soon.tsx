import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import type { Language } from "../i18n/languages";
import type { GroupName } from "../lib/navigation";
import { MessagePage } from "./message-page";

type Props = { params: Promise<{ locale: string }> };

/** Pages with a text of their own, because that of their group is about another page. */
type OwnText = "monte_carlo";

/** For a page that does not exist yet. The issue of the real page replaces the file that uses this. */
export function soonPage(group: GroupName, page?: OwnText) {
  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const locale = (await params).locale as Language;
    const t = await getTranslations({ locale, namespace: "shell" });
    return { title: page ? t(`pages.${page}`) : t(`groups.${group}`) };
  }

  async function Page({ params }: Props) {
    setRequestLocale((await params).locale as Language);
    const [t, name] = [await getTranslations("soon"), await getTranslations("shell")];
    return (
      <MessagePage
        headline="Coming soon."
        title={t("title", { name: page ? name(`pages.${page}`) : name(`groups.${group}`) })}
        text={page ? t(`pages.${page}`) : t(`groups.${group}`)}
      />
    );
  }

  return { generateMetadata, Page };
}
