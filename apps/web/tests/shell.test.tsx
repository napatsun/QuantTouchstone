// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MainMenu, Tabs } from "../components/navigation";
import { LoginProblem } from "../components/login-problem";
import { Shell } from "../components/shell";
import { Themes } from "../components/theme";
import type { Language } from "../i18n/languages";
import * as languages from "../i18n/languages";
import type { Session } from "../lib/login/session";
import { GROUPS } from "../lib/navigation";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const at = vi.hoisted(() => ({ path: "/th", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.query),
}));

const session = vi.hoisted(() => {
  const seen = { status: "signed_out", isLoginOpen: true };
  const calls: string[] = [];
  const call = (name: string) => () => {
    calls.push(name);
    return Promise.resolve();
  };
  return {
    seen,
    calls,
    subscribe: () => () => undefined,
    status: () => seen.status as ReturnType<Session["status"]>,
    isLoginOpen: () => seen.isLoginOpen,
    start: () => () => undefined,
    signIn: call("signIn"),
    signOut: call("signOut"),
    check: call("check"),
  };
});
vi.mock("../lib/login/session", () => ({ session }));

beforeEach(() => {
  Object.assign(at, { path: "/th", query: "" });
  Object.assign(session.seen, { status: "signed_out", isLoginOpen: true });
  session.calls.length = 0;
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show(children: ReactNode, language: Language = "th") {
  const messages = language === "th" ? thai : english;
  render(
    <Themes>
      <NextIntlClientProvider locale={language} messages={messages} timeZone="Asia/Bangkok">
        {children}
      </NextIntlClientProvider>
    </Themes>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("the menus of the top bar", () => {
  it("chooses a theme with the keyboard, and gives the focus back", async () => {
    const user = show(<Shell>x</Shell>);
    button("ธีม: ตามเครื่อง").focus();
    await user.keyboard("{Enter}");
    const choices = await screen.findAllByRole("menuitemradio");
    expect(choices.map((choice) => choice.textContent)).toEqual(["สว่าง", "มืด", "ตามเครื่อง"]);
    expect(choices[2]?.getAttribute("aria-checked")).toBe("true");
    await user.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(document.activeElement).toBe(choices[1]));
    await user.keyboard("{Enter}");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    await vi.waitFor(() => expect(document.activeElement).toBe(button("ธีม: มืด")));
  });

  it("draws the icons of both themes, and only CSS chooses, so none is swapped on loading", () => {
    const html = renderToString(
      <Themes>
        <NextIntlClientProvider locale="th" messages={thai} timeZone="Asia/Bangkok">
          <Shell>x</Shell>
        </NextIntlClientProvider>
      </Themes>,
    );
    expect(html).toMatch(/lucide-sun[^>]*dark:hidden/);
    expect(html).toMatch(/lucide-moon[^>]*dark:block/);
  });

  it("changes the language only for another one", async () => {
    const choose = vi.spyOn(languages, "chooseLanguage").mockImplementation(() => undefined);
    const user = show(<Shell>x</Shell>);
    await user.click(button("ภาษา: ไทย"));
    await user.click(await screen.findByRole("menuitemradio", { name: "ไทย" }));
    expect(choose).not.toHaveBeenCalled();
    await user.click(button("ภาษา: ไทย"));
    await user.click(await screen.findByRole("menuitemradio", { name: "English" }));
    expect(choose).toHaveBeenCalledExactlyOnceWith("en");
  });
});

describe("the account", () => {
  it("logs in with one click, once the state is known", async () => {
    session.seen.status = "checking";
    show(<Shell>x</Shell>);
    expect((button("เข้าสู่ระบบ") as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    session.seen.status = "signed_out";
    await show(<Shell>x</Shell>).click(button(/^เข้าสู่ระบบ\s*ด้วย GitHub$/));
    expect(session.calls).toEqual(["signIn"]);
  });

  it("says so when the server has no login", async () => {
    session.seen.isLoginOpen = false;
    await show(<Shell>x</Shell>).click(button("เข้าสู่ระบบ"));
    expect((await screen.findByRole("dialog")).textContent).toContain(thai.login.unavailable);
    expect(session.calls).toEqual([]);
  });

  it.each(["accepted", "refused", "unreachable"] as const)("shows and ends: %s", async (status) => {
    session.seen.status = status;
    const user = show(<Shell>x</Shell>, "en");
    await user.click(button("Account"));
    const panel = within(await screen.findByRole("dialog"));
    expect(panel.getByText(english.login.status[status])).toBeDefined();
    const retry = panel.queryByRole("button", { name: english.login.retry });
    expect(retry !== null).toBe(status === "unreachable");
    if (retry !== null) {
      await user.click(retry);
    }
    await user.click(panel.getByRole("button", { name: english.login.sign_out }));
    expect(session.calls).toEqual(retry === null ? ["signOut"] : ["check", "signOut"]);
  });

  it("opens by itself when signing out did not work", async () => {
    session.seen.status = "sign_out_failed";
    show(<Shell>x</Shell>);
    expect((await screen.findByRole("dialog")).textContent).toContain(thai.login.status.sign_out_failed);
  });
});

describe("why a login did not work", () => {
  it.each([
    ["error=AccessDenied", thai.login.errors.AccessDenied],
    ["error=OAuthCallbackError", thai.login.errors.OAuthCallbackError],
    ["error=toString", thai.login.errors.other],
    ["error=%3Cb%3Ebad", thai.login.errors.other],
  ])("is one of our texts: %s", (query, text) => {
    at.query = query;
    show(<LoginProblem />);
    expect(screen.getByRole("alert").textContent).toBe(text);
  });

  it("is nothing without an error", () => {
    show(<LoginProblem />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the navigation", () => {
  it("marks the group of the page and stays in the language", () => {
    at.path = "/en/lab/audit/7";
    show(<MainMenu place="bottom" />, "en");
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/en/markets",
      "/en/lab/backtest",
      "/en/portfolio",
      "/en/assistant",
      "/en/settings",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "true", null, null, null]);
  });

  it("has tabs once a group has two pages, and only for those that exist", () => {
    at.path = "/th/lab/audit/7";
    show(<Tabs />);
    expect(screen.queryByRole("navigation")).toBeNull();
    cleanup();
    const groups = structuredClone(GROUPS);
    groups[1]?.pages.slice(0, 2).forEach((page) => (page.isReady = true));
    show(<Tabs groups={groups} />);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/th/lab/backtest", "/th/lab/audit"]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "page"]);
  });

  it("does not link to the pages of the footer before they exist", () => {
    show(<Shell>x</Shell>);
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toBe(thai.shell.disclaimer);
    expect(within(footer).queryAllByRole("link")).toEqual([]);
  });
});
