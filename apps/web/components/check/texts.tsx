"use client";

import { createTranslator, useLocale, useMessages } from "next-intl";
import { Fragment, type ReactNode } from "react";

import type { components } from "../../lib/api/schema";
import { cleaned, withDigits, withShares } from "../../lib/check/texts";

type Message = components["schemas"]["Message"];
export type Reason = Record<"what" | "meaning" | "required", string>;

/** A browser may end a line inside of this word, and then the sentence reads as its opposite. */
const WHOLE = "ไม่ได้";
export const whole = (text: string): ReactNode =>
  text.split(WHOLE).map((part, at) => (
    <Fragment key={at}>
      {at > 0 && <span className="whitespace-nowrap">{WHOLE}</span>}
      {part}
    </Fragment>
  ));

/** The sentences of the API, by their keys (spec 07, section 10.5). Null for a key without a text. */
export function useMessageTexts() {
  const messages = useMessages() as Record<string, unknown>;
  const language = useLocale();
  const find = (key: string) =>
    key.split(".").reduce<unknown>((now, part) => (now as Record<string, unknown> | undefined)?.[part], messages);
  const write = (text: string, args: Message["args"]) => {
    const values = withShares((args ?? {}) as Record<string, number | string>);
    const translate = createTranslator({ locale: language, messages: { text: withDigits(text, values) } });
    return cleaned(translate("text", values as never));
  };
  return {
    text({ key, args }: Message): string | null {
      const found = find(key);
      return typeof found === "string" ? write(found, args) : null;
    },
    reason({ key, args }: Message): Reason | null {
      const found = find(key) as Reason | undefined;
      return typeof found !== "object" || found === null
        ? null
        : {
            what: write(found.what, args),
            meaning: write(found.meaning, args),
            required: write(found.required, args),
          };
    },
  };
}
