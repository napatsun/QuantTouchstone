// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PARTS, Privacy, UPDATED } from "../components/privacy";
import { Shell } from "../components/shell";
import { THEME_NAMES, Themes, useChosenTheme } from "../components/theme";
import type { Language } from "../i18n/languages";
import { inBrowser, inTab, ROWS, STORED, writeCookie } from "../lib/browser-storage";
import { formatDate } from "../lib/format";
import { hidesDemoStrip } from "../lib/navigation";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const at = vi.hoisted(() => ({ path: "/th/privacy" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({}),
}));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("nothing answers"))));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const MESSAGES = { th: thai, en: english };
const LANGUAGES = ["th", "en"] as const;
const page = (language: Language) => (
  <Themes>
    <NextIntlClientProvider locale={language} messages={MESSAGES[language]} timeZone="Asia/Bangkok">
      <Shell>
        <Privacy />
      </Shell>
    </NextIntlClientProvider>
  </Themes>
);
function show(language: Language) {
  at.path = `/${language}/privacy`;
  render(page(language));
  return MESSAGES[language].privacy;
}

describe.each(LANGUAGES)("the privacy page (%s)", (language) => {
  it("has the headline, the day, the claim and the six parts", () => {
    const texts = show(language);
    const main = within(screen.getByRole("main"));
    expect(main.getAllByRole("heading").map((one) => [one.tagName, one.textContent])).toEqual([
      ["H1", texts.title],
      ...PARTS.map((part) => ["H2", texts.parts[part].title]),
      ["H2", texts.stored.title],
    ]);
    expect(PARTS).toHaveLength(6);
    expect([...PARTS].sort()).toEqual(Object.keys(texts.parts).sort());
    const all = screen.getByRole("main").textContent;
    for (const text of [texts.claim, ...PARTS.map((part) => texts.parts[part].text), texts.stored.end]) {
      expect(all).toContain(text);
    }
    const day = main.getByText(texts.updated.replace("{date}", formatDate(UPDATED, language)));
    expect(day.className).toContain("whitespace-nowrap");
  });

  it("has every row of what the browser keeps, as pairs for a screen reader", () => {
    const { stored } = show(language);
    const table = screen.getByRole("table", { name: stored.title });
    expect(within(table).getAllByRole("columnheader").map((one) => one.textContent)).toEqual([stored.what, stored.how_long]);
    const [, ...rows] = within(table).getAllByRole("row");
    expect(
      rows.map((row) => [within(row).getByRole("rowheader").textContent, within(row).getByRole("cell").textContent]),
    ).toEqual(ROWS.map((name) => [stored.rows[name].name, stored.rows[name].life]));
    expect(ROWS).toHaveLength(7);
    expect([...ROWS].sort()).toEqual(Object.keys(stored.rows).sort());
  });

  it("has no strip of the demo, also in the HTML of the server", () => {
    show(language);
    const strip = MESSAGES[language].shell.demo_strip;
    expect(screen.queryByText(strip)).toBeNull();
    expect(renderToString(page(language))).not.toContain(strip);
    expect(hidesDemoStrip("/privacy")).toBe(true);
    expect(["/", "/status", "/settings", "/markets"].filter((path) => hidesDemoStrip(path))).toEqual([]);
  });

  it("is in no group of the menu, so nothing there is marked and there are no tabs", () => {
    show(language);
    expect(document.querySelector("[aria-current]")).toBeNull();
    const { menu, footer } = MESSAGES[language].shell;
    expect(screen.getAllByRole("navigation").map((one) => one.getAttribute("aria-label"))).toEqual([menu, footer, menu]);
  });

  it("has no address of an email", () => {
    expect(JSON.stringify(show(language))).not.toContain("@");
  });
});

it("has the day on which the texts were written, not that of the build", () => {
  expect(UPDATED).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect(readFileSync(path.resolve(import.meta.dirname, "../components/privacy.tsx"), "utf8")).not.toMatch(/new Date|Date\.now/);
});

describe("what the browser keeps (see browser-storage.test.ts)", () => {
  it("cannot use a name that is not in the list", () => {
    // `pnpm typecheck` fails if one of these becomes possible.
    // @ts-expect-error not in the list
    inBrowser.setItem("fake", "1");
    // @ts-expect-error not in the list
    inTab.setItem("fake", "1");
    // @ts-expect-error in the list, but of the other storage
    inBrowser.setItem("mode", "1");
    // @ts-expect-error not in the list
    writeCookie("fake", "1; Max-Age=0");
    inTab.setItem("audit-job-7:demo", "1");
    expect(inTab.names().sort()).toEqual(["audit-job-7:demo", "fake"]);
  });

  it("is only the theme from next-themes: it writes nothing else", async () => {
    function Choose() {
      const { setTheme } = useChosenTheme();
      return THEME_NAMES.map((name) => <button key={name} onClick={() => setTheme(name)}>{name}</button>);
    }
    render(<Themes><Choose /></Themes>);
    expect(localStorage).toHaveLength(0);
    for (const name of THEME_NAMES) {
      await userEvent.click(screen.getByText(name));
      expect({ ...localStorage }).toEqual({ theme: name });
    }
    expect(STORED.theme.place).toBe("localStorage");
    expect(sessionStorage).toHaveLength(0);
  });
});
