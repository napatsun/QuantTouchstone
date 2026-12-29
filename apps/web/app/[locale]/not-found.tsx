import { getTranslations } from "next-intl/server";

import { MessagePage } from "../../components/message-page";

export default async function NotFound() {
  const t = await getTranslations("not_found");
  return <MessagePage headline="Page not found" title={t("title")} text={t("text")} />;
}
