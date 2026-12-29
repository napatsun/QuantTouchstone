import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";

import { LoginProblem } from "../../components/login-problem";
import type { Language } from "../../i18n/languages";

/** Issue #27 puts the first page here. It must stay static. */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  setRequestLocale(locale as Language);
  const t = await getTranslations("home");
  return (
    <>
      <h1 translate="no" className="headline text-headline-home">
        {/* May break here: in this size the name is wider than a phone. */}
        Quant
        <wbr />
        Touchstone
      </h1>
      <p className="mt-4 max-w-2xl text-lead text-muted">{t("status")}</p>
      <Suspense>
        <LoginProblem />
      </Suspense>
    </>
  );
}
