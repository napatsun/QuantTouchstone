// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Check } from "../components/check/check";
import { ResultStep } from "../components/check/result";
import { SampleStrip, Steps } from "../components/check/steps";
import { LanguageMenu } from "../components/language";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { Problem } from "../lib/api/problem";
import { formOf, type Result, work } from "../lib/check/store";
import { tellSignOut } from "../lib/login/signed-out";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { equity, FEW, sample, trades } from "./check-data";

const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { status: "signed_out" };
  const calls: string[] = [];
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
      signIn: () => calls.push("signIn"),
      check: () => calls.push("check"),
      ...{ askApi() {}, signOut() {}, acceptEnd: () => calls.push("acceptEnd") },
    },
  };
});
vi.mock("../lib/login/session", () => ({ session: login.session }));
const server = vi.hoisted(() => ({ isHosted: false }));
vi.mock("../lib/api/server", () => ({
  API: "http://api.example.test",
  isHosted: () => Promise.resolve(server.isHosted),
  isWaking: () => false,
  onWaking: () => () => undefined,
}));

type Sent = {
  as: string;
  form: FormData;
  signal: AbortSignal;
  answer: (result: Result) => Promise<void>;
  fail: (problem: unknown) => Promise<void>;
};
const sent = vi.hoisted(() => [] as unknown[]) as Sent[];
vi.mock("../lib/api/client", () => {
  const client = (as: string) => ({
    POST: (path: string, { body, signal }: { body: FormData; signal: AbortSignal }) => {
      expect(path).toBe("/api/v1/tradecheck");
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      sent.push({
        ...{ as, form: body, signal },
        answer: (result) => act(async () => resolve({ data: result, meta: {} })),
        fail: (problem) => act(async () => reject(problem)),
      });
      return promise;
    },
  });
  return { api: { demo: client("demo"), mine: client("mine") }, unwrap: (asked: Promise<unknown>) => asked };
});
const router = vi.hoisted(() => ({ replaced: [] as string[] }));
vi.mock("next/navigation", () => {
  const own = { replace: (path: string) => router.replaced.push(path) };
  return { useRouter: () => own, usePathname: () => location.pathname };
});

const HEAD = "symbol,side,entry_time,exit_time,quantity,entry_price,exit_price,fees";
const CSV = `${HEAD}\nAAPL,long,2026-01-02,2026-01-03,1,10,12,0\n`;
const SAMPLES: Record<string, string> = {
  "/samples/trades.csv": CSV,
  "/samples/equity.csv": "date,equity,net_flow\n2026-01-02,100,0\n",
};
let isWide = true;
beforeEach(() => {
  isWide = true;
  vi.stubGlobal("matchMedia", () => ({ matches: isWide, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", async (path: string) => new Response(SAMPLES[path] ?? null, { status: path in SAMPLES ? 200 : 404 }));
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("scrollTo", vi.fn());
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/th/check");
  work.clear();
  sent.length = 0;
  login.calls.length = 0;
  router.replaced.length = 0;
  server.isHosted = false;
  login.become("signed_out");
  choice.choose("mine");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const messagesOf = (language: Language) => (language === "th" ? thai : english);
const inside = (content: React.ReactNode, language: Language = "th") => (
  <NextIntlClientProvider locale={language} messages={messagesOf(language)} timeZone="Asia/Bangkok">
    {content}
  </NextIntlClientProvider>
);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 15)));
const all = (
  <>
    <SampleStrip />
    <Steps />
    <Check />
  </>
);
async function open(language: Language = "th") {
  const shown = render(inside(all, language));
  await settle();
  return shown;
}
const t = thai.check;
const page = () => document.body.textContent ?? "";
const button = (name: string | RegExp) => screen.getAllByRole("button", { name })[0]!;
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
const file = (text: string, name = "mine.csv") => new File([text], name, { type: "text/csv" });
async function choose(...files: File[]) {
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files } });
  await settle();
}
const field = (name: string) => document.getElementById(`check-${name}`) as HTMLInputElement;
async function type(name: string, value: string) {
  fireEvent.change(field(name), { target: { value } });
  await settle();
}
async function fill() {
  await type("capital", "2,500.50");
  await type("tried", "3");
}
const step = () => document.querySelector("[aria-current=step]")?.textContent;
const back = async () => {
  history.back();
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));
};
const problem = (status: number, code: string, details = {}) => new Problem("answer", status, code, "id-1", details);

describe("the first step", () => {
  it("opens the sample with its own values, and says on top that it is one", async () => {
    await open();
    expect(page()).toContain(t.not_stored);
    expect(page()).not.toContain(thai.shell.sample_strip);
    expect(page()).not.toContain(thai.shell.demo_strip);
    await press(t.pick.sample);
    expect(step()).toBe("2. ตรวจคอลัมน์");
    expect([field("capital").value, field("tried").value, field("cost").value]).toEqual(["10,000", "5", "0"]);
    expect(page()).toContain(thai.shell.sample_strip);
  });

  it("has both samples to download", async () => {
    await open();
    const links = screen.getAllByRole("link") as HTMLAnchorElement[];
    expect(links.map((link) => [link.getAttribute("href"), link.download])).toEqual([
      ["/samples/trades.csv", "trades.csv"],
      ["/samples/equity.csv", "equity.csv"],
    ]);
  });

  it("refuses a file that is too large at once", async () => {
    await open();
    await choose(new File([new Uint8Array(2_000_001)], "big.csv"));
    expect(screen.getByRole("alert").textContent).toBe(thai.tradecheck.problems.FILE_TOO_LARGE);
    expect(step()).toBe("1. เลือกไฟล์");
    await choose(new File([CSV.padEnd(2_000_000, "\n")], "just.csv"));
    expect(step()).toBe("2. ตรวจคอลัมน์");
    expect(sent).toEqual([]);
  });

  it("says when a file is empty, not UTF-8, or one of several", async () => {
    await open();
    await choose(file(""));
    expect(page()).toContain(thai.tradecheck.problems.FILE_EMPTY);
    await choose(new File([new Uint8Array([0xff, 0xfe, 0x41])], "x.csv"));
    expect(page()).toContain(thai.tradecheck.problems.NOT_UTF8);
    fireEvent.drop(document.querySelector("[data-drop]")!, { dataTransfer: { files: [file(CSV), file(CSV)] } });
    await settle();
    expect(page()).toContain(t.pick.problems.ONE_FILE);
    fireEvent.drop(document.querySelector("[data-drop]")!, { dataTransfer: { files: [file(CSV)] } });
    await settle();
    expect(step()).toBe("2. ตรวจคอลัมน์");
  });
});

describe("the second step", () => {
  it("leaves the values of an own file empty, also after the sample", async () => {
    await open();
    await press(t.pick.sample);
    await choose(file(CSV));
    expect([field("capital").value, field("tried").value]).toEqual(["", ""]);
    expect(page()).not.toContain(thai.shell.sample_strip);
    expect(field("capital").placeholder + field("tried").placeholder).toBe("");
    await press(t.send.button);
    expect(sent).toEqual([]);
    expect(document.activeElement).toBe(field("capital"));
    expect(page()).toContain(t.values.issues.tried_empty);
  });

  it("sends the file with the chosen columns, and the costs as bps", async () => {
    await open();
    await choose(file(CSV.replace("symbol", "Ticker")));
    fireEvent.click(screen.getByRole("radio", { name: t.formats.trades }));
    await settle();
    expect(page()).toContain(t.columns.issues.missing);
    await type("symbol", "Ticker");
    await fill();
    await type("cost", "0.07");
    await press(t.send.button);
    const { form, as } = sent[0]!;
    expect(as).toBe("demo");
    expect(Object.fromEntries([...form].filter(([name]) => name !== "file"))).toEqual({
      format: "trades",
      columns: JSON.stringify({
        symbol: "Ticker",
        ...Object.fromEntries(HEAD.split(",").slice(1).map((name) => [name, name])),
      }),
      n_tried: "3",
      initial_capital: "2500.50",
      extra_cost_bps: "7",
    });
    expect((form.get("file") as File).name).toBe("file.csv");
  });

  it("asks an account for neither capital nor costs", async () => {
    await open();
    await choose(file("Date,Equity\n2026-01-02,100\n"));
    expect(field("capital")).toBeNull();
    expect(field("cost")).toBeNull();
    await type("tried", "1");
    await press(t.send.button);
    expect([...sent[0]!.form.keys()].sort()).toEqual(["columns", "file", "format", "n_tried"]);
    expect(sent[0]!.form.get("columns")).toBe('{"date":"Date","equity":"Equity"}');
  });

  it("says why net_flow is used, and still takes another column", async () => {
    await open();
    await choose(file("date,equity,net_flow,Cash\n2026-01-02,100,0,0\n"));
    expect(page()).toContain(t.columns.flow);
    const options = () => [...(field("net_flow") as unknown as HTMLSelectElement).options].map(({ value }) => value);
    expect(options()).toEqual(["date", "equity", "net_flow", "Cash"]);
    await type("net_flow", "Cash");
    await type("tried", "1");
    expect(JSON.parse(String(formOf(work.now()).get("columns"))).net_flow).toBe("Cash");
    await choose(file("date,equity,Flow\n2026-01-02,100,0\n"));
    expect(page()).not.toContain(t.columns.flow);
    expect(options()[0]).toBe("");
  });

  it("keeps two uses of one column from being sent", async () => {
    await open();
    await choose(file(CSV));
    await fill();
    await type("fees", "quantity");
    expect(screen.getAllByText(t.columns.issues.same)).toHaveLength(2);
    expect(button(t.send.button).getAttribute("aria-disabled")).toBe("true");
    await press(t.send.button);
    expect(sent).toEqual([]);
  });

  it("lists the problems of the API, and keeps the values for the next file", async () => {
    await open();
    await choose(file(CSV));
    await fill();
    await press(t.send.button);
    const codes = Object.keys(thai.tradecheck.problems);
    expect(codes).toHaveLength(23);
    const problems = codes.map((code, at) => ({
      code,
      row: at === 0 ? null : at + 1,
      column: at === 0 ? null : at === 1 ? "fees" : "Other",
    }));
    await sent[0]!.fail(problem(400, "CSV_INVALID", { problems, count: 140 }));
    const rows = [...document.querySelectorAll("[data-problem]")];
    expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual(Object.values(thai.tradecheck.problems));
    expect(rows[0]?.textContent).toContain(t.invalid.whole);
    expect(rows[1]?.textContent).toContain("ค่าธรรมเนียม (fees)");
    expect(page()).toContain("พบ 140 จุดที่ต้องแก้ แสดง 23 จุดแรก");
    expect(step()).toBe("2. ตรวจคอลัมน์");
    await choose(file(CSV, "better.csv"));
    expect(document.querySelector("[data-problem]")).toBeNull();
    expect([field("capital").value, field("tried").value]).toEqual(["2,500.50", "3"]);
  });
});

describe("the request", () => {
  async function send() {
    await open();
    await choose(file(CSV));
    await fill();
    await press(t.send.button);
  }

  it("shows the result, and goes back to the columns without leaving the page", async () => {
    await send();
    expect(button(t.send.busy).getAttribute("aria-disabled")).toBe("true");
    await press(t.send.busy);
    expect(sent).toHaveLength(1);
    await sent[0]!.answer(trades());
    expect(step()).toBe("3. ผล");
    expect(location.pathname + location.search + location.hash).toBe("/th/check");
    await back();
    expect(step()).toBe("2. ตรวจคอลัมน์");
    expect(field("capital").value).toBe("2,500.50");
    await press("3. ผล");
    expect(step()).toBe("3. ผล");
  });

  it("drops the answer for a file that was changed since then", async () => {
    await send();
    await choose(file(CSV, "other.csv"));
    expect(sent[0]!.signal.aborted).toBe(true);
    await sent[0]!.answer(trades());
    expect(step()).toBe("2. ตรวจคอลัมน์");
    expect(work.now().result).toBeNull();
    expect(page()).toContain("other.csv");
  });

  it("forgets the result once a value changes", async () => {
    await send();
    await sent[0]!.answer(trades());
    await press("2. ตรวจคอลัมน์");
    await type("tried", "9");
    expect(button(/^3\. ผล/).getAttribute("aria-disabled")).toBe("true");
    expect(button(/^3\. ผล/).textContent).toContain(thai.shell.steps.closed);
    await press(/^3\. ผล/);
    expect(step()).toBe("2. ตรวจคอลัมน์");
  });

  it.each([
    ["unsure", new Problem("unsure"), t.send.unsure],
    ["no_answer", new Problem("no_answer"), t.send.no_answer],
    ["the limit", problem(429, "RATE_LIMITED"), thai.errors.rate_limited],
    ["an error", problem(500, "INTERNAL"), thai.errors.internal],
    ["another end", new Error("x"), t.send.unsure],
  ])("can be sent again after %s, but only by hand", async (_, error, text) => {
    await send();
    await sent[0]!.fail(error);
    expect(screen.getByRole("alert").textContent).toContain(text);
    await settle();
    expect(sent).toHaveLength(1);
    await press(t.send.again);
    expect(sent).toHaveLength(2);
    await sent[1]!.answer(trades());
    expect(step()).toBe("3. ผล");
  });

  it("goes as the owner who is signed in", async () => {
    login.become("accepted");
    await send();
    expect(sent[0]!.as).toBe("mine");
  });

  it("can go on without a login once it has expired, for this request only", async () => {
    login.become("expired");
    await open();
    await choose(file(CSV));
    await fill();
    expect(page()).toContain(t.send.expired);
    expect(page()).toContain(t.send.login_note);
    await press(t.send.without_login);
    expect(sent.map(({ as }) => as)).toEqual(["demo"]);
    expect(choice.now()).toBe("mine");
    expect(login.calls).toEqual([]);
    await sent[0]!.answer(trades());
    expect(step()).toBe("3. ผล");
  });

  it("has no button that cannot work where only the owner may check", async () => {
    server.isHosted = true;
    await open();
    await choose(file(CSV));
    await fill();
    expect(page()).toContain(t.send.hosted);
    expect(screen.queryByRole("button", { name: t.send.button })).toBeNull();
    act(() => login.become("expired"));
    expect(page()).toContain(t.send.hosted);
    expect(screen.queryByRole("button", { name: t.send.without_login })).toBeNull();
    expect(button(t.send.login)).toBeTruthy();
    act(() => login.become("accepted"));
    expect(button(t.send.button)).toBeTruthy();
  });

  it("says so when the API takes no visitor", async () => {
    await send();
    await sent[0]!.fail(problem(401, "UNAUTHENTICATED"));
    expect(page()).toContain(t.send.hosted);
    expect(screen.queryByRole("button", { name: t.send.again })).toBeNull();
  });
});

describe("what is kept", () => {
  async function finish(text = CSV, result = trades()) {
    const shown = await open();
    await choose(file(text));
    await fill();
    await press(t.send.button);
    await sent[0]!.answer(result);
    return shown;
  }

  it("shows the step again after another page, and after a login that ended", async () => {
    const { unmount } = await finish();
    act(() => login.become("expired"));
    expect(step()).toBe("3. ผล");
    unmount();
    history.pushState(null, "", "/th/settings");
    history.pushState(null, "", "/th/check");
    await open();
    expect(step()).toBe("3. ผล");
    await back();
    expect(step()).toBe("2. ตรวจคอลัมน์");
  });

  it("is all gone after signing out", async () => {
    await finish();
    act(() => tellSignOut());
    expect(step()).toBe("1. เลือกไฟล์");
    expect(work.now()).toMatchObject({ file: null, result: null, own: { capital: "", tried: "" } });
  });

  it("is all gone for another file, also with the back button", async () => {
    await finish();
    await press(t.send.other);
    expect(step()).toBe("1. เลือกไฟล์");
    expect(work.now()).toMatchObject({ file: null, result: null });
    await back();
    expect(step()).toBe("1. เลือกไฟล์");
  });

  it("stays in another language, without a new page", async () => {
    await finish();
    cleanup();
    render(inside(<LanguageMenu />));
    const menu = screen.getByRole("button");
    menu.focus();
    fireEvent.keyDown(menu, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "English" }));
    expect(router.replaced).toEqual(["/en/check"]);
    expect(document.cookie).toContain("NEXT_LOCALE=en");
    cleanup();
    history.replaceState(null, "", "/en/check");
    await open("en");
    expect(step()).toBe("3. Result");
    expect(page()).not.toMatch(/[\u0E00-\u0E7F]/);
    await back();
    expect([step(), location.pathname]).toEqual(["2. Columns", "/en/check"]);
  });

  it("never reaches a storage, the address, the history or the console", async () => {
    const secret = "SECRET-7731";
    const said: unknown[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, name).mockImplementation((...args) => said.push(...args));
    }
    const kept: unknown[] = [];
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((...args) => void kept.push(...args));
    const states: unknown[] = [];
    for (const name of ["pushState", "replaceState"] as const) {
      const own = history[name].bind(history);
      vi.spyOn(history, name).mockImplementation((...args) => {
        states.push(...args);
        own(...args);
      });
    }
    await finish(CSV.replaceAll("AAPL", secret), trades({ symbols: Array(6).fill(secret) as string[] }));
    await press(t.result.chart.to_table);
    expect(page()).toContain(secret);
    await back();
    await sent[0]!.fail(problem(500, "INTERNAL"));
    const places = [said, kept, states, history.state, location.href, document.cookie, document.title];
    expect(JSON.stringify(places)).not.toContain(secret);
    expect(JSON.stringify(places)).not.toMatch(/mine\.csv|2,?500\.50/);
  });
});

function show(result: Result, language: Language = "th") {
  cleanup();
  render(inside(<ResultStep result={result} name="mine.csv" onOther={() => undefined} />, language));
  const part = (name: string) => document.querySelector(`[data-part=${name}]`)?.textContent ?? "";
  return { line: document.querySelector("[data-line-text]")?.textContent ?? "", part, why: part("why") };
}
const IS_JUDGED_BY_BAND = /จึงเป็นโชค|จึงผ่าน|p-value|เกินครึ่ง/;

describe("the texts of a result", () => {
  it.each([
    ["in", {}, "กำไร +220 จาก 6 ไม้ แต่ถ้าลองมา 5 แบบแล้วเลือกอันที่ดีที่สุด", "อยู่ในช่วงที่โชคล้วนทำได้ มีราว 7% ของครั้งที่โชคล้วนได้เท่านี้หรือมากกว่า"],
    ["above", { band: [-100, 200] }, "กำไร +220 จาก 6 ไม้ แต่หลักฐานยังไม่ถึงเกณฑ์ เมื่อคิดว่าลองมา 5 แบบ", "แต่แถบดูแค่กำไรตอนจบ"],
    ["below", { band: [300, 400], share: 0.97 }, "น้อยกว่าที่ตัวที่ดีที่สุดจากการลอง 5 แบบมักได้ด้วยโชค", "ต่ำกว่าช่วงที่โชคล้วนมักทำได้ มีราว 97%"],
    ["loss", { profit: [5, -105] }, "ขาดทุน 100 จาก 2 ไม้ จึงยังไม่มีหลักฐาน", "ขาดทุนเพราะวิธีหรือเพราะโชคร้าย"],
    ["even", { profit: [105, -105] }, "เท่าทุนพอดี จาก 2 ไม้", "ผลรวมยังไม่เป็นกำไร"],
    ["almost even", { profit: [105, -105.00000001] }, "แทบเท่าทุน จาก 2 ไม้", "ผลรวมยังไม่เป็นกำไร"],
  ] as const)("NO_EVIDENCE, %s", (_, options, line, why) => {
    const shown = show(trades(options as never));
    expect(shown.line).toContain(thai.tradecheck.verdicts.NO_EVIDENCE.meaning);
    expect(shown.line).toContain(line);
    expect(shown.why).toContain("ทำไมยังเป็นโชคได้");
    expect(shown.why).toContain(why);
    expect(shown.why).toContain("ของตัวที่ดีที่สุด เมื่อสุ่มแบบไม่มีฝีมือ 5 แบบ");
    expect(shown.why).toContain("คะแนน DSR ได้ 0.73 ต้องได้ 0.95");
    expect(page()).toContain(thai.verdicts.notes.no_evidence);
    expect(page()).not.toMatch(IS_JUDGED_BY_BAND);
    expect(page()).not.toMatch(/−0(?![.\d])/);
  });

  it("EVIDENCE_FOUND, and never the heading of another verdict", () => {
    const shown = show(trades({ verdict: "EVIDENCE_FOUND", dsr: 0.97, band: [-100, 200] }));
    expect(document.querySelector("[data-verdict] span")?.className).toBe("highlight-real");
    expect(shown.line).toContain("หลักฐานผ่านทั้งสองเกณฑ์ เมื่อคิดว่าลองมา 5 แบบ");
    expect(shown.why).toContain("ทำไมน่าจะเป็นฝีมือ");
    expect(shown.why).toContain("ไม่รับประกันผลในอนาคต");
    expect(page()).not.toContain("ทำไมยังเป็นโชคได้");
    expect(page()).not.toContain(thai.verdicts.notes.no_evidence);
  });

  it("INCONCLUSIVE, with every reason and no band", () => {
    const shown = show(trades({ verdict: "INCONCLUSIVE" }));
    expect(document.querySelector("[data-verdict] span")?.className).toBe("");
    expect(shown.line).toContain("มีวันที่ปิดไม้เพียง 12 วัน");
    expect(shown.why).toContain("ทำไมยังตัดสินไม่ได้");
    expect(shown.why).toContain("อย่างน้อย 30 วัน");
    expect(shown.why).toContain("เป็นขาดทุนเพียง 2 วัน");
    expect(shown.why).toContain(t.result.why.no_band);
    expect(document.querySelector("[data-band]")).toBeNull();
    expect(page()).not.toContain(t.result.chart.luck);
    expect(page()).toContain(thai.verdicts.notes.no_evidence);
    expect(FEW).toHaveLength(2);
  });

  it.each([{}, { band: [300, 400] }, { band: [-100, 200] }, { verdict: "EVIDENCE_FOUND", dsr: 0.97 }] as const)(
    "speaks of no best one after a single try: %o",
    (options) => {
      const { line, why } = show(trades({ ...(options as object), nTried: 1 }));
      expect(line + why).not.toMatch(/ตัวที่ดีที่สุด|อันที่ดีที่สุด|1 แบบ/);
      const other = show(trades({ ...(options as object), nTried: 1 }), "en");
      expect(other.line + other.why).not.toMatch(/the best|1 tries/);
    },
  );

  it("tells both numbers apart after more than 100 tries", () => {
    const { line, why } = show(trades({ nTried: 150 }));
    expect(line).toContain("ลองมา 150 แบบ");
    expect(why).toContain("เมื่อสุ่มแบบไม่มีฝีมือ 100 แบบ");
    expect(why).toContain("คุณบอกว่าลองมา 150 แบบ แต่แถบโชคคิดที่ 100 แบบ");
    expect(why).toContain("คำตัดสินยังใช้ 150 แบบ");
  });

  it("names the tests that were missed, and only those", () => {
    expect(show(trades({ missed: ["interval"] })).why).toContain(t.result.why.interval);
    expect(show(trades({ missed: ["interval"] })).why).not.toContain("คะแนน DSR");
    expect(show(trades({ dsr: 0.9499 })).why).toContain("ได้ 0.9499 ต้องได้ 0.95");
    expect(show(trades({ share: 0.004 })).why).toContain("มีน้อยกว่า 1% ของครั้ง");
  });

  it("says what is left without the best trades, by the code of the API", () => {
    expect(show(trades()).part("best")).toContain("กำไรจะลดจาก +220 เหลือ +120 ยังมีกำไร");
    const few = show(trades({ best: [1, 3, 4], concentration: "concentrated" })).part("best");
    expect(few).toContain("กำไรทั้งหมดมาจากไม่กี่ไม้นี้");
    expect(document.querySelector("[data-part=best] b")?.textContent).toBe("−20");
    const many = show(trades({ best: [1, 3, 4, 6], concentration: "concentrated" })).part("best");
    expect(many).toContain("มาจาก 4 ไม้นี้");
    expect(many).toContain("ตัด 4 ไม้ที่ดีที่สุด วงกลมแสดง 3 ไม้");
    expect(document.querySelectorAll("[data-circle]")).toHaveLength(3);
    expect(show(trades({ profit: [5, -50] })).part("best")).toContain(t.result.best.no_profit);
  });

  it("shows costs in percent and never in bps", () => {
    const costs = show(trades({ extraCost: 10 })).part("costs");
    expect(costs).toContain("ราว 0.12%แทบไม่เหลือ");
    expect(costs).toContain("หัก 0.10% ที่กรอกไว้แล้ว");
    expect(page()).not.toContain("bps");
    expect(page()).toContain("ต้นทุนเพิ่มได้อีก 0.12% ต่อการซื้อหรือขาย 1 ครั้งก่อนกำไรจะหมด");
    show(trades({ extraCost: 12.3456 }));
    expect(page()).toContain("(หักค่าธรรมเนียมที่ยังไม่รวมไปแล้ว 0.123456%");
    expect(show(trades({ profit: [5, -50] })).part("costs")).toContain(t.result.costs.no_profit);
    show(trades(), "en");
    expect(page()).not.toContain("bps");
  });

  it("says which falls count, and when there was none", () => {
    expect(show(trades()).part("drawdown")).toContain("−2.1% เมื่อจำลอง 2,000 รอบ มี 5% ที่หนักกว่า −4.7% คิดเฉพาะไม้ที่ปิดแล้ว ณ สิ้นวัน");
    const never = show(trades({ actual: 0, worst: null }));
    expect(never.part("drawdown")).toContain(t.result.drawdown.never);
    expect(document.querySelector("[data-worst]")).toBeNull();
  });

  it.each(["NO_EVIDENCE", "EVIDENCE_FOUND", "INCONCLUSIVE"] as const)("speaks of days for an account: %s", (verdict) => {
    for (const nTried of [1, 5, 150]) {
      const shown = show(equity({ verdict, nTried }));
      const text = page().replaceAll(t.result.costs.not_enough_data, "");
      expect(text).not.toContain("ไม้");
      expect(shown.part("costs")).toContain(t.result.costs.not_enough_data);
      expect(shown.part("best")).toContain("12 วัน");
      expect(document.querySelector("[data-bars],[data-circle]")).toBeNull();
      expect(page()).toContain("+8.3%");
      show(equity({ verdict, nTried }), "en");
      expect(page().replaceAll(english.check.result.costs.not_enough_data, "").replaceAll("has no trades", "")).not.toMatch(/\btrades?\b/);
    }
    show(equity({ verdict, cumulative: [0.1, -0.05] }));
    show(equity({ verdict, cumulative: [0.1, 0] }));
    expect(page()).not.toMatch(/−0(?:\.0+)?%/);
  });

  it("opens the method and all limitations in the page", () => {
    show(trades());
    const see = button(t.result.method.see);
    expect(document.getElementById("method")?.hidden).toBe(true);
    fireEvent.click(see);
    expect(see.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.id).toBe("method-title");
    const method = document.getElementById("method")!.textContent!;
    for (const text of ["สิ่งที่พบ:", "ความหมาย:", "สิ่งที่ต้องมี:", "0.02% ถึง 0.40%", "0.73 / 0.95", "จำนวนวันที่ปิดไม้3", "เพราะไม้ที่ปิดวันเดียวกันมักขึ้นลงตามกัน"]) {
      expect(method).toContain(text);
    }
    fireEvent.click(button(t.result.limits.see));
    const limits = document.getElementById("limits")!;
    expect(limits.hidden).toBe(false);
    expect(within(limits).getAllByRole("listitem")).toHaveLength(5);
    expect(limits.textContent).toContain(thai.tradecheck.limitations.dsr_is_estimate);
  });
});

describe("the sentences in English", () => {
  const ended = (text: string) => expect(text.trim(), text).toMatch(/[.?!]$/);
  const nothing = /[a-z0-9%)] (?:A (?:profit|loss) of|Exactly|Almost break-even|There (?:is|are)|The |Your |Pure |This |At least)/;

  it.each([
    ["in", {}], ["above", { band: [-100, 200] }], ["below", { band: [300, 400] }],
    ["loss", { profit: [5, -105] }], ["even", { profit: [105, -105] }],
    ["found", { verdict: "EVIDENCE_FOUND", dsr: 0.97 }], ["INCONCLUSIVE", { verdict: "INCONCLUSIVE" }],
    ["both tests missed", { missed: ["dsr", "interval"] }],
  ] as const)("end with a full stop: %s", (_, options) => {
    for (const nTried of [1, 5, 150]) {
      const given = { ...(options as object), nTried };
      for (const result of [trades(given), equity("profit" in options ? { nTried } : given)]) {
        const { line } = show(result, "en");
        const [meaning, sentence] = [...document.querySelectorAll("[data-line-text] > span")].map((one) => one.textContent!);
        ended(meaning!);
        ended(sentence!);
        expect(line).not.toMatch(nothing);
        const paragraphs = [...document.querySelectorAll("[data-part] p")].map((one) => {
          const copy = one.cloneNode(true) as HTMLElement;
          copy.querySelectorAll("button").forEach((button) => button.remove());
          copy.querySelectorAll("span.block").forEach((block) => ended(block.textContent!));
          return copy.textContent!.trim();
        });
        paragraphs.filter((text) => text !== "").forEach(ended);
        paragraphs.forEach((text) => expect(text).not.toMatch(nothing));
      }
    }
  });

  it("say that the DSR must be at least so high", () => {
    expect(show(trades(), "en").why).toContain("The DSR is 0.73 and must be at least 0.95.");
    expect(show(trades({ verdict: "EVIDENCE_FOUND", dsr: 0.97 }), "en").why).toContain(
      "The DSR is 0.97 and must be at least 0.95, and the lower end",
    );
    expect(show(trades(), "en").line).toBe(
      "Cannot be told apart from luck yet. A profit of +220 from 6 trades, but the best of 5 tries can get a result like this by chance.",
    );
  });
});

describe("the sample file", () => {
  it("has the numbers of the spec", () => {
    const shown = show(sample);
    expect(shown.line).toContain("กำไร +1,021 จาก 60 ไม้");
    expect(shown.why).toContain("คะแนน DSR ได้ 0.73");
    expect(shown.part("best")).toContain("เหลือ +650");
    expect(shown.part("costs")).toContain("ราว 0.42%");
    expect(shown.part("drawdown")).toContain("หนักสุด −2.1%");
    expect(shown.part("drawdown")).toContain("หนักกว่า −4.7%");
    expect(document.querySelector("[data-fall]")?.textContent).toBe("ติดลบสุด −2.1%");
  });
});

it("never ends a line inside of the word that turns the limitation around", () => {
  show(trades());
  fireEvent.click(button(t.result.limits.see));
  const kept = [...document.querySelectorAll("span.whitespace-nowrap")].filter((one) => one.textContent === "ไม่ได้");
  const inside = (place: Element) => kept.some((one) => place.contains(one));
  const see = button(t.result.limits.hide);
  expect(see.className).toContain("whitespace-nowrap");
  expect(inside(see.parentElement!)).toBe(true);
  expect(see.parentElement!.textContent).toContain(t.result.limits.short);
});

describe("the chart of a result", () => {
  it("shows a small fall as the text next to it does", () => {
    const { part } = show(trades({ actual: -0.0004 }));
    expect(part("drawdown")).toContain("หนักสุด −0.04%");
    expect(document.querySelector("[data-fall]")?.textContent).toBe("ติดลบสุด −0.04%");
  });

  const slider = () => screen.getByRole("slider");
  const key = (name: string) => fireEvent.keyDown(slider(), { key: name });
  const read = () => slider().getAttribute("aria-valuetext");

  it("reads every trade with the keys", () => {
    show(trades({ symbols: ["<b>X</b>", "B", "C", "D", "E", "F"] }));
    expect(read()).toBe("ไม้ที่ 6 F ปิด 3 ม.ค. 2026 ไม้นี้ +50 สะสม +220 โชค 90%: −100 ถึง +400");
    key("Home");
    expect(read()).toBe("ไม้ที่ 1 <b>X</b> ปิด 1 ม.ค. 2026 ไม้นี้ +100 สะสม +100");
    expect(document.querySelector("b")?.textContent).not.toBe("X");
    expect(document.querySelector("[data-readout]")?.textContent).toContain("<b>X</b>");
    key("ArrowLeft");
    expect(slider().getAttribute("aria-valuenow")).toBe("1");
    key("ArrowRight");
    expect(slider().getAttribute("aria-valuenow")).toBe("2");
    key("Escape");
    expect(document.querySelector("[data-readout]")?.textContent).toBe("ชี้ แตะ หรือกดลูกศรเพื่อดูทีละไม้");
  });

  it("follows a finger, until it is somewhere else", () => {
    show(trades());
    vi.spyOn(slider(), "getBoundingClientRect").mockReturnValue({ left: 0, width: 600 } as DOMRect);
    fireEvent.pointerDown(slider(), { clientX: 290 });
    expect(slider().getAttribute("aria-valuenow")).toBe("3");
    fireEvent.pointerDown(document.body);
    expect(slider().getAttribute("aria-valuenow")).toBe("6");
  });

  it("works for one trade", () => {
    show(trades({ profit: [30], best: [1], verdict: "INCONCLUSIVE" }));
    expect(slider().getAttribute("aria-valuemax")).toBe("1");
    expect(document.body.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it("groups 5,000 trades in bars, but counts and reads each", () => {
    const profit = Array.from({ length: 5000 }, (_, at) => (at % 5 === 0 ? 0 : at % 2 ? 3 : -2));
    show(trades({ profit, best: [2, 4, 8] }));
    const per = Number(document.querySelector<HTMLElement>("[data-bars]")?.dataset.bars);
    expect(per).toBeGreaterThan(1);
    expect(page()).toContain(`1 แท่ง = ${per} ไม้`);
    expect(page()).toContain("กำไร 2,000 ไม้ ขาดทุน 2,000 ไม้ เท่าทุน 1,000 ไม้");
    expect(document.querySelectorAll("[data-circle]")).toHaveLength(3);
    fireEvent.click(button(t.result.chart.to_table));
    expect(document.querySelectorAll("tbody tr").length).toBeLessThan(120);
    expect(page()).toContain("1–100 จาก 5,000");
    fireEvent.click(button(t.result.chart.table.next));
    expect(page()).toContain("101–200 จาก 5,000");
  });
});
