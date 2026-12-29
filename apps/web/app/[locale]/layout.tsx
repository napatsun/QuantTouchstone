import "../globals.css";

import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { Shell } from "../../components/shell";
import { Themes } from "../../components/theme";
import { isLanguage, LANGUAGES } from "../../i18n/languages";
import { fonts } from "../fonts";

export const metadata: Metadata = {
  title: { default: "QuantTouchstone", template: "%s | QuantTouchstone" },
  icons: { icon: "data:," }, // none yet: without this a browser asks for /favicon.ico
};

/** The languages are all there is. Otherwise Next.js would keep other pages with an old nonce. */
export const dynamicParams = false;
export const generateStaticParams = () => LANGUAGES.map((locale) => ({ locale }));

/** `next dev` has no hashes. Asking for the headers makes a page dynamic, so only there. */
const developmentNonce = async () =>
  process.env.NODE_ENV === "development"
    ? ((await headers()).get("x-nonce") ?? undefined)
    : undefined;

export default async function Layout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!isLanguage(locale)) {
    notFound();
  }
  setRequestLocale(locale);
  // Only what the shell needs. A page gives its own texts to its own components.
  const { shell, login } = await getMessages();
  return (
    <html lang={locale} className={fonts} suppressHydrationWarning>
      <body>
        <Themes nonce={await developmentNonce()}>
          <NextIntlClientProvider messages={{ shell, login }}>
            <Shell>{children}</Shell>
          </NextIntlClientProvider>
        </Themes>
      </body>
    </html>
  );
}
