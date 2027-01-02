// @vitest-environment jsdom
/* eslint-disable react/display-name -- the answers of the made-up API are no components */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Backtest, PREVIEW_MS } from "../components/backtest/backtest";
import { monthEnds } from "../lib/months";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { cache } from "../lib/api/use-answer";
import type { Body } from "../lib/backtest/form";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { report } from "./audit-data";
import { failure, FakeApi, FAMILY, run, uuid } from "./backtest-api";

vi.hoisted(() => {
  // The signal of jsdom is not the one that the Request of Node takes.
  const Plain = globalThis.Request;
  globalThis.Request = class extends Plain {
    constructor(input: RequestInfo | URL, init: RequestInit = {}) {
      super(input, { ...init, signal: null });
    }
  };
});

const fake = vi.hoisted(() => ({ demo: null as FakeApi | null, mine: null as FakeApi | null }));
const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { status: "signed_out" };
  return {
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
      askApi: (path: string, init: RequestInit) => fake.mine!.reach(path, init),
      ...{ check() {}, signIn() {}, signOut() {}, acceptEnd() {} },
    },
  };
});
vi.mock("../lib/login/session", () => ({ session: login.session }));
vi.mock("../lib/api/server", () => ({
  API: "http://api.example.test",
  isWaking: () => false,
  onWaking: () => () => undefined,
  reach: (path: string, init: RequestInit) => fake.demo!.reach(path, init),
}));

const went = vi.hoisted(() => ({ to: [] as string[] }));
vi.mock("next/navigation", () => {
  const router = { push: (path: string) => went.to.push(path) };
  return { useRouter: () => router };
});

const drawn = vi.hoisted(() => ({
  options: {} as { layout?: { attributionLogo?: boolean } },
  line: [] as { color?: string; lineWidth?: number }[],
  move: (() => {}) as (event: { time?: string }) => void,
  sized: () => {},
  boxSized: () => {},
  watched: 0,
  fitted: 0,
  removed: 0,
}));
vi.mock("lightweight-charts", () => ({
  ...{
    ColorType: { Solid: "solid" },
    CrosshairMode: { Magnet: 1 },
    TickMarkType: { Year: 0 },
    LineSeries: {},
  },
  createChart(_: HTMLElement, options: object) {
    drawn.options = options;
    return {
      addSeries(_type: object, series: object) {
        drawn.line.push(series);
        return { setData() {}, applyOptions: (changes: object) => drawn.line.push(changes) };
      },
      timeScale: () => ({
        fitContent: () => (drawn.fitted += 1),
        subscribeSizeChange: (listener: () => void) => (drawn.sized = listener),
      }),
      ...{ applyOptions() {}, subscribeClick() {}, setCrosshairPosition() {} },
      subscribeCrosshairMove: (listener: typeof drawn.move) => (drawn.move = listener),
      remove: () => (drawn.removed += 1),
    };
  },
}));

let width = 1440;
const queries = new Set<() => void>();
function resize(next: number) {
  width = next;
  act(() => queries.forEach((listener) => listener()));
}

let api: FakeApi;
/** Aborted when the test that runs now took too long. */
let isOver: AbortSignal;
let ticking: Promise<void> = Promise.resolve();
beforeEach(({ signal }) => {
  isOver = signal;
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-20T05:00:00Z") });
  localStorage.clear();
  sessionStorage.clear();
  cache.clear();
  width = 1440;
  const watch = (listener: () => void) => ({
    observe: () => Object.assign(drawn, { boxSized: listener, watched: drawn.watched + 1 }),
    disconnect: () => (drawn.watched -= 1),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(listener: () => void) {
        Object.assign(this, watch(listener));
      }
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return width >= Number(/\d+/.exec(query)?.[0]);
    },
    addEventListener: (_: string, listener: () => void) => queries.add(listener),
    removeEventListener: (_: string, listener: () => void) => queries.delete(listener),
  }));
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  api = fake.demo = new FakeApi();
  fake.mine = new FakeApi(false);
  login.become("signed_out");
  choice.choose("mine");
  Object.assign(drawn, { line: [], removed: 0, fitted: 0, watched: 0 });
});
afterEach(async () => {
  await ticking; // of a test that took too long
  cleanup();
  queries.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = thai.backtest;
const STEP_MS = 5000;
/**
 * A test that took too long never comes back from here. It would go on in the page of the next test,
 * and that one would fail as well.
 */
async function tick(ms = 0) {
  const mine = isOver;
  const steps = async () => {
    for (let left = ms; left >= 0 && !mine.aborted; left -= STEP_MS) {
      await act(() => vi.advanceTimersByTimeAsync(Math.min(left, STEP_MS)));
    }
  };
  await (ticking = steps());
  if (mine.aborted) {
    await new Promise(() => undefined);
  }
}
/** Only the clock. What waits for a moment still waits as long as before. */
const jump = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Until the first preview is there. */
async function open(language: Language = "th") {
  const messages = language === "th" ? thai : english;
  render(
    <NextIntlClientProvider locale={language} messages={messages} timeZone="Asia/Bangkok">
      <Backtest />
    </NextIntlClientProvider>,
  );
  for (let turn = 0; turn < 8; turn++) {
    await tick(20);
  }
  await settle();
}
async function settle() {
  await tick(PREVIEW_MS);
  await tick(20);
  await tick(20);
}
const withFamily = (changes = {}, ...runs: ReturnType<typeof run>[]) => {
  api.runs = runs;
  api.families = [{ ...FAMILY, n_runs: runs.length, n_trials: runs.length, ...changes }];
};
const field = (name: string) =>
  screen.getByLabelText<HTMLInputElement>(name, { selector: "input, select, textarea" });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
/** Without the audit. The other one has its own tests. */
const runButton = () => button(t.run.only);
const isClosed = () => runButton().getAttribute("aria-disabled") === "true";
const page = () => document.body.textContent ?? "";
const rows = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");
const PREVIEW = "POST /backtests/preview";
const START = "POST /backtests";
const JOB = "GET /jobs/#";

describe("the first visit", () => {
  it("asks for a hypothesis first, says why, and writes none for the visitor", async () => {
    await open();
    expect(page()).toContain(t.family.why);
    expect(field(t.family.name).value).toBe("");
    expect(field(t.family.hypothesis_field).value).toBe("");
    expect(field(t.family.hypothesis_field).placeholder).toBe(t.family.hypothesis_example);
    expect(field(t.external.label).value).toBe("0");
    press(t.family.create);
    await tick();
    expect(screen.getAllByText(t.family.required)).toHaveLength(2);
    expect(api.count("POST /families")).toBe(0);
  });

  it("creates the group once and starts with DM01 and the agreed values", async () => {
    await open();
    type(t.family.name, " กลุ่มแรก ");
    type(t.family.hypothesis_field, "เพราะลองดู");
    type(t.external.label, "3");
    const create = button(t.family.create);
    fireEvent.click(create);
    fireEvent.click(create);
    await settle();
    await settle();
    expect(api.asked.filter(({ name }) => name === "POST /families").map(({ body }) => body)).toEqual([
      { name: "กลุ่มแรก", hypothesis: "เพราะลองดู", external_trials: 3 },
    ]);
    expect(field(t.asset.label).value).toBe("DM01 เดโม เทคโนโลยี 01");
    expect(api.last(PREVIEW)).toMatchObject({ instrument_id: 1, params: { fast: 20, slow: 100 } });
    expect(api.last(PREVIEW)).not.toHaveProperty("rf");
    expect(page()).toContain(t.table.empty);
  });

  it("does not send the group again when nobody knows whether it arrived", async () => {
    api.instead["POST /families"] = () => "lost";
    await open();
    type(t.family.name, "a");
    type(t.family.hypothesis_field, "b");
    press(t.family.create);
    await tick(60_000);
    expect(api.count("POST /families")).toBe(1);
    expect(screen.getByRole("alert").textContent).toContain(thai.states.problem.unsure);
    press(t.family.look);
    await tick(20);
    expect(api.count("GET /families")).toBe(2);
  });

  it("chooses no asset for the owner", async () => {
    login.become("accepted");
    fake.mine!.families = [{ ...FAMILY, expires_at: null }];
    await open();
    expect(field(t.asset.label).value).toBe("");
    expect(isClosed()).toBe(true);
    expect(page()).toContain(t.run.why_no_asset);
    expect(fake.mine!.count("GET /instruments/search")).toBe(0);
    expect(page()).toContain(thai.shell.owner_badge);
  });
});

describe("the group", () => {
  it("starts with the newest one and the values of its newest run", async () => {
    withFamily({}, run(5, { params: { fast: 10, slow: 60 }, rf: { annual: 0.03 } } as never), run(1));
    api.families.push({ ...FAMILY, id: uuid(7), name: "เก่ากว่า", hypothesis: "อีกแบบ" });
    await open();
    expect(field(t.family.label).value).toBe(FAMILY.id);
    expect(page()).toContain(FAMILY.hypothesis);
    expect(page()).toMatch(/หมดอายุ 21 ธ\.ค\. 2026/);
    expect(api.last(PREVIEW)).toMatchObject({
      ...{ params: { fast: 10, slow: 60 }, rf: { annual: 0.03 }, start: "2022-01-03", end: "2026-12-18" },
    });
    type(t.family.label, uuid(7));
    await settle();
    await settle();
    expect(page()).toContain("อีกแบบ");
    expect(api.last(PREVIEW)).toMatchObject({ family_id: uuid(7), params: { fast: 20, slow: 100 } });
  });

  it("adds what was tried elsewhere only with its own button, and never less", async () => {
    withFamily({ external_trials: 4, n_trials: 5 }, run(1));
    await open();
    expect(screen.queryByRole("button", { name: t.external.save })).toBeNull();
    type(t.external.label, "3");
    expect(page()).toContain("ลดไม่ได้ ตอนนี้บันทึกไว้ 4");
    expect(screen.queryByRole("button", { name: t.external.save })).toBeNull();
    type(t.external.label, "9");
    fireEvent.click(runButton());
    await tick(20);
    expect(api.count("PUT /families/#/external-trials")).toBe(0);
    press(t.external.save);
    await settle();
    expect(api.last("PUT /families/#/external-trials")).toEqual({ external_trials: 9 });
    expect(field(t.external.label).value).toBe("9");
  });
});

describe("the fields", () => {
  it("steps, types, and says beside the field what is wrong", async () => {
    withFamily();
    await open();
    press("เพิ่ม เส้นเร็ว (วัน)");
    expect(field("เส้นเร็ว (วัน)").value).toBe("25");
    fireEvent.keyDown(field("เส้นเร็ว (วัน)"), { key: "ArrowDown" });
    expect(field("เส้นเร็ว (วัน)").value).toBe("20");
    const before = api.count(PREVIEW);
    type("เส้นช้า (วัน)", "20");
    await settle();
    expect(field("เส้นเร็ว (วัน)").getAttribute("aria-invalid")).toBe("true");
    expect(page()).toContain("“เส้นเร็ว (วัน)” ต้องน้อยกว่า “เส้นช้า (วัน)”");
    expect(isClosed()).toBe(true);
    expect(page()).toContain("แก้ช่อง “เส้นเร็ว (วัน)” ก่อน");
    fireEvent.click(runButton());
    type("เส้นช้า (วัน)", "251");
    await settle();
    expect(page()).toContain("ใส่จำนวนเต็ม 20 ถึง 250");
    expect(api.count(PREVIEW)).toBe(before);
    expect(api.count(START)).toBe(0);
    press(t.run.to_field);
    expect(document.activeElement).toBe(field("เส้นช้า (วัน)"));
  });

  it("shows the seed only for the random strategy, and no parameters for buy and hold", async () => {
    withFamily();
    await open();
    expect(screen.queryByLabelText(t.fields.seed)).toBeNull();
    type(t.strategy, "random");
    await settle();
    expect(field(t.fields.seed).value).toBe("42");
    type(t.fields.seed, "7");
    await settle();
    expect(api.last(PREVIEW)).toMatchObject({ strategy: "random", params: { hold: 10 }, seed: 7 });
    type(t.strategy, "buy_hold");
    await settle();
    expect(api.last(PREVIEW)).toMatchObject({ strategy: "buy_hold", params: {} });
  });

  it("keeps what was typed when the screen turns", async () => {
    withFamily();
    await open();
    type("เส้นเร็ว (วัน)", "15");
    type(t.fields.slippage, "7");
    type(t.external.label, "2");
    resize(393);
    await settle();
    expect(field("เส้นเร็ว (วัน)").value).toBe("15");
    press(t.fields.extra);
    expect(field(t.fields.slippage).value).toBe("7");
    expect(field(t.external.label).value).toBe("2");
    resize(800);
    expect(field(t.fields.slippage).value).toBe("7");
    expect(document.querySelectorAll("#commission")).toHaveLength(1);
  });

  it("needs a rate for Thai baht, and suggests none", async () => {
    login.become("accepted");
    const mine = fake.mine!;
    mine.families = [{ ...FAMILY, expires_at: null, n_runs: 1 }];
    mine.runs = [run(1)];
    mine.runs[0]!.rf = { series: "UST13W" } as never;
    mine.preview = { rf: null, rf_source: null, trials_to_add: null, blocking: ["RF_REQUIRED"] };
    await open();
    expect(isClosed()).toBe(true);
    expect(page()).toContain(t.run.why_rf);
    expect(page()).toContain(t.facts.missing);
    press(t.run.to_field);
    expect(document.activeElement).toBe(field(t.fields.rf));
    expect(field(t.fields.rf).value).toBe("");
    expect(field(t.fields.rf).placeholder).toBe("");
    expect(page()).toContain(t.fields.rf_needed);
    mine.preview = {};
    type(t.fields.rf, "1.5");
    await settle();
    expect(mine.last(PREVIEW)).toMatchObject({ rf: { annual: 0.015 } });
    expect(isClosed()).toBe(false);
  });

  it("names the bill of the US first, and its code second", async () => {
    login.become("accepted");
    fake.mine!.families = [FAMILY];
    fake.mine!.runs = [run(1, { rf: { series: "UST13W" } } as never)];
    fake.mine!.preview = { rf: { series: "UST13W" }, rf_source: "series" } as never;
    await open();
    expect(page()).toContain("ตั๋วเงินคลังสหรัฐ 13 สัปดาห์ (UST13W)");
  });

  it("warns before it takes the latest data, and fills in both days", async () => {
    withFamily({}, run(1, { end: "2026-06-30" }));
    await open();
    press(t.fields.extra);
    press(t.latest.use);
    expect(screen.getByRole("alertdialog").textContent).toContain(t.latest.warning);
    expect(api.last("GET /instruments/#/prices")).not.toMatchObject({ from: "2021-06-27" });
    press("ใช้ข้อมูลถึง 18 ธ.ค. 2026");
    await settle();
    expect(field(t.fields.start).value).toBe("2026-10-30");
    expect(field(t.fields.end).value).toBe("2026-12-18");
    expect(screen.queryByRole("button", { name: t.latest.use })).toBeNull();
  });
});

describe("the choice of the asset", () => {
  it("is a combobox that the keys can use", async () => {
    withFamily();
    await open();
    const box = screen.getByRole("combobox", { name: t.asset.label });
    fireEvent.focus(box);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(page()).toContain(t.asset.hint);
    const before = api.count("GET /instruments/search");
    for (const text of ["D", "DM", "DM0"]) {
      fireEvent.change(box, { target: { value: text } });
      await tick(100);
    }
    expect(api.count("GET /instruments/search")).toBe(before);
    await tick(300);
    await tick(20);
    expect(api.count("GET /instruments/search")).toBe(before + 1);
    expect(screen.getAllByRole("option").filter((one) => one.closest("#asset-list"))).toHaveLength(2);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBe("asset-2");
    fireEvent.keyDown(box, { key: "Enter" });
    await settle();
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(api.last(PREVIEW)).toMatchObject({ instrument_id: 2 });
    fireEvent.change(box, { target: { value: "xyz" } });
    await tick(320);
    await tick(20);
    expect(page()).toContain("ไม่พบ “xyz”");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.getAttribute("aria-expanded")).toBe("false");
  });

  it("is a panel over the whole phone", async () => {
    width = 393;
    withFamily();
    await open();
    fireEvent.click(document.getElementById("asset")!);
    const panel = screen.getByRole("dialog");
    expect(document.activeElement).toBe(within(panel).getByRole("combobox"));
    fireEvent.change(within(panel).getByRole("combobox"), { target: { value: "dm02" } });
    await tick(320);
    await tick(20);
    fireEvent.click(within(panel).getByRole("option"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement?.id).toBe("asset");
    expect(api.last(PREVIEW)).toMatchObject({ instrument_id: 2 });
  });

  it("says when an asset cannot be tested", async () => {
    api.instead[PREVIEW] = () =>
      failure(422, "VALIDATION", { fields: [{ field: "body.instrument_id", problem: "has_no_open_price" }] });
    withFamily();
    await open();
    expect(page()).toContain(t.asset.no_open_price);
    expect(isClosed()).toBe(true);
  });
});

describe("the preview", () => {
  it("never shows an old answer over a new one", async () => {
    withFamily({ n_trials: 3 });
    await open();
    let answerOld: (answer: null) => void = () => {};
    api.instead[PREVIEW] = (body: Body) => {
      if (body.params?.fast === 25) {
        return new Promise<null>((resolve) => (answerOld = resolve));
      }
      api.preview = { trials_to_add: 0 };
      return null;
    };
    type("เส้นเร็ว (วัน)", "25");
    await settle();
    expect(isClosed()).toBe(true);
    expect(page()).toContain(t.run.why_checking);
    type("เส้นเร็ว (วัน)", "30");
    await settle();
    expect(page()).toContain(t.count.none);
    api.preview = { trials_to_add: 9 };
    answerOld(null);
    await tick(50);
    expect(page()).toContain(t.count.none);
    expect(page()).not.toContain("จะนับเพิ่ม 9");
    expect(isClosed()).toBe(false);
  });

  it("asks 400 ms after the last change", async () => {
    withFamily();
    await open();
    const before = api.count(PREVIEW);
    for (const value of ["1", "15", "16"]) {
      type("เส้นเร็ว (วัน)", value);
      await tick(200);
    }
    expect(api.count(PREVIEW)).toBe(before);
    expect(isClosed()).toBe(true);
    await settle();
    expect(api.count(PREVIEW)).toBe(before + 1);
  });

  it.each([
    [0, t.count.none, 3, 0],
    [1, "นับเป็นแบบที่ 4", 3, 1],
    [6, "จะนับเพิ่ม 6 แบบ เพราะคุณเห็นผลของแบบข้างเคียงแล้ว", 3, 6],
  ])("says what counts: %d", async (more, text, old, fresh) => {
    withFamily({ n_trials: 3 });
    api.preview = { trials_to_add: more };
    await open();
    expect(page()).toContain(text);
    const bars = document.querySelector("[data-bars]")!;
    expect(bars.querySelectorAll(".bg-random-50")).toHaveLength(old);
    expect(bars.querySelectorAll(".bg-strategy")).toHaveLength(fresh);
  });

  it("explains every warning, and goes to the field without filling it in", async () => {
    width = 393;
    withFamily();
    const days = { start: "2022-01-03", end: "2026-12-18" };
    api.warnings = [
      { code: "WINDOW_ADJUSTED", args: { ...days, asked_start: "2022-01-01", asked_end: "2026-12-20" } },
      { code: "WINDOW_MISMATCH", args: { ...days, last_start: "2021-01-04", last_end: "2025-12-18" } },
      { code: "CONFIGS_DROPPED", args: { configs: 2 } },
      { code: "TRIED_IN_OTHER_FAMILY", args: { families: 2, trials: 11, external_trials: 0 } },
      { code: "JOBS_PENDING", args: { jobs: 1 } },
      { code: "SENSITIVITY_COUNTED", args: { trials: 8 } },
      { code: "DIVIDEND_GAP", args: { ...days, symbol: "DM01", missing: 3 } },
      { code: "SOMETHING_NEW", args: {} },
    ];
    await open();
    const items = within(document.getElementById("warnings")!).getAllByRole("listitem");
    expect(items).toHaveLength(8);
    for (const item of items.slice(0, 7)) {
      expect(item.textContent).not.toMatch(/[A-Z]{3,}_|\{|runs\./);
    }
    expect(items[0]?.textContent).toContain("1 ม.ค. 2022");
    expect(items[7]?.textContent).toContain("SOMETHING_NEW");
    expect(document.getElementById("external")!.closest("[hidden]")).not.toBeNull();
    press(t.warnings.to_external);
    expect(document.activeElement?.id).toBe("external");
    expect(document.activeElement?.closest("[hidden]")).toBeNull();
    expect(field(t.external.label).value).toBe("0");
  });

  it.each([
    [1, 1, "กลุ่มทดลองอื่น 1 กลุ่ม", "1 other group has tried this strategy on this asset, with 1 config that"],
    [
      2,
      11,
      "กลุ่มทดลองอื่น 2 กลุ่ม",
      "2 other groups have tried this strategy on this asset, with 11 configs that",
    ],
  ])("calls a family a group, one or many: %d", async (families, trials, inThai, inEnglish) => {
    withFamily();
    api.warnings = [
      { code: "TRIED_IN_OTHER_FAMILY", args: { families, trials, external_trials: 0 } },
      { code: "JOBS_PENDING", args: { jobs: families } },
      { code: "CONFIGS_DROPPED", args: { configs: families } },
      { code: "SENSITIVITY_COUNTED", args: { trials: families } },
      {
        code: "DIVIDEND_GAP",
        args: { symbol: "DM01", missing: families, start: "2022-01-03", end: "2022-02-03" },
      },
    ];
    await open();
    expect(page()).toContain(inThai);
    cleanup();
    await open("en");
    expect(page()).toContain(inEnglish);
    const text = document.getElementById("warnings")!.textContent;
    expect(/ 1 (jobs|variants|neighbours|dividends|configs)|^1 (jobs|variants)/.test(text)).toBe(false);
    for (const { warnings } of [thai.runs, english.runs]) {
      expect(JSON.stringify(Object.values(warnings))).not.toMatch(/\bfamil(y|ies) /);
    }
  });

  it("waits as long as the API says, then asks again by itself", async () => {
    withFamily();
    api.instead[PREVIEW] = (_, turn) =>
      turn === 1 ? failure(429, "RATE_LIMITED", { retry_after_seconds: 20 }) : null;
    await open();
    expect(page()).toContain("รอ 20 วินาที");
    await tick(20_000);
    await tick(50);
    expect(api.count(PREVIEW)).toBe(2);
    expect(isClosed()).toBe(false);
  });

  it("gives the command when it is too much, with a button to copy it", async () => {
    withFamily();
    api.instead[PREVIEW] = () =>
      failure(422, "LIMIT_EXCEEDED", { days: 9999, command: "uv run qts made-up" });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await open();
    expect(page()).toContain("uv run qts made-up");
    press(t.run.copy);
    await tick();
    expect(writeText).toHaveBeenCalledWith("uv run qts made-up");
    expect(page()).toContain(t.run.copied);
  });
});

describe("the bar of the run", () => {
  const bar = () => document.querySelector<HTMLElement>("[data-run-bar]");
  it("holds the button, the reason and the job on a wide screen, and is the end of the settings", async () => {
    withFamily();
    await open();
    expect(bar()?.contains(runButton())).toBe(true);
    expect(bar()?.nextElementSibling).toBeNull();
    expect(bar()?.querySelector("input, select")).toBeNull();
    type("เส้นเร็ว (วัน)", "4");
    await settle();
    expect(bar()?.textContent).toContain("แก้ช่อง “เส้นเร็ว (วัน)” ก่อน");
    type("เส้นเร็ว (วัน)", "20");
    await settle();
    fireEvent.click(runButton());
    await tick(20);
    expect(bar()?.textContent).toContain(t.run.queued);
    resize(900);
    expect(bar()).toBeNull();
    expect(document.querySelectorAll("[data-job]")).toHaveLength(1);
  });

  it("does not hide the field that the keyboard reaches", async () => {
    withFamily();
    await open();
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    const place = (element: Element, top: number, bottom: number) =>
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ top, bottom } as DOMRect);
    place(bar()!, 800, 900);
    const box = field(t.external.label);
    const matches = vi.spyOn(box, "matches").mockReturnValue(true);
    place(box, 820, 864);
    fireEvent.focus(box);
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 76 });
    place(box, 700, 744);
    fireEvent.focus(box);
    matches.mockReturnValue(false); // the pointer
    place(box, 820, 864);
    fireEvent.focus(box);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });
});

describe("a run", () => {
  const done = { status: "succeeded", progress: 1, resource_id: run(9).id };
  /** The API has the run from the moment that the job is over. */
  const finishes = (metrics = {}) => {
    api.instead[JOB] = (_, turn) => {
      if (turn >= api.job.length) {
        withFamily({}, run(9, {}, metrics), ...api.runs.filter(({ id }) => id !== run(9).id));
      }
      return null;
    };
  };

  it("is sent once, is followed, and shows its row without a judgement", async () => {
    withFamily();
    api.job = [{ status: "queued" }, { status: "running", progress: 0.4 }, done];
    finishes({ sharpe: -0.07 });
    await open();
    fireEvent.click(runButton());
    fireEvent.click(runButton());
    await tick(20);
    expect(isClosed()).toBe(true);
    expect(page()).toContain(t.run.queued);
    expect(sessionStorage.getItem("backtest-job:demo")).toBe(`backtest 1 ${uuid(900)} ${FAMILY.id} - -`);
    await tick(1000);
    expect(page()).toContain("กำลังรัน 40%");
    await tick(2000);
    await settle();
    expect(api.count(START)).toBe(1);
    expect(page()).toContain("Sharpe −0.07");
    expect(page()).toContain("ยังไม่ได้ตรวจว่าเป็นโชคหรือไม่");
    expect(rows()[0]).toContain(t.table.new);
    expect(sessionStorage).toHaveLength(0);
    expect(isClosed()).toBe(false);
  });

  it("asks not more than 20 times a minute", async () => {
    withFamily();
    await open();
    fireEvent.click(runButton());
    await tick(60_000);
    expect(api.count(JOB)).toBeGreaterThan(15);
    expect(api.count(JOB)).toBeLessThanOrEqual(22);
  });

  it("goes on after the page was loaded again", async () => {
    sessionStorage.setItem("backtest-job:demo", `backtest 1 ${uuid(900)} ${FAMILY.id} - -`);
    withFamily();
    api.families.unshift({ ...FAMILY, id: uuid(8), name: "ใหม่กว่า" });
    api.job = [{ status: "running", progress: 0.5 }, done];
    await open();
    expect(field(t.family.label).value).toBe(FAMILY.id);
    expect(page()).toContain("กำลังรัน 50%");
    expect(api.count(START)).toBe(0);
    await tick(1000);
    await settle();
    expect(document.querySelector("[data-job=ended]")).not.toBeNull();
  });

  it.each([
    [{ status: "failed", error_code: "INSUFFICIENT_DATA" }, thai.errors.insufficient_data],
    [{ status: "failed", error_code: "NOBODY_KNOWS" }, thai.errors.internal],
    [{ status: "interrupted" }, t.run.interrupted],
    [{ status: "cancelled" }, t.run.cancelled],
  ])("says how it ended: %o", async (job, text) => {
    withFamily();
    api.job = [job];
    await open();
    fireEvent.click(runButton());
    await tick(50);
    await settle();
    expect(document.querySelector("[data-job]")?.textContent).toContain(text);
    expect(api.count(START)).toBe(1);
    expect(isClosed()).toBe(false);
    press(t.run.dismiss);
    expect(document.querySelector("[data-job]")).toBeNull();
  });

  it("can be cancelled", async () => {
    withFamily();
    await open();
    fireEvent.click(runButton());
    await tick(20);
    api.job = [{ status: "cancelled" }];
    press(t.run.cancel);
    await tick(3000);
    await settle();
    expect(api.count("DELETE /jobs/#")).toBe(1);
    expect(page()).toContain(t.run.cancelled);
  });

  it("keeps asking when the status is not known for a moment", async () => {
    withFamily();
    api.instead[JOB] = (_, turn) => (turn === 1 ? "lost" : null);
    api.job = [{ status: "queued" }, { status: "cancelled" }];
    await open();
    fireEvent.click(runButton());
    await tick(20);
    expect(page()).toContain(t.run.trouble);
    await tick(5000);
    await settle();
    expect(page()).toContain(t.run.cancelled);
  });

  it.each([
    ["QUEUE_FULL", 429, thai.errors.queue_full],
    ["LIMIT_EXCEEDED", 422, "uv run qts made-up"],
  ])("says why it was not taken: %s", async (code, status, text) => {
    withFamily();
    api.instead[START] = () =>
      failure(status, code, code === "LIMIT_EXCEEDED" ? { command: "uv run qts made-up" } : {});
    await open();
    fireEvent.click(runButton());
    await tick(20);
    expect(screen.getByRole("alert").textContent).toContain(text);
    await tick(30_000);
    expect(api.count(START)).toBe(1);
  });

  it("is never sent again when nobody knows whether it arrived, and waits for the job", async () => {
    withFamily();
    api.instead[START] = () => "lost";
    await open();
    api.warnings = [{ code: "JOBS_PENDING", args: { jobs: 1 } }];
    fireEvent.click(runButton());
    await tick(1050);
    expect(page()).toContain(t.run.unsure_pending);
    expect(isClosed()).toBe(true);
    await tick(20_000);
    expect(isClosed()).toBe(true);
    api.warnings = [];
    withFamily({}, run(9));
    press(t.run.check);
    await tick(50);
    await settle();
    expect(page()).toContain(t.run.arrived);
    expect(rows()[0]).toContain(t.table.new);
    expect(isClosed()).toBe(false);
    expect(api.count(START)).toBe(1);
  });

  it("opens the button again when it did not arrive, or when the wait is too long", async () => {
    withFamily();
    api.instead[START] = () => "lost";
    await open();
    fireEvent.click(runButton());
    await tick(1050);
    await settle();
    expect(page()).toContain(t.run.not_arrived);
    expect(isClosed()).toBe(false);
    api.warnings = [{ code: "JOBS_PENDING", args: { jobs: 1 } }];
    fireEvent.click(runButton());
    await tick(1050);
    expect(page()).toContain(t.run.unsure_pending);
    // It asks every 5 seconds: now 2 seconds before the end of the wait, and then 3 seconds after it.
    jump(10 * 60_000 - 8000);
    const asked = api.count(PREVIEW);
    await tick(5000);
    expect(api.count(PREVIEW)).toBeGreaterThan(asked);
    expect(page()).toContain(t.run.unsure_pending);
    expect(isClosed()).toBe(true);
    await tick(5000);
    await settle();
    expect(page()).toContain(t.run.still_pending);
    expect(isClosed()).toBe(false);
  });
});

describe("a run with its audit", () => {
  const AUDIT = "POST /backtests/#/audit";
  const both = () => button(t.run.button);
  const kept = () => sessionStorage.getItem("backtest-job:demo");
  const audited = (id = 500) => ({ ...report([], { run_id: run(9).id }), id: uuid(id) });
  const DONE = { status: "succeeded", progress: 1 };
  const waiting = (name: string) => `${name} 2 ${uuid(900)} ${FAMILY.id}`;
  /** The first job is the backtest and the second one the audit. `last` is how that one ends. */
  const goes = (last: object = { ...DONE, resource_id: uuid(500) }) => {
    withFamily();
    let isAuditing = false;
    api.instead[AUDIT] = () => {
      isAuditing = true;
      return null;
    };
    api.instead[JOB] = () => {
      const now = isAuditing ? last : { ...DONE, resource_id: run(9).id };
      if (!isAuditing) {
        withFamily({}, run(9));
      }
      return { body: { data: { progress: 0, error_code: null, resource_id: null, ...now }, meta: {} } };
    };
  };
  beforeEach(() => (went.to.length = 0));

  it("goes from one step to the next, and then to the report", async () => {
    goes();
    await open();
    const answer = api.instead[JOB]!;
    api.instead[JOB] = () => null;
    fireEvent.click(both());
    await tick(20);
    expect(page()).toContain("ขั้นที่ 1 จาก 2");
    expect(page()).toContain(t.run.stay);
    expect(kept()).toBe(`${waiting("backtest")} - -`);
    api.instead[JOB] = answer;
    await tick(1000);
    await settle();
    await tick(1000);
    expect(api.count(START)).toBe(1);
    expect(api.count(AUDIT)).toBe(1);
    expect(went.to).toEqual([`/th/lab/audit/${uuid(500)}`]);
    expect(sessionStorage).toHaveLength(0);
  });

  it("says in step two which run is audited", async () => {
    goes({ status: "running", progress: 0.3 });
    await open();
    fireEvent.click(both());
    await tick(2000);
    await settle();
    expect(page()).toContain("ขั้นที่ 2 จาก 2 · SMA 20/100 กับ DM01");
    expect(page()).toContain("กำลังตรวจ 30%");
    expect(kept()).toBe(`audit 2 ${uuid(900 + 1)} ${FAMILY.id} ${run(9).id} -`);
  });

  it("stays here with a link when something else was set in between", async () => {
    goes();
    await open();
    fireEvent.click(both());
    type("เส้นเร็ว (วัน)", "30");
    await tick(3000);
    await settle();
    expect(went.to).toEqual([]);
    expect(screen.getByRole("link", { name: t.run.see }).getAttribute("href")).toBe(
      `/th/lab/audit/${uuid(500)}`,
    );
  });

  it.each([
    [{ status: "failed", error_code: "INSUFFICIENT_DATA" }, thai.errors.insufficient_data],
    [{ status: "interrupted" }, t.run.audit_interrupted],
    [{ status: "cancelled" }, t.run.audit_cancelled],
  ])("keeps the backtest when the audit has no result, and audits it again: %o", async (last, text) => {
    goes(last);
    await open();
    fireEvent.click(both());
    await tick(2000);
    await settle();
    expect(page()).toContain(text);
    expect(page()).toContain(t.run.kept);
    press(t.run.again);
    await tick(50);
    expect(api.count(AUDIT)).toBe(2);
    expect(api.count(START)).toBe(1);
  });

  it("goes on with step two when the page was away while the backtest ended", async () => {
    goes();
    sessionStorage.setItem("backtest-job:demo", `${waiting("backtest")} - -`);
    await open();
    await tick(2000);
    expect(api.count(START)).toBe(0);
    expect(api.count(AUDIT)).toBe(1);
    expect(went.to).toHaveLength(1);
  });

  it("follows the audit after the page was loaded again, and does not send it", async () => {
    goes();
    api.job = [{ status: "running", progress: 0.5 }];
    api.instead[JOB] = () => null;
    sessionStorage.setItem("backtest-job:demo", `audit 2 ${uuid(901)} ${FAMILY.id} ${run(9).id} -`);
    withFamily({}, run(9));
    await open();
    expect(page()).toContain("กำลังตรวจ 50%");
    expect(api.count(AUDIT)).toBe(0);
  });

  it("does not audit a run that has its audit already, or that has expired", async () => {
    goes();
    api.audits = [audited(777)];
    sessionStorage.setItem("backtest-job:demo", `${waiting("backtest")} - -`);
    await open();
    await tick(1000);
    expect(went.to).toEqual([`/th/lab/audit/${uuid(777)}`]);
    cleanup();
    cache.clear();
    api.instead["GET /audits"] = () => failure(404, "NOT_FOUND");
    sessionStorage.setItem("backtest-job:demo", `${waiting("backtest")} - -`);
    await open();
    await tick(1000);
    expect(page()).toContain(t.run.run_gone);
    expect(api.count(AUDIT)).toBe(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it("does not send an audit again when nobody knows whether it arrived", async () => {
    goes();
    await open();
    api.instead[AUDIT] = () => "lost";
    fireEvent.click(both());
    await tick(300);
    expect(page()).toContain(t.run.audit_unsure);
    expect(kept()).toBe(`audit 2 - ${FAMILY.id} ${run(9).id} -`);
    // The page is loaded again before anybody knows.
    cleanup();
    cache.clear();
    api.warnings = [{ code: "JOBS_PENDING", args: { jobs: 1 } }];
    await open();
    await tick(1000);
    expect(page()).toContain(t.run.audit_unsure_pending);
    api.warnings = [];
    api.audits = [audited()];
    press(t.run.check);
    await tick(100);
    await settle();
    expect(went.to).toEqual([`/th/lab/audit/${uuid(500)}`]);
    expect(api.count(AUDIT)).toBe(1);
  });

  it("offers it again once it is clear that it did not arrive", async () => {
    withFamily({}, run(9, { latest_audit: null }));
    api.instead[AUDIT] = (_, turn) => (turn === 1 ? "lost" : null);
    await open();
    press(t.run.audit);
    await tick(1500);
    await settle();
    expect(page()).toContain(t.run.audit_not_arrived);
    expect(sessionStorage).toHaveLength(0);
    press(t.run.again);
    await tick(50);
    expect(api.count(AUDIT)).toBe(2);
  });

  it("does not audit after a cancel that came too late", async () => {
    goes();
    await open();
    const answer = api.instead[JOB]!;
    api.instead[JOB] = () => null;
    fireEvent.click(both());
    await tick(20);
    api.instead["DELETE /jobs/#"] = () => failure(409, "CONFLICT");
    press(t.run.cancel);
    api.instead[JOB] = answer;
    await tick(1500);
    await settle();
    expect(page()).toContain(t.run.stopped);
    expect(api.count(AUDIT)).toBe(0);
  });

  it("says beside the button whether these values have an audit, of the newest run", async () => {
    const latest = { id: uuid(500), verdict: "NO_EVIDENCE", created_at: "2026-12-20T03:00:00Z" } as const;
    withFamily({}, run(3), run(2, { latest_audit: latest }));
    await open();
    const line = () => document.querySelector("[data-same]")?.textContent;
    expect(line()).toContain(t.run.not_audited);
    press(t.run.audit);
    await tick(20);
    expect(api.count(AUDIT)).toBe(1);
    expect(api.count(START)).toBe(0);
    cleanup();
    sessionStorage.clear();
    cache.clear();
    withFamily({}, run(3, { latest_audit: latest }));
    await open();
    expect(line()).toBe("ตรวจแล้ว: อาจเป็นแค่โชค · ดูผลตรวจ");
    const links = document.querySelectorAll(`a[href="/th/lab/audit/${uuid(500)}"]`);
    expect(links).toHaveLength(2); // here, and in the row
    type("เส้นเร็ว (วัน)", "30");
    await settle();
    expect(line()).toBeUndefined();
  });

  it("explains the small button without a way around the count", async () => {
    withFamily();
    await open();
    expect(button(t.run.only).getAttribute("aria-describedby")).toBe("only-hint");
    expect(document.getElementById("only-hint")?.textContent).toContain("ทุกแบบยังถูกนับ");
  });
});

describe("the table", () => {
  const five = [6, 5, 4, 3, 2, 1].map((number) =>
    run(
      number,
      { params: { fast: number + 4, slow: 100 } },
      { sharpe: number === 3 ? null : number / 10 - 0.3 },
    ),
  );

  it("sorts every column, with empty values last and explained", async () => {
    withFamily({}, ...five);
    five[3]!.notes = { sharpe: { empty: "TOO_FEW_DAYS" } } as never;
    await open();
    const names = () => rows().map((text) => /SMA \d+/.exec(text)?.[0]);
    expect(names()).toEqual(["SMA 10", "SMA 9", "SMA 8", "SMA 6", "SMA 5", "SMA 7"]);
    expect(page()).toContain(t.no_values.TOO_FEW_DAYS);
    const head = (name: string) => screen.getByRole("columnheader", { name });
    expect(head(t.table.sharpe).getAttribute("aria-sort")).toBe("descending");
    fireEvent.click(within(head(t.table.sharpe)).getByRole("button"));
    expect(head(t.table.sharpe).getAttribute("aria-sort")).toBe("ascending");
    expect(names()).toEqual(["SMA 5", "SMA 6", "SMA 8", "SMA 9", "SMA 10", "SMA 7"]);
    for (const name of ["name", "cagr", "volatility", "max_drawdown", "entries", "held_share"] as const) {
      fireEvent.click(within(head(t.table[name])).getByRole("button"));
      expect(head(t.table[name]).getAttribute("aria-sort")).not.toBe("none");
      expect(head(t.table.sharpe).getAttribute("aria-sort")).toBe("none");
    }
    expect(document.querySelectorAll("[data-bar]")).toHaveLength(5);
    expect(document.querySelectorAll("[data-bar].bg-loss")).toHaveLength(2);
  });

  it("fills everything from a row, and marks the row that is the same", async () => {
    const other = run(1, {
      ...{ strategy: "donchian", params: { m: 15, n: 30 }, start: "2023-01-03" },
      ...{ costs: { commission_bps: 1, slippage_bps: 2 }, rf: { annual: 0.04 } },
    } as never);
    withFamily({}, run(2), other);
    await open();
    const row = () => screen.getByRole("button", { name: /Donchian 30\/15/ });
    expect(row().closest("tr")?.getAttribute("aria-current")).toBeNull();
    fireEvent.click(row());
    await settle();
    expect(api.last(PREVIEW)).toMatchObject({
      ...{ strategy: "donchian", params: { n: 30, m: 15 }, start: "2023-01-03", end: "2026-12-18" },
      ...{ costs: { commission_bps: 1, slippage_bps: 2 }, rf: { annual: 0.04 } },
    });
    expect(row().closest("tr")?.getAttribute("aria-current")).toBe("true");
    expect(row().textContent).toContain("3 ม.ค. 2023 ถึง 18 ธ.ค. 2026");
    expect(row().textContent).toContain("ต้นทุน 1+2 bps");
    expect(page()).not.toContain("seed 42");
  });

  it("shows the seed of random runs, and the time of the same run twice", async () => {
    const random = { strategy: "random", params: { hold: 10 } };
    withFamily({ n_trials: 2 }, run(3, { ...random, seed: 7 }), run(2, random), run(1, random));
    await open();
    expect(rows().filter((text) => text.includes("seed 42"))).toHaveLength(2);
    expect(rows().filter((text) => text.includes("รันเมื่อ"))).toHaveLength(2);
    expect(page()).toContain("รันไปแล้ว 3 ครั้งในกลุ่มนี้");
    expect(page()).toContain("นับเป็น 2 แบบ · รันแบบเดิมซ้ำไม่นับเพิ่ม");
  });

  it("starts with the newest five on a phone, and shows all when asked", async () => {
    width = 393;
    withFamily({}, ...five);
    await open();
    expect(screen.getByRole("heading", { name: t.table.title_phone })).toBeDefined();
    expect(rows()).toHaveLength(5);
    expect(rows()[0]).toContain("SMA 10/100");
    press("ดูทั้งหมด 6 แบบ");
    expect(rows()).toHaveLength(6);
    expect(rows().at(-1)).toContain("SMA 7/100");
    expect(screen.getByRole("columnheader", { name: t.table.sharpe }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    // A new run is always one of the first five.
    withFamily({}, run(7, { params: { fast: 40, slow: 100 } }), ...five);
    await act(() => cache.invalidateQueries());
    await settle();
    expect(rows()).toHaveLength(5);
    expect(rows()[0]).toContain("SMA 40/100");
  });
});

describe("the chart", () => {
  it("has the credit of the library as a text, and no logo", async () => {
    withFamily();
    await open();
    expect(drawn.options.layout?.attributionLogo).toBe(false);
    expect(drawn.line[0]?.lineWidth).toBe(2);
    expect(page()).toContain("TradingView Lightweight Charts™");
    expect(screen.getByRole("link", { name: "tradingview.com" }).getAttribute("href")).toBe(
      "https://www.tradingview.com/",
    );
    expect(page()).toContain("ล่าสุด 69.58");
    act(() => drawn.move({ time: "2026-11-02" }));
    expect(page()).toContain("2 พ.ย. 2026 · 71.50");
    act(() => drawn.move({}));
    expect(page()).toContain("ล่าสุด 69.58");
  });

  it("fits all days after the first frame and after every new size, but not once it is gone", async () => {
    withFamily();
    await open();
    expect(drawn.fitted).toBe(2); // at once, and when the width of the axis is known
    drawn.sized();
    drawn.sized();
    expect(drawn.fitted).toBe(2);
    await tick(20);
    expect(drawn.fitted).toBe(3);
    drawn.boxSized(); // all that a phone tells, because its time axis is hidden
    await tick(20);
    expect(drawn.fitted).toBe(4);
    expect(drawn.watched).toBe(1);
    drawn.sized();
    drawn.boxSized();
    press(t.chart.to_table);
    expect(drawn.removed).toBe(1);
    expect(drawn.watched).toBe(0);
    await tick(100);
    expect(drawn.fitted).toBe(4);
  });

  it("changes its colors with the theme", async () => {
    withFamily();
    document.documentElement.style.setProperty("--text", "black");
    await open();
    expect(drawn.line.at(-1)?.color).toBe("black");
    document.documentElement.style.setProperty("--text", "white");
    document.documentElement.dataset.theme = "dark";
    await tick(20);
    expect(drawn.line.at(-1)?.color).toBe("white");
  });

  it("has a table with the last close of each month", async () => {
    withFamily();
    await open();
    press(t.chart.to_table);
    const table = within(screen.getByRole("region", { name: t.chart.month })).getAllByRole("row");
    expect(table.map((row) => row.textContent)).toEqual([
      `${t.chart.month}${t.chart.price}`,
      ...["18 ธ.ค. 202669.58", "30 พ.ย. 202664.25", "30 ต.ค. 202660.00"],
    ]);
    expect(drawn.removed).toBe(1);
    expect(monthEnds([])).toEqual([]);
  });
});

describe("the demo and the owner", () => {
  it("never share a value, a run or a job", async () => {
    login.become("accepted");
    const mine = fake.mine!;
    mine.families = [{ ...FAMILY, name: "ของฉันเอง", hypothesis: "ความลับของฉัน", expires_at: null }];
    mine.runs = [run(1, { symbol: "MINE", params: { fast: 33, slow: 99 } })];
    withFamily();
    await open();
    expect(page()).toContain("ความลับของฉัน");
    expect(page()).toContain("SMA 33/99");
    fireEvent.click(runButton());
    await tick(20);
    expect(sessionStorage.getItem("backtest-job:mine")).not.toBeNull();
    expect(sessionStorage.getItem("backtest-job:demo")).toBeNull();
    act(() => choice.choose("demo"));
    for (let turn = 0; turn < 8; turn++) {
      await tick(20);
    }
    await settle();
    expect(page()).not.toContain("ความลับของฉัน");
    expect(page()).not.toContain("SMA 33/99");
    expect(document.querySelector("[data-job]")).toBeNull();
    expect(field("เส้นเร็ว (วัน)").value).toBe("20");
    act(() => choice.choose("mine"));
    for (let turn = 0; turn < 8; turn++) {
      await tick(20);
    }
    expect(document.querySelector("[data-job=watching]")).not.toBeNull();
    act(() => login.become("signed_out"));
    expect(sessionStorage.getItem("backtest-job:mine")).toBeNull();
    expect(api.asked.some(({ body }) => JSON.stringify(body).includes("33"))).toBe(false);
  });

  it("keeps no price, result or hypothesis in the browser", async () => {
    withFamily({}, run(1));
    await open();
    fireEvent.click(runButton());
    await tick(20);
    const kept = JSON.stringify([{ ...sessionStorage }, { ...localStorage }]);
    expect(kept).not.toMatch(/sharpe|ราคา|DM01|69\.58|แนวโน้ม/);
  });
});

it("is complete in English", async () => {
  withFamily({}, run(1), run(2));
  await open("en");
  press(english.backtest.fields.extra);
  expect(page().replaceAll(/แนวโน้ม|ราคาที่ขึ้นมักขึ้นต่อ/g, "")).not.toMatch(/[ก-๙]|backtest\.|\{/);
});
