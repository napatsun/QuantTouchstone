// @vitest-environment jsdom
/** "Update now" on /status (spec 05, section 3.2). Every answer here is made up. */
import { readFileSync } from "node:fs";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Status } from "../components/status/status";
import { COMMANDS } from "../components/status/update";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { Problem } from "../lib/api/problem";
import { cache } from "../lib/api/use-answer";
import type { ShareCount } from "../lib/status/approvals";
import {
  BLOCKED, createUpdates, REPORTS, RESULTS, RETRY, shownUpdate, STATES, type Update, type UpdateStatus,
} from "../lib/status/updates";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { failure } from "./backtest-api";
import { approved, demo, NOW, share, status } from "./status-data";

vi.hoisted(() => {
  // The signal of jsdom is not the one that the Request of Node takes.
  const Plain = globalThis.Request;
  globalThis.Request = class extends Plain {
    constructor(input: RequestInfo | URL, init: RequestInit = {}) {
      super(input, { ...init, signal: null });
    }
  };
});

type Reply = { status?: number; body: unknown };
const [LATEST, PRESS, DATA, LIST, APPROVE] = [
  "GET /data-updates/latest", "POST /data-updates", "GET /status/data", "GET /share-approvals", "POST /share-approvals",
];
const at = (minutes: number): string => new Date(NOW.getTime() + minutes * 60_000).toISOString();

const made = (changes: Partial<Update> = {}): Update => ({
  id: "run-1", state: "requested", asked_at: at(0), started_at: null, finished_at: null,
  result: null, reports: null, unused_decisions: null, missing_sources: null, retry_at: null, retry_reason: null,
  ...changes,
});
const running = (changes: Partial<Update> = {}) => made({ state: "running", started_at: at(0), ...changes });
const ended = (changes: Partial<Update> = {}) =>
  running({ state: "finished", finished_at: at(1), result: "updated", reports: "not_needed",
    unused_decisions: 0, missing_sources: 0, ...changes });
/** A code of a newer API. */
const code = <T,>(text: string) => text as unknown as T;

class Api {
  asked: string[] = [];
  latest: UpdateStatus = { blocked_by: null, retry_at: null, unused_decisions: 0, report_seconds: 400, update: null };
  data = status();
  shares: ShareCount[] = [];
  /** Instead of the normal answer, one for each request. */
  next: Record<string, (() => Reply | Promise<Reply>)[]> = {};
  constructor(readonly isDemo = false) {}
  count = (name: string) => this.asked.filter((one) => one === name).length;
  set(update: Update | null, changes: Partial<UpdateStatus> = {}) {
    const isBusy = update?.state === "running";
    this.latest = { ...this.latest, blocked_by: isBusy ? "update_running" : null, update, ...changes };
  }
  good = (data: unknown, code = 200): Reply => ({
    status: code,
    body: { data, meta: { is_demo: this.isDemo, freshness: "eod", as_of: null, sources: [], warnings: [] } },
  });
  reach = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const name = `${init.method ?? "GET"} ${new URL(address, "http://api.example.test").pathname.replace("/api/v1", "")}`;
    this.asked.push(name);
    const own = this.next[name]?.shift();
    const answer = own ? await own() : this.answer(name);
    return Response.json(answer.body, { status: answer.status ?? 200 });
  };
  answer(name: string): Reply {
    switch (name) {
      case DATA: return this.good(this.data);
      case LIST: return this.good({ items: this.shares });
      case LATEST: return this.good(this.latest);
      case APPROVE:
        this.shares = this.shares.map(approved);
        return this.good({});
      default:
        this.set(made({ asked_at: new Date().toISOString() }));
        return this.good({ id: "run-1", is_new: true }, 202);
    }
  }
}

const fake = vi.hoisted(() => ({ demo: null as unknown, mine: null as unknown }) as { demo: Api; mine: Api });
const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { status: "accepted", checks: 0 };
  return {
    state,
    become(status: string) {
      state.status = status;
      [...listeners].forEach((listener) => listener());
    },
    session: {
      status: () => state.status,
      isLoginOpen: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      askApi: (path: string, init: RequestInit) => fake.mine.reach(path, init),
      check: () => void (state.checks += 1),
      ...{ signIn() {}, signOut() {}, acceptEnd() {} },
    },
  };
});
vi.mock("../lib/login/session", () => ({ session: login.session }));
vi.mock("../lib/api/server", () => ({
  API: "http://api.example.test",
  isWaking: () => false,
  onWaking: () => () => undefined,
  reach: (path: string, init: RequestInit) => fake.demo.reach(path, init),
}));

let api: Api;
let pixels = 1440;
let visibility = "visible";
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  [pixels, visibility] = [1440, "visible"];
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: pixels >= Number(/\d+/.exec(query)![0]), addEventListener() {}, removeEventListener() {},
  }));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  Element.prototype.scrollIntoView = () => undefined;
  sessionStorage.clear();
  localStorage.clear();
  cache.clear();
  fake.demo = new Api(true);
  fake.demo.data = demo();
  api = fake.mine = new Api();
  choice.choose("mine");
  login.state.checks = 0;
  login.become("accepted");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => after(20);
async function open(language: Language = "th") {
  const shown = render(
    <NextIntlClientProvider locale={language} messages={language === "th" ? thai : english} timeZone="Asia/Bangkok">
      <Status />
    </NextIntlClientProvider>,
  );
  await settle();
  return shown;
}
const text = () => document.body.textContent ?? "";
const button = (name: string | RegExp = "อัปเดตตอนนี้") => screen.getByRole("button", { name });
const isOff = (name?: string | RegExp) => button(name).getAttribute("aria-disabled") === "true";
/** What is said next to the button, without the copy for a screen reader. */
const message = () => document.getElementById(button().getAttribute("aria-describedby")!)?.textContent ?? "";
const spoken = () => screen.getAllByRole("status").map((one) => one.textContent).join("|");
async function press() {
  fireEvent.click(button());
  await settle();
}
async function see(visible: boolean) {
  visibility = visible ? "visible" : "hidden";
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await settle();
}
/** Press, and the run ends before the next look. */
async function finish(update: Partial<Update>, changes: Partial<UpdateStatus> = {}) {
  await press();
  api.set(ended(update), changes);
  await after(1000);
}
const words = thai.status.update;
const shown = (part: string, values: Record<string, string | number> = {}) =>
  Object.entries(values).reduce((all, [name, value]) => all.replaceAll(`{${name}}`, String(value)), part);

describe("the codes of the API", () => {
  const schema = readFileSync("lib/api/schema.d.ts", "utf8");
  const part = (name: string) => schema.split(new RegExp(`\\n {8}${name}: \\{`))[1]!.split("\n        };")[0]!;
  const codes = (type: string, field: string) =>
    [...new RegExp(`\\n {12}${field}: ([^;]+);`).exec(part(type))![1]!.matchAll(/"(\w+)"/g)].map(([, one]) => one!).sort();
  const names = (known: object) => Object.keys(known).sort();

  it("are all known here, and no others", () => {
    const blocked = /\n {8}Blocked: ([^;]+);/.exec(schema)![1]!;
    expect([...blocked.matchAll(/"(\w+)"/g)].map(([, one]) => one).sort()).toEqual(names(BLOCKED));
    expect(codes("Update", "state")).toEqual(names(STATES));
    expect(codes("Update", "result")).toEqual(names(RESULTS));
    expect(codes("Update", "reports")).toEqual(names(REPORTS));
    expect(codes("Update", "retry_reason")).toEqual(names(RETRY));
  });

  it("have their texts in both languages", () => {
    for (const { status } of [thai, english]) {
      const { results, reports, retry } = status.update;
      expect(names(results)).toEqual([...names(RESULTS), "not_started", "unknown"].sort());
      expect(names(reports)).toEqual([...names(REPORTS).filter((one) => one !== "not_needed"), "unknown"].sort());
      expect(names(retry)).toEqual([...names(RETRY).filter((one) => one !== "not_published"), "unknown"].sort());
    }
  });

  it("have commands that are in the runbook", () => {
    const runbook = readFileSync("../../docs/runbooks/schedule.md", "utf8").split("\n").map((line) => line.trim());
    for (const command of Object.values(COMMANDS).flat()) {
      expect(runbook).toContain(command);
    }
  });
});

describe("the texts", () => {
  const all = (part: object): string[] =>
    Object.values(part).flatMap((value) => (typeof value === "string" ? [value] : all(value as object)));

  it("have no sign that the core does not allow, and name what the page shows", () => {
    for (const one of [...all(thai.status.update), ...all(english.status.update)]) {
      expect(one).not.toMatch(/['<]/);
    }
    expect(words.unused.press).toContain(`"${words.button}"`);
    expect(words.results.incomplete.pointer).toContain(`"${thai.status.notices.title}"`);
    expect(english.status.update.unused.press).toContain(`"${english.status.update.button}"`);
    expect(english.status.update.results.incomplete.pointer).toContain(`"${english.status.notices.title}"`);
  });

  it("end each English sentence with a period", () => {
    const { button: _, look_again, command, command_of, ...sentences } = english.status.update;
    expect([_, look_again, command, command_of]).toHaveLength(4);
    for (const one of [...all(sentences), english.status.shares.locked, english.status.notices.running_followed]) {
      expect(one).toMatch(/(\.|\{text\})$/);
    }
  });
});

describe("the button", () => {
  it("is there and says nothing while nothing happens", async () => {
    await open();
    expect(isOff()).toBe(false);
    expect(message()).toBe("");
    await after(600_000);
    expect(api.count(LATEST)).toBe(1); // it only asks again during a run
  });

  it.each([390, 800, 1440])("is once on a page of %i px, with the text next to it", async (width) => {
    pixels = width;
    await open();
    await press();
    expect(screen.getAllByRole("button", { name: words.button })).toHaveLength(1);
    expect(message()).toBe(shown(words.requested, { time: "12:00 น." }));
  });

  it("keeps its room and cannot be pressed before the first answer", async () => {
    const first = Promise.withResolvers<Reply>();
    api.next[LATEST] = [() => first.promise];
    await open();
    expect(button().className).toContain("invisible");
    first.resolve(api.answer(LATEST));
    await settle();
    expect(button().className).not.toContain("invisible");
  });

  it.each(["signed_out", "demo"])("is not in the demo (%s), and nothing is asked", async (how) => {
    if (how === "demo") {
      choice.choose("demo");
    } else {
      login.become("signed_out");
    }
    await open();
    await see(false);
    await see(true);
    expect(screen.queryByRole("button", { name: words.button })).toBeNull();
    expect([...api.asked, ...fake.demo.asked].filter((one) => one.includes("data-updates"))).toEqual([]);
  });

  it("is hidden where it can never work", async () => {
    api.set(null, { blocked_by: "not_supported" });
    await open();
    expect(screen.queryByRole("button", { name: words.button })).toBeNull();
    expect(text()).not.toContain("กดไม่ได้");
  });

  it.each(["timer_not_installed", "other_database", "timer_too_old"] as const)("says why not: %s", async (why) => {
    api.set(null, { blocked_by: why });
    await open();
    expect(isOff()).toBe(true);
    expect(message()).toBe(words.blocked[why]);
    await press();
    expect(api.count(PRESS)).toBe(0);
    expect(screen.queryAllByRole("button", { name: "คัดลอกคำสั่ง" })).toHaveLength(why === "timer_too_old" ? 1 : 0);
  });

  it("copies the command exactly as it is shown", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    api.set(null, { blocked_by: "timer_too_old" });
    await open();
    fireEvent.click(button("คัดลอกคำสั่ง"));
    await settle();
    expect(writeText).toHaveBeenCalledWith("uv run qts schedule update");
    expect(document.querySelector("pre")!.textContent).toBe("uv run qts schedule update");
  });

  it("names a reason that it does not know", async () => {
    api.set(null, { blocked_by: code("made_up") });
    await open();
    expect(message()).toBe(shown(words.blocked.unknown, { code: "made_up" }));
  });

  it("can be pressed again by itself once it is time", async () => {
    api.set(ended({ result: "not_published" }), { retry_at: at(8) });
    await open();
    expect(isOff()).toBe(true);
    expect(message()).toBe(shown(words.blocked.too_soon, { time: "12:08 น." }));
    await after(8 * 60_000);
    expect(isOff()).toBe(false);
    expect(message()).toBe("");
    expect(api.count(LATEST)).toBe(1);
  });
});

describe("a run", () => {
  it("is asked for once, also when somebody presses fast", async () => {
    await open();
    const answer = Promise.withResolvers<Reply>();
    api.next[PRESS] = [() => answer.promise];
    button().focus();
    for (let turn = 0; turn < 5; turn += 1) {
      fireEvent.click(button());
    }
    await after(30_000); // launchd can need that long
    expect(message()).toBe(words.sending);
    expect(isOff()).toBe(true);
    expect(document.activeElement).toBe(button());
    answer.resolve(api.answer(PRESS));
    await settle();
    expect(api.count(PRESS)).toBe(1);
    expect(message()).toBe(shown(words.requested, { time: "12:00 น." }));
  });

  it("goes from asked to running to its result, and loads everything of the owner again", async () => {
    cache.setQueryData(["mine", "heatmap", "1d"], "old");
    await open();
    await press();
    api.set(running());
    await after(1000);
    expect(message()).toBe(shown(words.running, { time: "12:00 น." }) + shown(words.duration.minutes, { minutes: 7 }));
    expect(text()).not.toContain("%");
    const data = Promise.withResolvers<Reply>();
    api.next[DATA] = [() => data.promise];
    api.set(ended());
    await after(2000);
    expect(message()).toBe("อัปเดตเสร็จแล้ว ดูวันที่ของแต่ละแหล่งในรายการ");
    expect(text()).toContain("ราคาหุ้นเป็นของวันล่าสุดแล้ว"); // the old data stays meanwhile
    data.resolve(api.good(status({ "prices/alpaca": { data_through: "2026-12-31", expected_through: "2026-12-31" } })));
    await settle();
    expect(text()).toContain("31 ธ.ค. 2026");
    expect([api.count(DATA), api.count(LIST)]).toEqual([2, 2]);
    expect(cache.getQueryState(["mine", "heatmap", "1d"])!.isInvalidated).toBe(true);
    expect(isOff()).toBe(false);
    const asked = api.count(LATEST);
    await after(600_000);
    expect(api.count(LATEST)).toBe(asked);
  });

  it.each([[30, words.duration.short], [null, words.duration.unknown]])("took %s s the last time", async (seconds, part) => {
    api.set(running(), { report_seconds: seconds });
    await open();
    expect(message()).toContain(part);
  });

  it("is seen by a page that is opened while it runs, with the day if it is another one", async () => {
    api.set(running({ started_at: "2026-12-30T15:00:00Z" }));
    await open();
    expect(message()).toContain("เริ่ม 30 ธ.ค. 2026 22:00 น.");
    expect(isOff()).toBe(true);
    expect(sessionStorage.length + localStorage.length).toBe(0);
    api.set(ended({ result: "complete" }));
    await after(1000);
    expect(message()).toBe("ข้อมูลครบอยู่แล้ว ไม่มีอะไรต้องดึงเพิ่ม");
  });

  it("that ended before is not shown", async () => {
    api.set(ended({ result: "failed" }));
    await open();
    expect(message()).toBe("");
    expect(isOff()).toBe(false);
  });

  it("is asked about less often when it is long", async () => {
    api.set(running());
    const stop = createUpdates().start(); // without the page, which takes long to draw so often
    await after(120_000);
    const first = api.count(LATEST);
    expect(first).toBeGreaterThan(20);
    await after(480_000);
    const second = api.count(LATEST) - first;
    expect(second).toBeLessThanOrEqual(33);
    await after(600_000);
    expect(api.count(LATEST) - first - second).toBeLessThanOrEqual(21);
    stop();
  });

  it("is not asked about in a tab that is hidden, and at once when it is back", async () => {
    api.set(running());
    await open();
    await see(false);
    await after(300_000);
    expect(api.count(LATEST)).toBe(1);
    api.set(ended());
    await see(true);
    expect(api.count(LATEST)).toBe(2);
    expect(message()).toContain("อัปเดตเสร็จแล้ว");
  });

  it("is not asked about after the page was left", async () => {
    api.set(running());
    const { unmount } = await open();
    unmount();
    await after(60_000);
    expect(api.count(LATEST)).toBe(1);
  });

  it("is said aloud once, not at every look", async () => {
    api.set(running());
    await open();
    const before = spoken();
    expect(before).toContain("กำลังอัปเดต");
    const region = screen.getAllByRole("status").find((one) => one.textContent!.includes("กำลังอัปเดต"))!;
    let changes = 0;
    new MutationObserver(() => (changes += 1)).observe(region, { childList: true, characterData: true, subtree: true });
    await after(60_000);
    expect(spoken()).toBe(before);
    expect(changes).toBe(0);
  });

  it("is not taken back by an older answer that comes late", async () => {
    api.set(running());
    await open();
    const late = Promise.withResolvers<Reply>();
    const old = api.answer(LATEST);
    api.next[LATEST] = [() => late.promise];
    await after(1000);
    api.set(ended());
    await see(true);
    expect(message()).toContain("อัปเดตเสร็จแล้ว");
    late.resolve(old);
    await settle();
    expect(message()).toContain("อัปเดตเสร็จแล้ว");
    expect(isOff()).toBe(false);
  });

  it("goes on when the state cannot be asked for a while", async () => {
    api.set(running());
    await open();
    api.next[LATEST] = [() => failure(503, "DATABASE_UNAVAILABLE") as Reply, () => failure(500, "INTERNAL") as Reply];
    await after(1000);
    expect(message()).toContain("กำลังอัปเดต"); // one is no news
    await after(5000);
    expect(message()).toBe(words.trouble);
    expect(text()).toContain("ราคาหุ้นเป็นของวันล่าสุดแล้ว");
    api.set(ended());
    await after(5000);
    expect(message()).toContain("อัปเดตเสร็จแล้ว");
  });

  it("whose result is gone says so", async () => {
    await open();
    await press();
    api.set(null);
    await after(1000);
    expect(message()).toBe(words.said.lost);
    expect(isOff()).toBe(false);
  });

  it("does not take the last moment of the timer for another run", async () => {
    await open();
    await press();
    api.set(ended(), { blocked_by: "update_running" });
    await after(1000);
    expect(message()).toBe("อัปเดตเสร็จแล้ว ดูวันที่ของแต่ละแหล่งในรายการ");
    expect(isOff()).toBe(true);
    api.set(ended());
    await after(1000);
    expect(message()).toBe("อัปเดตเสร็จแล้ว ดูวันที่ของแต่ละแหล่งในรายการ");
    expect(isOff()).toBe(false);
  });
});

describe("the result", () => {
  const plain = ["updated", "complete", "not_published"];
  it.each(Object.keys(RESULTS) as (keyof typeof RESULTS)[])("has its text: %s", async (result) => {
    await open();
    await finish({ result, missing_sources: 2, ...(result === "not_published" ? { retry_at: at(11), retry_reason: "not_published" } : {}) },
      result === "not_published" ? { retry_at: at(11) } : {});
    const own = words.results[result];
    expect(message()).toContain(shown(own.title, { count: 2 }));
    if ("text" in own) {
      expect(message()).toContain(shown(own.text, { time: "12:11 น." }));
    }
    expect(spoken()).toContain("text" in own ? shown(own.text, { time: "12:11 น." }) : own.title);
    const box = document.getElementById(button().getAttribute("aria-describedby")!)!.parentElement!;
    expect(box.className.includes("border-warn")).toBe(!plain.includes(result));
    expect(isOff()).toBe(result === "not_published");
    expect(message()).not.toContain(words.blocked.too_soon.slice(-20));
  });

  it("says that it can be pressed once the sources had their time", async () => {
    await open();
    await finish({ result: "not_published", missing_sources: null, retry_at: at(11), retry_reason: "not_published" }, { retry_at: at(11) });
    expect(message()).toContain(words.results.not_published.title_plain);
    await after(11 * 60_000);
    expect(message()).toContain(words.results.not_published.text_now);
    expect(isOff()).toBe(false);
  });

  it("of a run that nobody took can be tried again", async () => {
    await open();
    await press();
    api.set(made({ state: "not_started" }));
    await after(1000);
    expect(message()).toBe(`${words.results.not_started.title} ${words.results.not_started.text}`);
    expect(isOff()).toBe(false);
  });

  it("names codes that it does not know", async () => {
    await open();
    await finish({ result: code("new_result") });
    expect(message()).toContain("(new_result)");
    await finish({ result: "incomplete", reports: code("new_reports"), retry_at: at(30), retry_reason: code("new_reason") });
    expect(message()).toContain("(new_reports)");
    expect(message()).toContain("(new_reason)");
  });

  it.each(Object.keys(REPORTS) as (keyof typeof REPORTS)[])("says how the reports went: %s", async (reports) => {
    await open();
    await finish({ result: "incomplete", reports });
    expect(message()).toBe(words.results.incomplete.title + (reports === "not_needed" ? "" : words.reports[reports]));
    expect(screen.queryAllByRole("button", { name: "คัดลอกคำสั่ง" })).toHaveLength(reports === "not_set_up" ? 1 : 0);
  });

  it.each(["weekly_failed", "sec_refused"] as const)("lets one press before the reports can be tried: %s", async (why) => {
    await open();
    await finish({ result: "incomplete", reports: "failed", retry_at: at(31), retry_reason: why });
    expect(message()).toContain(shown(words.retry[why], { time: "12:31 น." }));
    expect(isOff()).toBe(false);
  });

  it("leads to the sources with a problem, only if the page names one", async () => {
    await open();
    await finish({ result: "incomplete", missing_sources: 3 });
    expect(screen.queryByRole("button", { name: words.results.incomplete.pointer })).toBeNull();
    api.data = status({ "fx/ecb": { status: "failed" } });
    await finish({ result: "incomplete", missing_sources: 3 });
    expect(message()).not.toMatch(/3|ECB|ค่าเงิน/);
    fireEvent.click(button(words.results.incomplete.pointer));
    expect(document.activeElement!.textContent).toBe("ข้อควรรู้");
  });
});

describe("another run", () => {
  it("is followed until it ends", async () => {
    api.set(ended(), { blocked_by: "update_running" });
    await open();
    expect(message()).toBe(words.other_running);
    expect(isOff()).toBe(true);
    api.set(ended());
    await after(1000);
    expect(message()).toBe(words.said.other_ended);
    expect(api.count(DATA)).toBe(2);
    expect(isOff()).toBe(false);
  });

  it("can have been pressed in another tab, and then its result is shown", async () => {
    await open();
    api.next[PRESS] = [() => {
      api.set(running({ id: "run-2" }));
      return failure(409, "CONFLICT", { reason: "update_running" }) as Reply;
    }];
    await press();
    expect(message()).toContain("กำลังอัปเดต เริ่ม");
    api.set(ended({ id: "run-2", result: "busy" }));
    await after(1000);
    expect(message()).toContain(words.results.busy.text);
  });

  it("does not put the result of one tab under the press of another", async () => {
    const [first, second] = [createUpdates(), createUpdates()];
    const stops = [first.start(), second.start()];
    await after(10);
    first.press();
    await after(10);
    api.set(ended({ id: "run-1", result: "failed" }));
    await after(1000);
    expect(shownUpdate(first.now())?.result).toBe("failed");
    second.look(); // it was open all the time, and never saw that run go on
    await after(10);
    expect([shownUpdate(second.now()), second.now().said]).toEqual([null, null]);

    api.next[PRESS] = [() => {
      api.set(running({ id: "run-2" }));
      return api.good({ id: "run-2", is_new: true }, 202);
    }];
    second.press();
    await after(10);
    api.set(ended({ id: "run-2", result: "updated" }));
    await after(1000);
    expect(shownUpdate(second.now())?.result).toBe("updated");
    first.look();
    await after(10);
    expect(shownUpdate(first.now())).toBeNull(); // not the old result, and not the one of the other tab
    stops.forEach((stop) => stop());
  });
});

describe("a press that is refused", () => {
  const refuse = (status: number, name: string, details: object = {}) =>
    (api.next[PRESS] = [() => failure(status, name, details) as Reply]);

  it.each(["timer_not_installed", "other_database", "timer_too_old", "not_supported"] as const)("with %s", async (reason) => {
    await open();
    refuse(409, "CONFLICT", { reason });
    api.set(null, { blocked_by: reason });
    await press();
    if (reason === "not_supported") {
      expect(screen.queryByRole("button", { name: words.button })).toBeNull();
    } else {
      expect(message()).toBe(words.blocked[reason]);
    }
  });

  it("with update_running, which is over by then", async () => {
    await open();
    refuse(409, "CONFLICT", { reason: "update_running" });
    await press();
    expect(message()).toBe(words.said.other_ended);
  });

  it("with too_soon, also if the state cannot be asked", async () => {
    await open();
    refuse(409, "CONFLICT", { reason: "too_soon", retry_at: at(5) });
    api.next[LATEST] = [() => failure(500, "INTERNAL") as Reply];
    await press();
    expect(message()).toBe(shown(words.blocked.too_soon, { time: "12:05 น." }));
    expect(isOff()).toBe(true);
    await after(5 * 60_000);
    expect(isOff()).toBe(false);
  });

  it("with start_failed", async () => {
    await open();
    refuse(409, "CONFLICT", { reason: "start_failed" });
    await press();
    expect(message()).toBe(words.said.start_failed);
    expect(isOff()).toBe(false);
  });

  it("with a reason that it does not know", async () => {
    await open();
    refuse(409, "CONFLICT", { reason: "made_up" });
    await press();
    expect(message()).toContain("(made_up)");
  });

  it("with 429", async () => {
    await open();
    refuse(429, "RATE_LIMITED", { retry_after_seconds: 42 });
    await press();
    expect(message()).toContain("รอ 42 วินาที");
  });

  it("with 401, and asks about the login", async () => {
    await open();
    refuse(401, "UNAUTHENTICATED");
    await press();
    expect(message()).toBe(words.said.not_accepted);
    expect(login.state.checks).toBe(1);
    expect(api.count(PRESS)).toBe(1);
  });

  it("with 403", async () => {
    await open();
    refuse(403, "OWNER_ONLY");
    await press();
    expect(message()).toContain(thai.errors.owner_only);
  });

  it("with 503, after it looked if something began", async () => {
    await open();
    refuse(503, "DATABASE_UNAVAILABLE");
    await press();
    expect(message()).toBe(words.checking);
    await after(3000);
    expect(message()).toBe(`ยังไม่ได้เริ่มอัปเดต ${thai.errors.database_unavailable}`);
    expect(text()).toContain("made-up-id");
    expect(api.count(PRESS)).toBe(1);
  });
});

describe("a press without an answer", () => {
  it("that arrived is followed", async () => {
    api.set(ended({ id: "run-0", asked_at: at(-60) }));
    await open();
    api.next[PRESS] = [() => {
      api.set(running({ id: "run-1" }));
      return Promise.reject(new Problem("unsure"));
    }];
    await press();
    expect(message()).toContain("กำลังอัปเดต");
    api.set(ended());
    await after(1000);
    expect(message()).toContain("อัปเดตเสร็จแล้ว");
    expect(api.count(PRESS)).toBe(1);
  });

  it("that arrived and is over already has its result", async () => {
    api.set(ended({ id: "run-0", asked_at: at(-60) }));
    await open();
    api.next[PRESS] = [() => {
      api.set(ended({ result: "complete", asked_at: new Date().toISOString() }));
      return Promise.reject(new Problem("unsure"));
    }];
    await press();
    expect(message()).toContain("ข้อมูลครบอยู่แล้ว");
  });

  it("that did not arrive can be pressed again, by hand", async () => {
    api.set(ended({ id: "run-0", asked_at: at(-60), result: "failed" }));
    await open();
    api.next[PRESS] = [() => Promise.reject(new Problem("unsure"))];
    await press();
    expect(isOff()).toBe(true);
    await after(3000);
    expect(message()).toBe("ไม่ได้รับคำตอบ และไม่พบรอบใหม่ กดใหม่ได้");
    expect(isOff()).toBe(false);
    await after(60_000);
    expect(api.count(PRESS)).toBe(1);
  });

  it("stays closed until the state is known", async () => {
    await open();
    api.next[PRESS] = [() => Promise.reject(new Problem("unsure"))];
    api.next[LATEST] = Array.from({ length: 4 }, () => () => Promise.reject(new Problem("no_answer")));
    await press();
    await after(14_000);
    expect(message()).toBe(words.trouble);
    expect(isOff()).toBe(true);
    await after(20_000);
    expect(message()).toBe(words.said.not_found);
  });

  it("that could not be sent says so", async () => {
    await open();
    api.next[PRESS] = [() => Promise.reject(new Problem("no_answer"))];
    await press();
    expect(message()).toBe(words.said.not_sent);
    expect(isOff()).toBe(false);
  });
});

describe("a problem of the first look", () => {
  it("leaves the rest of the page, and can be tried again", async () => {
    api.next[LATEST] = [() => failure(500, "INTERNAL") as Reply];
    api.shares = [share("ACME")];
    await open();
    expect(text()).toContain("ราคาหุ้นเป็นของวันล่าสุดแล้ว");
    expect(text()).toContain("ACME รออนุมัติจำนวนหุ้น");
    expect(message()).toContain("ตรวจไม่ได้ว่าอัปเดตได้ไหม");
    expect(isOff()).toBe(true);
    await press();
    expect(api.count(PRESS)).toBe(0);
    fireEvent.click(button(words.look_again));
    await settle();
    expect(message()).toBe("");
    expect(isOff()).toBe(false);
  });
});

describe("the login", () => {
  it.each(["expired", "signed_out"])("ends in the middle of a run (%s): all is gone, and stays gone", async (how) => {
    api.set(running());
    await open();
    const late = Promise.withResolvers<Reply>();
    api.next[LATEST] = [() => late.promise];
    await after(1000);
    act(() => login.become(how));
    await settle();
    expect(text()).not.toMatch(/กำลังอัปเดต|อัปเดตตอนนี้|Alpaca/);
    late.resolve(api.good({ ...api.latest, blocked_by: null, update: ended() }));
    const asked = api.asked.length;
    await after(60_000);
    expect(text()).not.toMatch(/อัปเดตเสร็จแล้ว|อัปเดตตอนนี้/);
    expect(api.asked.length).toBe(asked);
    expect(cache.getQueryCache().findAll({ queryKey: ["mine"] })).toEqual([]);
  });
});

describe("share counts", () => {
  const locked = thai.status.shares.locked;
  /** Its room is always there. */
  const isSaid = () => !screen.getByText((_, one) => one?.tagName === "P" && one.textContent === locked).className.includes("invisible");

  it("cannot be decided during a run, and the open step stays", async () => {
    api.shares = [share("ACME"), approved(share("BETA"))];
    await open();
    fireEvent.click(button("อนุมัติ ACME"));
    expect(isSaid()).toBe(false);
    await press();
    expect(isSaid()).toBe(true);
    expect([isOff("ยืนยัน ACME"), isOff("ถอนการอนุมัติ BETA"), isOff("ยกเลิก ACME")]).toEqual([true, true, false]);
    expect(document.getElementById(button("ยืนยัน ACME").getAttribute("aria-describedby")!)!.textContent).toBe(locked);
    fireEvent.click(button("ยืนยัน ACME"));
    fireEvent.click(button("ถอนการอนุมัติ BETA"));
    await settle();
    expect(api.asked.filter((one) => one.startsWith("POST /share"))).toEqual([]);
    api.set(ended());
    await after(1000);
    expect(isSaid()).toBe(false);
    expect(text()).toContain("ใช้จำนวนหุ้นนี้กับ ACME ไหม");
    expect(isOff("ยืนยัน ACME")).toBe(false);
  });

  it("cannot be decided while another run is going on", async () => {
    api.shares = [share("ACME")];
    api.set(null, { blocked_by: "update_running" });
    await open();
    expect(isOff("อนุมัติ ACME")).toBe(true);
    fireEvent.click(button("อนุมัติ ACME"));
    expect(text()).not.toContain("ใช้จำนวนหุ้นนี้");
  });

  it("have the old words for a run that began just then, and it is followed", async () => {
    api.shares = [share("ACME")];
    await open();
    fireEvent.click(button("อนุมัติ ACME"));
    api.set(null, { blocked_by: "update_running" });
    api.next[APPROVE] = [() => failure(409, "CONFLICT", { reason: "ingest_running" }) as Reply];
    fireEvent.click(button("ยืนยัน ACME"));
    await settle();
    expect(text()).toContain(thai.status.shares.messages.ingest_running);
    expect(text()).toContain("ใช้จำนวนหุ้นนี้กับ ACME ไหม");
    expect(message()).toBe(words.other_running);
  });

  it("that are decided can be used at once", async () => {
    api.shares = [share("ACME")];
    await open();
    fireEvent.click(button("อนุมัติ ACME"));
    api.set(null, { unused_decisions: 1 });
    fireEvent.click(button("ยืนยัน ACME"));
    await settle();
    expect(text()).toContain(shown(words.unused.press, { count: 1 }));
    expect(message()).toBe(""); // once on the page, where it was decided
  });

  it("are next to the button when the list is empty", async () => {
    api.set(null, { unused_decisions: 2 });
    await open();
    expect(message()).toBe(shown(words.unused.press, { count: 2 }));
  });

  it("do not ask for a press that is not possible", async () => {
    api.set(null, { unused_decisions: 2, blocked_by: "other_database" });
    await open();
    expect(message()).toBe(words.blocked.other_database);
  });

  it.each([["partial", "no_use"], ["not_needed", "no_use"], ["failed", "later"], ["too_soon", "later"], ["not_set_up", "later"], ["read", "later"]] as const)(
    "that a run with %s left do not ask for the same again",
    async (reports, kind) => {
      await open();
      await finish({ result: "incomplete", reports, unused_decisions: 1 }, { unused_decisions: 1 });
      expect(message()).toContain(shown(words.unused[kind], { count: 1 }));
      expect(text()).not.toContain("เพื่อใช้ได้เลย");
      const commands = [...document.querySelectorAll("pre")].map((one) => one.textContent);
      expect(commands).toEqual(kind === "no_use" ? COMMANDS.reports : reports === "not_set_up" ? COMMANDS.email : []);
    },
  );

  it("that were left before the page was opened do not ask for it either", async () => {
    api.shares = [share("ACME")];
    api.set(ended({ result: "incomplete", reports: "partial", unused_decisions: 1 }), { unused_decisions: 1 });
    await open();
    expect(text()).toContain("กดซ้ำไม่ช่วย");
    expect(message()).toBe("");
    fireEvent.click(button("อนุมัติ ACME"));
    api.set(api.latest.update, { unused_decisions: 2 });
    fireEvent.click(button("ยืนยัน ACME"));
    await settle();
    expect(text()).toContain(shown(words.unused.press, { count: 2 })); // a new one can be used
  });
});

describe("what was there before", () => {
  it("does not tell to load the page again while it is followed", async () => {
    api.data = status({ "prices/alpaca": { status: "running" } });
    api.set(running());
    await open();
    expect(text()).toContain(thai.status.notices.running_followed);
    expect(text()).not.toContain("โหลดหน้านี้ใหม่เพื่อดูผล");
  });

  it("speaks English too", async () => {
    api.shares = [share("ACME")];
    await open("en");
    fireEvent.click(button("Update now"));
    await settle();
    api.set(running());
    await after(1000);
    expect(text()).toContain("Updating. Started at 12:00 ICT.");
    expect(text()).toContain("You can approve or take approval back again when this run ends.");
    api.set(ended({ result: "incomplete", reports: "partial", unused_decisions: 1 }), { unused_decisions: 1 });
    await after(2000);
    expect(text()).toContain("1 decision is still not used.");
    expect(text()).not.toMatch(/[ก-๙]/);
  });
});
