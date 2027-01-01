import { globSync } from "node:fs";
import path from "node:path";

import { createTranslator, NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import NotFound from "../app/[locale]/not-found";
import { Shell } from "../components/shell";
import { Themes } from "../components/theme";
import type { Language } from "../i18n/languages";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const MESSAGES = { th: thai, en: english };
const at = vi.hoisted(() => ({ path: "/th", language: "th" as "th" | "en" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => undefined,
  getMessages: async () => MESSAGES[at.language],
  getTranslations: async (namespace: "home") =>
    createTranslator({ locale: at.language, messages: MESSAGES[at.language], namespace }),
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
/** On the server it waits for the messages, which a plain `renderToString` cannot. */
vi.mock("../components/page-texts", () => ({
  PageTexts: ({ children }: { children: ReactNode }) => children,
}));

const FOLDER = path.resolve(import.meta.dirname, "../app/[locale]");
type Page = (props: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string>>;
}) => Promise<ReactNode>;
const load = async (file: string) =>
  ((await import(path.join(FOLDER, file))) as { default: Page }).default;

/** Every page that exists, so a new one is checked too. An address without a page is the 404. */
const PAGES = globSync("**/page.tsx", { cwd: FOLDER })
  .filter((file) => !file.startsWith("[...missing]"))
  .map((file) => ({ address: file === "page.tsx" ? "" : `/${path.dirname(file)}`, load: () => load(file) }));
const ALL = [...PAGES, { address: "/no/such/page", load: async () => NotFound as Page }];

/** What the server sends, before anything runs in the browser. */
async function html(language: Language, page: (typeof ALL)[number]): Promise<string> {
  Object.assign(at, { path: `/${language}${page.address}`, language });
  const content = await (await page.load())({
    params: Promise.resolve({ locale: language, id: "00000000-0000-4000-8000-000000000001" }),
    searchParams: Promise.resolve({}),
  });
  return renderToString(
    <Themes>
      <NextIntlClientProvider locale={language} messages={MESSAGES[language]} timeZone="Asia/Bangkok">
        <Shell>{content}</Shell>
      </NextIntlClientProvider>
    </Themes>,
  );
}

const CASES = (["th", "en"] as const).flatMap((language) =>
  ALL.map((page) => ({ name: `/${language}${page.address}`, language, page })),
);

describe("the HTML of the server", () => {
  it("is checked for every page", () => {
    expect(PAGES.map(({ address }) => address)).toEqual(
      expect.arrayContaining(["", "/settings", "/lab/backtest", "/lab/audit", "/lab/audit/[id]", "/lab/monte-carlo"]),
    );
  });

  it.each(CASES)("says once at its foot that it is no advice, and links to /privacy: $name", async ({ language, page }) => {
    const sent = await html(language, page);
    const foot = /<footer[\s\S]*<\/footer>/.exec(sent)?.[0] ?? "";
    expect(foot.split(MESSAGES[language].shell.disclaimer)).toHaveLength(2);
    expect(foot).toContain(`href="/${language}/privacy"`);
  });

  it.each(CASES)("has the right frame and one headline: $name", async ({ language, page }) => {
    const sent = await html(language, page);
    const frames = [...sent.matchAll(/data-frame="(\w+)"/g)].map(([, frame]) => frame);
    expect(frames).toEqual([page.address === "" ? "home" : "tool"]);
    const headlines = [...sent.matchAll(/<h1\b([^>]*)>(.*?)<\/h1>/g)];
    expect(headlines).toHaveLength(1);
    const [, attributes, text] = headlines[0] ?? [];
    if (page.address === "") {
      expect(attributes).toContain('lang="en"');
      return;
    }
    // In the language of the page, and nothing in English over it.
    expect(attributes).not.toContain("lang=");
    expect(text).toMatch(language === "th" ? /[ก-๙]/ : /^[^ก-๙]+$/);
  });

  it.each(["th", "en"] as const)("says what the page is: %s", async (language) => {
    const { settings, not_found } = MESSAGES[language];
    const find = (address: string) => ALL.find((page) => page.address === address)!;
    expect(await html(language, find("/settings"))).toContain(`>${settings.title}</h1>`);
    expect(await html(language, find("/no/such/page"))).toContain(`>${not_found.title}</h1>`);
    const soon = await html(language, find("/portfolio"));
    expect(soon).toContain(language === "th" ? ">พอร์ต: เร็วๆ นี้</h1>" : ">Portfolio: coming soon</h1>");
    expect(soon).not.toContain("Coming soon.");
  });
});
