import { getRequestConfig } from "next-intl/server";

import { isLanguage } from "./languages";

export default getRequestConfig(async ({ requestLocale }) => {
  const asked = await requestLocale;
  const locale = isLanguage(asked) ? asked : "th";
  const messages =
    locale === "th" ? await import("../messages/th.json") : await import("../messages/en.json");
  return { locale, messages: messages.default, timeZone: "Asia/Bangkok" };
});
