// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountDetails } from "../components/account";
import { Settings } from "../components/settings";
import { Answer, Bone, Empty, NoValue, Partial, ProblemMessage } from "../components/states";
import { DemoStrip, OwnerBadge } from "../components/strip";
import { Themes } from "../components/theme";
import type { Language } from "../i18n/languages";
import * as languages from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { Problem } from "../lib/api/problem";
import { cache, useAnswer } from "../lib/api/use-answer";
import { colors, COLORS_SCRIPT } from "../lib/colors";
import type { Status } from "../lib/login/session";
import { GROUPS } from "../lib/navigation";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const at = vi.hoisted(() => ({ path: "/th/settings" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useRouter: () => ({}) }));

const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const state = { status: "signed_out" as string };
  const call = (name: string) => () => {
    calls.push(name);
    return Promise.resolve();
  };
  return {
    calls,
    become(status: string) {
      state.status = status;
      listeners.forEach((listener) => listener());
    },
    session: {
      status: () => state.status,
      isLoginOpen: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      askApi: () => Promise.resolve(null),
      ...{ check: call("check"), signIn: call("signIn"), signOut: call("signOut") },
      acceptEnd: call("acceptEnd"),
    },
  };
});
vi.mock("../lib/login/session", () => ({ session: login.session }));

const server = vi.hoisted(() => ({ isWaking: false }));
vi.mock("../lib/api/server", () => ({
  API: "http://api.example.test",
  isWaking: () => server.isWaking,
  onWaking: () => () => undefined,
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete document.documentElement.dataset.colors;
  at.path = "/th/settings";
  server.isWaking = false;
  login.calls.length = 0;
  login.become("signed_out");
  choice.choose("mine");
  cache.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show(children: ReactNode, language: Language = "th") {
  const messages = language === "th" ? thai : english;
  const wrap = (content: ReactNode) => (
    <Themes>
      <NextIntlClientProvider locale={language} messages={messages} timeZone="Asia/Bangkok">
        {content}
      </NextIntlClientProvider>
    </Themes>
  );
  const { rerender } = render(wrap(children));
  return { user: userEvent.setup(), again: () => rerender(wrap(children)) };
}
const button = (name: string) => screen.getByRole("button", { name });

const META = { sources: ["synthetic"], as_of: "2026-12-21", freshness: "simulated", is_demo: true, warnings: [] };
type Data = { data: string[]; meta: typeof META };
let ask: () => Promise<{ data?: Data; error?: unknown; response: Response }>;
const good = (data: string[], meta = {}) => async () => ({
  data: { data, meta: { ...META, ...meta } },
  response: new Response(),
});
function Page() {
  const answer = useAnswer(["made-up"], () => ask());
  return (
    <Answer
      of={answer as never}
      skeleton={<Bone className="h-6 w-40" />}
      empty={{
        is: ({ data }: Data & { meta: never }) => data.length === 0,
        show: <Empty title="ยังไม่มี" text="เริ่มที่นี่" button={<button>เริ่ม</button>} />,
      }}
    >
      {({ data }) => <p>{data.join()}</p>}
    </Answer>
  );
}

describe("the states of a page", () => {
  it("is loading, then shows the data", async () => {
    ask = good(["DM01"]);
    show(<Page />);
    expect(screen.getByRole("status").textContent).toBe(thai.states.loading);
    expect(await screen.findByText("DM01")).toBeDefined();
    expect(screen.queryByText(thai.states.stale.badge)).toBeNull();
  });

  it("says that the server wakes up", () => {
    server.isWaking = true;
    ask = () => new Promise(() => undefined);
    show(<Page />);
    expect(screen.getByRole("status").textContent).toContain("กำลังปลุกเซิร์ฟเวอร์ ใช้เวลาราว 1 นาที");
  });

  it("is empty, with one button", async () => {
    ask = good([]);
    show(<Page />);
    await screen.findByText("ยังไม่มี");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("keeps showing old data, and says how old it is", async () => {
    ask = good(["DM01"], { freshness: "stale" });
    show(<Page />);
    expect(await screen.findByText("DM01")).toBeDefined();
    expect(screen.getByText(thai.states.stale.badge)).toBeDefined();
    expect(document.body.textContent).toContain("ข้อมูลถึงวันที่ 21 ธ.ค. 2026 ยังไม่อัปเดต");
  });

  it("shows an error with its ID, and tries again", async () => {
    const error = { code: "INTERNAL", details: {}, request_id: "made-up-id" };
    ask = async () => ({ error: { error }, response: new Response(null, { status: 500 }) });
    const { user } = show(<Page />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(thai.errors.internal);
    expect(alert.textContent).toContain("made-up-id");
    ask = good(["DM01"]);
    await user.click(button(thai.states.problem.retry));
    expect(await screen.findByText("DM01")).toBeDefined();
  });

  it("shows a general text for an answer that cannot be read", async () => {
    ask = () => Promise.reject(new SyntaxError("bad JSON"));
    show(<Page />);
    expect((await screen.findByRole("alert")).textContent).toContain(thai.states.problem.unknown);
  });

  it("hides the data of the owner when the login expired, and offers both ways on", async () => {
    login.become("accepted");
    ask = good(["REAL"]);
    const { user, again } = show(<Page />);
    await screen.findByText("REAL");
    expect(cache.getQueryCache().getAll()).toHaveLength(1);
    login.become("expired");
    again();
    expect((await screen.findByRole("alert")).textContent).toContain(thai.states.expired.title);
    expect(document.body.textContent).not.toContain("REAL");
    expect(cache.getQueryCache().findAll({ queryKey: ["mine"] })).toEqual([]);
    await user.click(button("เข้าสู่ระบบ"));
    await user.click(button("ดูเดโม"));
    expect(login.calls).toEqual(["signIn", "acceptEnd"]);
  });

  it.each([
    ["unreachable", "check"],
    ["refused", "check"],
    ["sign_out_failed", "signOut"],
  ] as const)("says what is wrong and not that the login expired: %s", async (status, call) => {
    login.become("accepted");
    ask = good(["REAL"]);
    const { user } = show(<Page />);
    await screen.findByText("REAL");
    login.become(status);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(thai.login.status[status]);
    expect(alert.textContent).not.toContain("หมดอายุ");
    expect(document.body.textContent).not.toContain("REAL");
    await user.click(button(thai.states.problem.retry));
    expect(login.calls).toEqual([call]);
  });
});

describe("an error", () => {
  it.each([["NEW_CODE"], [null]])("without a text of its own: %s", (code) => {
    show(<ProblemMessage problem={new Problem("answer", 418, code, "made-up-id")} retry={() => {}} />, "en");
    const text = screen.getByRole("alert").textContent;
    expect(text).toContain(english.states.problem.unknown);
    expect(text).toContain("made-up-id");
    expect(button(english.states.problem.retry)).toBeDefined();
  });

  it("does not tell to send a change again without a look", () => {
    show(<ProblemMessage problem={new Problem("unsure")} retry={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(thai.states.problem.unsure);
    expect(screen.queryByText(/รหัสคำขอ/)).toBeNull();
  });
});

it("says how much is missing, and why a value is", () => {
  show(
    <>
      <Partial shown={3} total={3} />
      <Partial shown={3} total={5} />
      <NoValue why="ไม่มีราคา" />
    </>,
  );
  expect(screen.getByText("แสดง 3 จาก 5 รายการ ขาดข้อมูล 2 รายการ")).toBeDefined();
  expect(screen.getByTitle("ไม่มีราคา").textContent).toBe("–ไม่มีราคา");
});

describe("whose data it is", () => {
  const both = (
    <>
      <DemoStrip />
      <OwnerBadge />
    </>
  );
  const isShown = (text: string) => screen.queryByText(text) !== null;

  it.each([
    // status, chosen, the strip, the badge
    ["checking", "mine", true, false],
    ["signed_out", "mine", true, false],
    ["accepted", "mine", false, true],
    ["accepted", "demo", true, false],
    ["refused", "mine", false, false],
    ["unreachable", "mine", false, false],
    ["unreachable", "demo", true, false],
    ["expired", "mine", false, false],
    ["sign_out_failed", "demo", false, false],
  ] as [Status, "mine" | "demo", boolean, boolean][])("%s, %s", (status, chosen, strip, badge) => {
    login.become(status);
    choice.choose(chosen);
    show(both);
    expect(isShown("ข้อมูลจำลอง ไม่ใช่ราคาจริง")).toBe(strip);
    expect(isShown("ข้อมูลส่วนตัว ห้ามเผยแพร่")).toBe(badge);
  });

  it("is simulated for everybody on the first page, and there only", () => {
    login.become("accepted");
    choice.choose("mine");
    for (const [path, isThere] of [["/th", true], ["/en", true], ["/th/settings", false]] as const) {
      at.path = path;
      show(both);
      expect(isShown("ข้อมูลจำลอง ไม่ใช่ราคาจริง"), path).toBe(isThere);
      cleanup();
    }
  });

  it("lets a page hide the strip, and only that page", () => {
    const groups = structuredClone(GROUPS);
    groups[4]!.pages[0].hidesDemoStrip = true;
    for (const [path, isThere] of [["/th/check", false], ["/th/checks", true], ["/th", true]] as const) {
      at.path = path;
      show(<DemoStrip groups={groups} />);
      expect(isShown("ข้อมูลจำลอง ไม่ใช่ราคาจริง")).toBe(isThere);
      cleanup();
    }
  });

  it("is chosen in the account, for this tab only", async () => {
    login.become("accepted");
    const { user } = show(<AccountDetails />);
    const [mine, demo] = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(mine?.checked).toBe(true);
    await user.click(demo!);
    expect(choice.now()).toBe("demo");
    expect(sessionStorage.getItem("mode")).toBe("demo");
    expect(localStorage.getItem("mode")).toBeNull();
    await user.click(mine!);
    expect(sessionStorage.getItem("mode")).toBeNull();
  });
});

describe("/settings", () => {
  it("changes the same theme and language as the top bar", async () => {
    const choose = vi.spyOn(languages, "chooseLanguage").mockImplementation(() => undefined);
    const { user } = show(<Settings />);
    expect((screen.getByRole("radio", { name: "ตามเครื่อง" }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("radio", { name: "มืด" }));
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(screen.getByRole("radio", { name: "English" }));
    expect(choose).toHaveBeenCalledExactlyOnceWith("en");
  });

  it("changes the colors, and keeps them", async () => {
    const { user } = show(<Settings />);
    await user.click(screen.getByRole("radio", { name: "น้ำเงินกับส้ม" }));
    expect(document.documentElement.dataset.colors).toBe("blue-orange");
    expect(localStorage.getItem("colors")).toBe("blue-orange");
    await user.click(screen.getByRole("radio", { name: "เขียวกับแดง" }));
    expect(document.documentElement.dataset.colors).toBeUndefined();
    expect(localStorage.getItem("colors")).toBeNull();
  });
});

it("brings the colors back on a page that the browser builds itself", () => {
  localStorage.setItem("colors", "blue-orange");
  show(<p>x</p>); // React does not run a script that it adds later
  expect(document.documentElement.dataset.colors).toBe("blue-orange");
});

describe("the colors before the page is drawn", () => {
  const run = () => window.eval(COLORS_SCRIPT);

  it.each([
    ["blue-orange", "blue-orange"],
    ["", undefined],
    ["red", undefined],
    ["<script>", undefined],
  ])("of the value %o", (value, result) => {
    localStorage.setItem("colors", value);
    run();
    expect(document.documentElement.dataset.colors).toBe(result);
  });

  it("are the normal ones without a storage, and can still be chosen", () => {
    const broken = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(broken);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(broken);
    expect(run).not.toThrow();
    expect(colors.now()).toBe("normal");
    colors.choose("blue-orange");
    expect(colors.now()).toBe("blue-orange");
  });

  it("follow another tab", () => {
    const stop = colors.subscribe(() => undefined);
    window.dispatchEvent(new StorageEvent("storage", { key: "colors", newValue: "blue-orange" }));
    expect(colors.now()).toBe("blue-orange");
    window.dispatchEvent(new StorageEvent("storage", { key: "colors", newValue: "odd" }));
    expect(colors.now()).toBe("normal");
    stop();
  });
});
