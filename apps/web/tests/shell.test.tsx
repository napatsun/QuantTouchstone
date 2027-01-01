// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MainMenu, TAB_AGAIN, Tabs } from "../components/navigation";
import { LoginProblem } from "../components/login-problem";
import { Shell } from "../components/shell";
import { Themes } from "../components/theme";
import type { Language } from "../i18n/languages";
import * as languages from "../i18n/languages";
import type { Session } from "../lib/login/session";
import { FOOTER, GROUPS } from "../lib/navigation";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const at = vi.hoisted(() => ({ path: "/th", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.query),
  useRouter: () => ({}),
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
      "/en/check",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "true", null, null, null]);
  });

  it("has tabs once a group has two pages, and only for those that exist", () => {
    at.path = "/th/portfolio";
    show(<Tabs />);
    expect(screen.queryByRole("navigation")).toBeNull();
    cleanup();
    at.path = "/th/lab/audit/7";
    show(<Tabs />);
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/th/lab/backtest",
      "/th/lab/audit",
      "/th/lab/monte-carlo",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "page", null]);
  });

  it("brings the tab of the page into sight, and moves only the list", () => {
    at.path = "/th/lab/monte-carlo";
    const groups = structuredClone(GROUPS);
    groups[1]?.pages.forEach((page) => (page.isReady = true));
    const place = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return (this.tagName === "UL" ? { left: 24, right: 296 } : { left: 250, right: 340 }) as DOMRect;
    });
    const intoView = vi.fn();
    Element.prototype.scrollIntoView = intoView;
    show(<Tabs groups={groups} />);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.getByRole("list").scrollLeft).toBe(44);
    expect(intoView).not.toHaveBeenCalled();
    place.mockRestore();
  });

  it("says that the tab of the open page was pressed again", () => {
    at.path = "/th/lab/audit";
    const heard = vi.fn();
    window.addEventListener(TAB_AGAIN, heard);
    show(<Tabs />);
    const [other, own] = screen.getAllByRole("link");
    [other, own].forEach((link) => link!.addEventListener("click", (event) => event.preventDefault()));
    fireEvent.click(other!);
    expect(heard).not.toHaveBeenCalled();
    fireEvent.click(own!);
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(TAB_AGAIN, heard);
  });

  const foot = () => {
    const links = within(screen.getByRole("contentinfo")).getAllByRole("link");
    return links.map((link) => link.getAttribute("href"));
  };

  it("links to two pages from the foot of every page, and not to pages that do not exist", () => {
    show(<Shell>x</Shell>);
    expect(screen.getByRole("contentinfo").textContent).toContain(thai.shell.disclaimer);
    expect(foot()).toEqual(["/th/status", "/th/settings"]);
  });

  it.each(["th", "en"] as const)("has room for the third link, which comes later (%s)", (language) => {
    show(<Shell footer={FOOTER.map((page) => ({ ...page, isReady: true }))}>x</Shell>, language);
    expect(foot()).toEqual([`/${language}/status`, `/${language}/settings`, `/${language}/privacy`]);
    for (const link of within(screen.getByRole("contentinfo")).getAllByRole("link")) {
      expect(link.className).toContain("whitespace-nowrap"); // it goes to the next line as a whole
    }
  });

  it("has the three pages of the tools as tabs", () => {
    const pages = GROUPS.find(({ name }) => name === "tools")!.pages.filter(({ isReady }) => isReady);
    expect(pages.map(({ name }) => name)).toEqual(["check", "status", "settings"]);
  });
});
