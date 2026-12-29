import { getTranslations, setRequestLocale } from "next-intl/server";
import { Fragment, Suspense } from "react";

import { Cards } from "../../components/cards";
import { LoginProblem } from "../../components/login-problem";
import { Luck } from "../../components/luck";
import { PageTexts } from "../../components/page-texts";
import type { Language } from "../../i18n/languages";

/** Static, and it works without the API: every number is in a file of the site. */
export default async function Home({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  setRequestLocale(locale as Language);
  const t = await getTranslations("home");
  return (
    <>
      <h1 lang="en" className="headline text-headline-home">
        Real edge, or just luck?
      </h1>
      <p lang="en" className="mt-3.5 max-w-[1040px] font-display text-claim text-balance">
        Check if your trading strategy or trade history holds up against luck.
      </p>
      {/* In English it would say the same twice. */}
      {locale !== "en" && (
        <p className="mt-2 max-w-2xl text-lead text-muted">
          {/* A line may break at the space, not inside "ดีกว่าโชคจริงหรือเปล่า". */}
          {t("meaning")
            .split(" ")
            .map((part) => (
              <Fragment key={part}>
                <span className="inline-block">{part}</span>{" "}
              </Fragment>
            ))}
        </p>
      )}
      <Suspense>
        <LoginProblem />
      </Suspense>
      <PageTexts parts={["luck"]}>
        <Luck />
      </PageTexts>
      <Cards />
    </>
  );
}
