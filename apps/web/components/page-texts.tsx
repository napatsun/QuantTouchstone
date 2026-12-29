import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";

import type messages from "../messages/th.json";

type Part = keyof typeof messages;
const ALWAYS: Part[] = ["shell", "login"];

/**
 * The texts for the components of a page that run in the browser. A page with data of the API needs
 * `states` and `errors` too. The first page does without, so that it loads fast.
 */
export async function PageTexts({ parts, children }: { parts: Part[]; children: ReactNode }) {
  const all = await getMessages();
  const own = Object.fromEntries([...ALWAYS, ...parts].map((part) => [part, all[part]]));
  return <NextIntlClientProvider messages={own}>{children}</NextIntlClientProvider>;
}
