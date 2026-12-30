"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";

import { withoutLanguage } from "../i18n/languages";
import { useView } from "../lib/api/view";
import { GROUPS, hidesDemoStrip } from "../lib/navigation";

/**
 * On top of every page, from the first moment. It goes away when the login of the owner is known, and
 * on a page that says so in lib/navigation.ts because it shows what the visitor brought.
 * On the first page it always stays, because the chart there is simulated for everybody.
 */
export function DemoStrip({ groups = GROUPS }: { groups?: typeof GROUPS }) {
  const t = useTranslations("shell");
  const view = useView();
  const path = withoutLanguage(usePathname());
  const isDemo = view === "demo" || view === "checking" || path === "/";
  if (!isDemo || hidesDemoStrip(path, groups)) {
    return null;
  }
  return (
    <aside className="bg-strip px-6 py-1.5 text-center text-sm text-muted tool:md:py-0.75">
      {t("demo_strip")}
    </aside>
  );
}

/** For every page that shows real data of the owner, next to its headline. Also on paper. */
export function OwnerBadge() {
  const t = useTranslations("shell");
  return useView() === "mine" ? (
    <p className="inline-block rounded-control border border-warn px-3 py-1 text-sm font-bold text-warn">
      {t("owner_badge")}
    </p>
  ) : null;
}
