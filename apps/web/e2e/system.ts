/**
 * What every test starts from: a browser of its own, so also a demo of its own, in one language and
 * one theme. A test fails after an error in the console, a violation of the CSP, a request to another
 * site, an answer that it did not expect, or a page that is wider than the screen.
 */

import {
  type ConsoleMessage,
  expect,
  type Locator,
  type Page,
  type Response,
  test as base,
} from "@playwright/test";
import { createTranslator } from "next-intl";

import english from "../messages/en.json" with { type: "json" };
import thai from "../messages/th.json" with { type: "json" };

export type Language = "th" | "en";
export type Theme = "light" | "dark";
export type Device = "desktop" | "phone";

/** A request that has to fail, and how often. It is an error as well when it does not. */
export type Failure = { method: string; path: string; status: number; times: number };
/** For the reporter: no second attempt makes up for it. */
export const LIMITED = "rate limited";

const WEB = process.env.E2E_WEB ?? "";
const API = process.env.E2E_API ?? "";
/** Nobody is signed in, and this is how the page learns it. */
const SIGNED_OUT = "GET /api/token 401";

class Watch {
  readonly problems: string[] = [];
  readonly failures: Failure[] = [];
  /** `GET /path 404` of each answer that is an error. */
  readonly failed: string[] = [];
  /** The browser also writes each of them into the console. */
  private readonly addresses = new Set<string>();
  private readonly fromConsole: { address: string; text: string }[] = [];

  constructor(private readonly page: Page) {
    page.on("console", (message) => this.hear(message));
    page.on("pageerror", (error) => this.problems.push(`error in the page: ${error.message}`));
    page.on("request", (request) => {
      const { protocol, origin } = new URL(request.url());
      if (!["data:", "blob:"].includes(protocol) && origin !== WEB && origin !== API) {
        this.problems.push(`request to another site: ${request.url()}`);
      }
    });
    page.on("response", (response) => this.see(response));
  }

  private hear(message: ConsoleMessage): void {
    if (message.type() === "error") {
      this.fromConsole.push({ address: message.location().url, text: message.text() });
    }
  }

  private see(response: Response): void {
    if (response.status() >= 400) {
      this.addresses.add(response.url());
      this.failed.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`);
    }
  }

  /** Call it before what has to fail. */
  expectFailure(failure: Failure): void {
    this.failures.push(failure);
  }

  get wasLimited(): boolean {
    return this.failed.some((one) => one.endsWith(" 429"));
  }

  async check(): Promise<void> {
    await fits(this.page);
    const isAnswer = ({ address, text }: { address: string; text: string }) =>
      text.startsWith("Failed to load resource") && this.addresses.has(address);
    const errors = this.fromConsole.filter((one) => !isAnswer(one)).map(({ text }) => `error in the console: ${text}`);
    expect([...this.problems, ...errors], "what went wrong in the page").toEqual([]);
    const wanted = this.failures.flatMap(({ method, path, status, times }) =>
      Array.from({ length: times }, () => `${method} ${path} ${status}`),
    );
    const got = this.failed.filter((one) => one !== SIGNED_OUT);
    expect(got.sort(), "the answers that are errors").toEqual(wanted.sort());
  }
}

/** Nothing makes the page wider than the screen. */
export async function fits(page: Page): Promise<void> {
  const width = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  expect(width, `the width of ${page.url()}`).toBeLessThanOrEqual(page.viewportSize()!.width);
}

const words = (locale: Language) =>
  createTranslator({ locale, messages: locale === "th" ? (thai as typeof english) : english });

/** The server does not know the theme that was chosen. Once its button says it, the page runs. */
export const isReady = (page: Page, button: string): Promise<void> =>
  expect(page.getByRole("button", { name: button, exact: true })).toBeVisible();

type Own = {
  language: Language;
  theme: Theme;
  watch: Watch;
  /** The words that one sees. */
  t: ReturnType<typeof words>;
  /** The same in the other language. */
  other: ReturnType<typeof words>;
  /** Opens a page in the language of the test, and waits until its buttons work. */
  open: (path: string) => Promise<void>;
  /** With a finger on the phone, else with the mouse. */
  press: (target: Locator) => Promise<void>;
};

export const test = base.extend<Own>({
  language: ["th", { option: true }],
  theme: ["light", { option: true }],
  locale: async ({ language }, give) => give(language === "th" ? "th-TH" : "en-US"),
  colorScheme: async ({ theme }, give) => give(theme),
  t: async ({ language }, give) => give(words(language)),
  other: async ({ language }, give) => give(words(language === "th" ? "en" : "th")),
  open: async ({ page, language, theme, t }, give) =>
    give(async (path) => {
      await page.goto(`/${language}${path === "/" ? "" : path}`);
      await isReady(page, t("shell.theme.chosen", { name: t("shell.theme.system") }));
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    }),
  press: async ({ hasTouch }, give) => give((target) => (hasTouch ? target.tap() : target.click())),
  watch: [
    async ({ page }, give, info) => {
      await page.addInitScript(() =>
        document.addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) =>
          console.error(`violation of the CSP: ${violatedDirective} ${blockedURI}`),
        ),
      );
      const watch = new Watch(page);
      await give(watch);
      if (watch.wasLimited) {
        info.annotations.push({ type: LIMITED, description: watch.failed.join(", ") });
      }
      let failure: unknown;
      await watch.check().catch((error: unknown) => {
        failure = error;
      });
      if (failure !== undefined || info.status !== info.expectedStatus) {
        const picture = await page.screenshot().catch(() => null); // the page may be gone
        if (picture !== null) {
          await info.attach("screenshot", { body: picture, contentType: "image/png" });
        }
      }
      if (failure !== undefined) {
        throw failure;
      }
    },
    { auto: true },
  ],
});

type Body = Parameters<typeof test>[2];
/** What a test gets. */
export type Given = Parameters<Body>[0];

/** One test for each row: on which device, in which language and in which theme. */
export function journey(title: string, rows: [Device, Language, Theme][], body: Body): void {
  for (const [device, language, theme] of rows) {
    test.describe(() => {
      test.use({ language, theme });
      test(`${title} (${device}, ${language}, ${theme})`, { tag: `@${device}` }, body);
    });
  }
}

export { expect };
