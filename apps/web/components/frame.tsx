"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { withoutLanguage } from "../i18n/languages";
import { frameOf } from "../lib/navigation";

/**
 * Says which of the two frames the page has. The variant `tool:` of globals.css does the rest, so the
 * HTML of the server is right from the start and nothing is mounted again on the way to another page.
 */
export const Frame = ({ children }: { children: ReactNode }) => (
  <div
    data-frame={frameOf(withoutLanguage(usePathname()))}
    className="flex min-h-dvh flex-col pb-16 md:pb-0 print:pb-0"
  >
    {children}
  </div>
);
