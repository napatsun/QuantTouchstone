// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Simulation } from "../components/simulation/simulation";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { cache } from "../lib/api/use-answer";
import { forgetStores, SETTLE_MS } from "../lib/simulation/store";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { failure, uuid } from "./backtest-api";
/**
 * Answers of the real API about the demo data. All rounds are in the probabilities, and of the lines
 * only some were kept here. In `long_lines` the last three touch on a day that is not drawn.
 */
import real from "./simulation-data.json";

vi.hoisted(() => {
  // The signal of jsdom is not the one that the Request of Node takes.
  const Plain = globalThis.Request;
  globalThis.Request = class extends Plain {
    constructor(input: RequestInfo | URL, init: RequestInit = {}) {
      super(input, { ...init, signal: null });
    }
  };
});

type Reply = { status?: number; body: unknown } | "lost";
type Body = { instrument_id: number; horizon_days: number; target_price?: number };
type Kind = "target" | "long" | "below" | "none" | "far" | "sure";

class Api {
  asked: { name: string; body: unknown }[] = [];
  jobs: Body[] = [];
  /** What a job says each time. The last one stays. */
  job: Record<string, unknown>[] = [{ status: "succeeded" }];
  price: { as_of: string; close: number } | null = { as_of: "2026-12-18", close: 69.58 };
  lines: unknown = real.target_lines;
  /** Changes of the real result. */
  changes: Record<string, unknown> = {};
  instead: Record<string, (body: never, turn: number) => Reply | null | Promise<Reply | null>> = {};
  constructor(readonly isDemo: boolean) {}

  count = (name: string) => this.asked.filter((one) => one.name === name).length;
  posts = () => this.count("POST /montecarlo/price");

  private result(body: Body, id: string) {
    const kind: Kind =
      body.target_price === undefined ? "none"
      : body.target_price === 80 && body.horizon_days === 126 ? "long"
      : body.target_price === 60 ? "below"
      : body.target_price === 100_000 ? "far"
      : body.target_price === 0.01 ? "sure"
      : "target";
    const found = structuredClone(real[kind]) as { data: Record<string, unknown> & { result: object } };
    Object.assign(found.data, { id, instrument_id: body.instrument_id, symbol: `DM0${body.instrument_id}` });
    // Any other target or horizon has the numbers of the nearest real one.
    Object.assign(found.data.result, {
      target_price: body.target_price ?? null,
      ...this.changes,
    });
    return found;
  }

  reach = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname, searchParams } = new URL(address, "http://api.example.test");
    const method = init.method ?? "GET";
    const name = `${method} ${pathname.replace("/api/v1", "").replace(/[0-9a-f-]{36}/, "#")}`;
    const body: unknown = init.body instanceof Blob && init.body.size > 0 ? JSON.parse(await init.body.text()) : null;
    this.asked.push({ name, body });
    const id = /[0-9a-f-]{36}/.exec(pathname)?.[0] ?? "";
    const own = await this.instead[name]?.(body as never, this.count(name));
    const answer = own ?? this.normal(name, body as Body, id, searchParams);
    if (answer === "lost") {
      const { Problem } = await import("../lib/api/problem");
      throw new Problem(method === "GET" ? "no_answer" : "unsure");
    }
    return Response.json(answer.body, { status: answer.status ?? 200 });
  };

  private normal(name: string, body: Body, id: string, query: URLSearchParams): Reply {
    const { meta } = real.instrument;
    const job = this.jobs[Number(id.slice(-3)) - 1];
    if (name === "GET /instruments/search") {
      const items = [1, 2].map((one) => ({ id: one, symbol: `DM0${one}`, name_en: `Demo ${one}`, name_th: null }));
      return { body: { data: { items: items.filter(({ symbol }) => symbol.includes(query.get("q") ?? "")) }, meta } };
    }
    if (/^GET \/instruments\/\d+$/.test(name)) {
      const number = Number(name.split("/").at(-1));
      const price = number === 2 && this.price ? { ...this.price, close: 40 } : this.price;
      return { body: { data: { ...real.instrument.data, id: number, symbol: `DM0${number}`, price }, meta } };
    }
    if (name.endsWith("/prices")) {
      return { body: real.prices };
    }
    if (name === "POST /montecarlo/price") {
      this.jobs.push(body);
      return { status: 202, body: { data: { job_id: uuid(this.jobs.length), status: "queued", estimated_seconds: 4 }, meta } };
    }
    if (name === "GET /jobs/#") {
      const at = Math.min(this.count(name), this.job.length) - 1;
      const fresh = { id, kind: "price", progress: 0, error_code: null, resource_id: id };
      return job ? { body: { data: { ...fresh, ...this.job[at] }, meta } } : failure(404, "NOT_FOUND");
    }
    if (name === "DELETE /jobs/#") {
      return { body: { data: { id, status: "cancelled" }, meta } };
    }
    if (name === "GET /montecarlo/#") {
      return job ? { body: this.result(job, id) } : failure(404, "NOT_FOUND");
    }
    if (name === "GET /montecarlo/#/paths") {
      return { body: this.lines };
    }
    throw new Error(`no answer for ${name}`);
  }
}

const fake = vi.hoisted(() => ({ demo: null as Api | null, mine: null as Api | null }));
const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { status: "signed_out" };
  return {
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

let width = 1440;
const queries = new Set<() => void>();
function resize(next: number) {
  width = next;
  act(() => queries.forEach((listener) => listener()));
}
const strokes: string[] = [];

let api: Api;
beforeEach(() => {
  vi.useFakeTimers({
    now: new Date("2026-12-20T05:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  sessionStorage.clear();
  localStorage.clear();
  cache.clear();
  forgetStores();
  strokes.length = 0;
  width = 1440;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly listener: () => void) {}
      observe(element: Element) {
        if (element.tagName === "CANVAS") {
          this.listener();
        }
      }
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return width >= Number(/\d+/.exec(query)?.[0]);
    },
    addEventListener: (_: string, listener: () => void) => queries.add(listener),
    removeEventListener: (_: string, listener: () => void) => queries.delete(listener),
  }));
  const style = globalThis.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (element: Element) =>
    element.tagName === "CANVAS" ? { getPropertyValue: (name: string) => name } : style(element),
  );
  HTMLCanvasElement.prototype.getContext = function () {
    const context = { strokeStyle: "", stroke: () => strokes.push(context.strokeStyle) };
    return Object.assign(context, { scale() {}, beginPath() {}, lineTo() {} });
  } as never;
  Element.prototype.scrollIntoView = vi.fn();
  api = fake.demo = new Api(true);
  fake.mine = new Api(false);
  choice.choose("mine");
  login.become("signed_out");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** In steps, because React draws at the end of each, and the answers need turns of the real clock. */
async function settle(ms = SETTLE_MS + 1400) {
  for (let passed = 0; passed < ms; passed += 400) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(400, ms - passed));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    });
  }
}
async function open(language: Language = "th") {
  const shown = render(
    <NextIntlClientProvider locale={language} messages={language === "th" ? thai : english} timeZone="Asia/Bangkok">
      <Simulation />
    </NextIntlClientProvider>,
  );
  await settle();
  return shown;
}
const text = () => document.body.textContent ?? "";
const press = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const target = () => screen.getByLabelText<HTMLInputElement>("ราคาเป้าหมาย");
function enter(value: string) {
  fireEvent.change(target(), { target: { value } });
  fireEvent.keyDown(target(), { key: "Enter" });
}
async function show(name: string) {
  const menu = screen.getByRole("button", { name: /แสดงเป็น/ });
  fireEvent.keyDown(menu, { key: "Enter" });
  await settle(10);
  fireEvent.click(screen.getByRole("menuitemradio", { name: new RegExp(name) }));
  await settle(1000);
}
async function choose(symbol: string) {
  const field = screen.getByRole("combobox", { name: "สินทรัพย์" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: symbol } });
  await settle(1200);
  fireEvent.click(screen.getByRole("option", { name: new RegExp(symbol) }));
}

describe("the first visit of the demo", () => {
  it("simulates an example, and shows the numbers of the API", async () => {
    await open();
    expect(api.jobs).toEqual([{ instrument_id: 1, horizon_days: 63, target_price: 80 }]);
    expect(target().value).toBe("80.00");
    for (const part of [
      ...["20.7%", "แตะ 80.00 อย่างน้อยหนึ่งวัน", "11.7%", "ปิดเหนือ 80.00 ในวันสุดท้าย", "10,000 แบบ"],
      ...["23.8% ต่อปี", "2% ต่อปี", "756 วันล่าสุด", "25 ม.ค. 2024", "69.58", "3.34", "ไม่ใช่การพยากรณ์"],
      ...["ค่าตัวอย่าง", "ต่ำไปเล็กน้อย"],
    ]) {
      expect(text()).toContain(part);
    }
    expect(document.querySelectorAll("[data-curve=sample]")).toHaveLength(7);
    expect(document.querySelectorAll("[data-curve=past]")).toHaveLength(1);
  });

  it("does not ask for a job when the method or the view changes, and for the lines only when one wants them", async () => {
    await open();
    press("สุ่มจากอดีต");
    expect(text()).toContain("19.0%");
    expect(text()).toContain("10.4%");
    expect(text()).toContain("สุ่มจากการขึ้นลงจริงในอดีต");
    await show("ตาราง");
    expect(screen.getAllByRole("row")).toHaveLength(13);
    expect(within(screen.getAllByRole("row").at(-1)!).getByRole("rowheader").textContent).toBe("วันที่ 63");
    expect(api.count("GET /montecarlo/#/paths")).toBe(0);
    await show("ทุกเส้น");
    expect(api.count("GET /montecarlo/#/paths")).toBe(1);
    await settle(5000);
    expect(api.posts()).toBe(1);
  });
});

describe("a change of the settings", () => {
  it("makes one job of several changes, and takes a known result from the memory", async () => {
    await open();
    press("21");
    press("126");
    await settle();
    expect(api.jobs.slice(1)).toEqual([{ instrument_id: 1, horizon_days: 126, target_price: 80 }]);
    press("63");
    await settle(5000);
    expect(api.posts()).toBe(2);
    expect(text()).toContain("20.7%");
    expect(sessionStorage.getItem("simulation-job:demo")).toBe(uuid(1));
  });

  it("does not take a result from the memory once there is a new day of prices", async () => {
    await open();
    press("126");
    await settle();
    api.price = { as_of: "2026-12-21", close: 69.58 };
    cache.clear();
    press("63");
    await settle();
    expect(api.posts()).toBe(3);
  });

  it("says whose numbers are in sight while it waits, and that the job is in the queue", async () => {
    await open();
    api.job = [{ status: "queued" }];
    press("21");
    expect(text()).toContain("กำลังจำลอง");
    expect(text()).toContain("ผลที่เห็นเป็นของ DM01 เป้าหมาย 80.00 63 วัน");
    await settle();
    expect(text()).toContain("รอคิวอยู่");
    api.job = [{ status: "running", progress: 0.4 }];
    await settle(4000);
    expect(text()).toContain("กำลังจำลอง 40%");
  });

  it("never shows an old answer that comes late, and cancels only its own job", async () => {
    await open();
    let release: (reply: null) => void = () => {};
    api.instead["POST /montecarlo/price"] = (_, turn) =>
      turn === 2 ? new Promise<null>((resolve) => (release = resolve)) : null;
    press("21");
    await settle();
    press("126");
    await settle();
    expect(screen.getByText("อีก 126 วัน")).toBeTruthy();
    await act(async () => release(null));
    await settle(5000);
    expect(screen.getByText("อีก 126 วัน")).toBeTruthy();
    expect(api.count("DELETE /jobs/#")).toBe(1);
  });

  it("goes on when a job cannot be cancelled", async () => {
    await open();
    api.job = [{ status: "queued" }];
    api.instead["DELETE /jobs/#"] = () => failure(409, "CONFLICT");
    press("21");
    await settle();
    api.job = [{ status: "succeeded" }];
    press("126");
    await settle(3000);
    expect(api.count("DELETE /jobs/#")).toBe(1);
    expect(screen.getByText("อีก 126 วัน")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("gives the next asset a target of its own", async () => {
    await open();
    enter("90");
    await settle();
    await choose("DM02");
    await settle();
    expect(api.jobs.at(-1)).toEqual({ instrument_id: 2, horizon_days: 63, target_price: 46 });
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toContain("DM02");
  });
});

describe("the target", () => {
  it.each([
    ["abc", "ใส่เป็นตัวเลขเท่านั้น"],
    ["0", "ต้องมากกว่า 0"],
    ["-3", "ต้องมากกว่า 0"],
    ["69.58", "เท่ากับราคาปิดล่าสุดอยู่แล้ว"],
  ])("is not sent when it is %s", async (value, why) => {
    await open();
    enter(value);
    await settle(5000);
    expect(api.posts()).toBe(1);
    expect(text()).toContain(why);
    expect(target().getAttribute("aria-invalid")).toBe("true");
    expect(text()).toContain("ผลที่เห็นเป็นของ DM01 เป้าหมาย 80.00 63 วัน");
  });

  it("says the same when only the API knows that it is the price", async () => {
    await open();
    api.instead["POST /montecarlo/price"] = () =>
      failure(422, "VALIDATION", { fields: [{ field: "body.target_price", problem: "same_as_the_price_now" }] });
    enter("70");
    await settle();
    expect(text()).toContain("เท่ากับราคาปิดล่าสุดอยู่แล้ว");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is sent when the field is left, and not while one types", async () => {
    await open();
    fireEvent.change(target(), { target: { value: "60" } });
    await settle(3000);
    expect(api.posts()).toBe(1);
    fireEvent.blur(target());
    await settle();
    expect(api.jobs.at(-1)?.target_price).toBe(60);
  });

  it("can be missing", async () => {
    await open();
    press("21");
    enter("");
    await settle();
    expect(api.jobs.at(-1)).toEqual({ instrument_id: 1, horizon_days: 21 });
    expect(text()).toContain("ใส่เป้าหมายเพื่อดูโอกาส");
    expect(document.querySelector("[data-target]")).toBeNull();
    expect(document.querySelector("[data-band='90']")).not.toBeNull();
    const { paths } = real.target_lines.data;
    api.lines = { ...real.target_lines, data: { ...real.target_lines.data, paths: { ...paths, touched: null } } };
    await show("ทุกเส้น");
    expect(new Set(strokes)).toEqual(new Set(["--untouched"]));
  });

  it("can be below the price", async () => {
    await open();
    press("21");
    enter("60");
    await settle();
    expect(text()).toContain("2.3%แตะ 60.00 อย่างน้อยหนึ่งวัน");
    expect(text()).toContain("98.4%ปิดเหนือ 60.00 ในวันสุดท้าย");
  });

  it("can be so far away that no round touches it", async () => {
    await open();
    press("21");
    enter("100000");
    await settle();
    expect(text()).toContain("น้อยกว่า 0.1%");
    expect(text()).toContain("ไม่พบเลยใน 10,000 รอบ");
    expect(text()).toContain("↑ เป้าหมาย 100,000.00 อยู่เหนือกราฟ");
    expect(document.querySelector("[data-target]")).toBeNull();
  });

  it("can be so low that every round ends above it", async () => {
    await open();
    press("21");
    enter("0.01");
    await settle();
    expect(text()).toContain("มากกว่า 99.9%");
    expect(text()).toContain("พบทุกรอบใน 10,000 รอบ");
  });
});

describe("all lines", () => {
  it("have a color only if the API says that they touch", async () => {
    await open();
    press("126");
    await settle();
    api.lines = real.long_lines;
    await show("ทุกเส้น");
    const { touched, prices } = real.long_lines.data.paths;
    const hidden = prices.filter((line, at) => touched[at] && Math.max(...line) < 80);
    expect(hidden).toHaveLength(3);
    expect(strokes.filter((color) => color.startsWith("--path-"))).toHaveLength(touched.filter(Boolean).length);
    expect(strokes.filter((color) => color === "--untouched")).toHaveLength(touched.filter((one) => !one).length);
    expect(text()).toContain("แสดง 1,000 จาก 10,000 เส้น");
    expect(text()).toContain("อาจดูเหมือนไม่แตะ");
  });

  it("can be read with the keys", async () => {
    await open();
    await show("ทุกเส้น");
    const chart = screen.getByRole("slider");
    fireEvent.focus(chart);
    const before = chart.getAttribute("aria-valuetext");
    fireEvent.keyDown(chart, { key: "ArrowDown" });
    fireEvent.keyDown(chart, { key: "ArrowUp" });
    fireEvent.keyDown(chart, { key: "ArrowUp" });
    expect(chart.getAttribute("aria-valuetext")).not.toBe(before);
    expect(chart.getAttribute("aria-valuetext")).toMatch(/^เส้นที่ \d+, วันที่ 63 [\d.]+/);
    fireEvent.keyDown(chart, { key: "Home" });
    expect(chart.getAttribute("aria-valuetext")).toContain("ราคาปิด");
  });

  it.each([
    ["NOT_KEPT", "ไม่ได้เก็บไว้แล้ว"],
    ["NOT_RECORDED", "เก่ากว่าตอนที่เริ่มเก็บเส้น"],
    ["PURGED", "ถูกลบแล้วพร้อมข้อมูลราคา"],
  ])("say why there are none: %s", async (empty, why) => {
    await open();
    api.lines = { ...real.not_kept, data: { ...real.not_kept.data, notes: { paths: { empty, warnings: [] } } } };
    await show("ทุกเส้น");
    expect(screen.getByRole("alert").textContent).toContain(why);
    expect(document.querySelector("canvas")).toBeNull();
    await settle(5000);
    expect(api.posts()).toBe(1);
    api.lines = real.target_lines;
    fireEvent.click(screen.getByRole("button", { name: "จำลองอีกครั้ง" }));
    await settle();
    expect(api.posts()).toBe(2);
    expect(document.querySelector("canvas")).not.toBeNull();
  });

  it("become bands on a phone, which does not ask for them", async () => {
    await open();
    await show("ทุกเส้น");
    resize(390);
    expect(document.querySelector("canvas")).toBeNull();
    expect(document.querySelector("[data-band='50']")).not.toBeNull();
    cleanup();
    await settle();
    cache.clear();
    await open();
    expect(api.count("GET /montecarlo/#/paths")).toBe(1);
    expect(api.posts()).toBe(1);
  });
});

describe("a problem", () => {
  it("keeps the result after a 429, counts down and sends nothing by itself", async () => {
    await open();
    api.instead["POST /montecarlo/price"] = (_, turn) =>
      turn === 2 ? failure(429, "RATE_LIMITED", { per_minute: 5, retry_after_seconds: 30 }) : null;
    press("21");
    await settle(SETTLE_MS + 10);
    expect(screen.getByRole("alert").textContent).toContain("ผลที่เห็นเป็นของ DM01 เป้าหมาย 80.00 63 วัน");
    const button = screen.getByRole("button", { name: /จำลองอีกครั้งได้ใน \d+ วินาที/ });
    fireEvent.click(button);
    press("126"); // another wish is no reason to send before the time is over
    await settle(20_000);
    expect(api.posts()).toBe(2);
    await settle(60_000);
    expect(api.posts()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "จำลองอีกครั้ง" }));
    await settle();
    expect(api.posts()).toBe(3);
    expect(screen.getByText("อีก 126 วัน")).toBeTruthy();
  });

  it("does not send a lost request again, but somebody can", async () => {
    await open();
    api.instead["POST /montecarlo/price"] = (_, turn) => (turn === 2 ? "lost" : null);
    press("21");
    await settle(20_000);
    expect(api.posts()).toBe(2);
    expect(screen.getByRole("alert").textContent).toContain("ไม่แน่ใจว่าคำขอไปถึงหรือไม่");
    fireEvent.click(screen.getByRole("button", { name: "จำลองอีกครั้ง" }));
    await settle();
    expect(api.posts()).toBe(3);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["INSUFFICIENT_DATA", { days: 100, days_required: 252 }, "มีข้อมูล 100 วัน ต้องมีอย่างน้อย 252 วัน", false],
    ["RF_REQUIRED", { currency: "THB" }, "ตั้ง RF_THB_ANNUAL", true],
    ["QUEUE_FULL", {}, "มีงานรออยู่เต็มแล้ว", true],
  ])("says what to do: %s", async (code, details, what, canAgain) => {
    api.instead["POST /montecarlo/price"] = () => failure(422, code, details);
    await open();
    expect(screen.getByRole("alert").textContent).toContain(what);
    expect(screen.queryByRole("button", { name: "จำลองอีกครั้ง" }) !== null).toBe(canAgain);
  });

  it("says that the API cannot be reached, and tries again when somebody asks", async () => {
    api.instead["GET /instruments/search"] = (_, turn) => (turn === 1 ? "lost" : null);
    await open();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "จำลองอีกครั้ง" }));
    await settle();
    expect(text()).toContain("20.7%");
  });

  it.each(["failed", "interrupted", "cancelled"])("says how a job ended: %s", async (status) => {
    api.job = [{ status, error_code: status === "failed" ? "INTERNAL" : null }];
    await open();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(sessionStorage.getItem("simulation-job:demo")).toBeNull();
  });

  it("leaves out a past that does not end at the start price", async () => {
    api.changes = { start_price: 70 };
    await open();
    expect(document.querySelector("[data-curve=past]")).toBeNull();
    expect(text()).toContain("ไม่แสดงราคาก่อนวันเริ่ม");
  });
});

it.each([
  [2.5, "แกว่งแรงจึงมีน้อยกว่า"],
  [3, "ใกล้เคียงกับ 3"],
  [3.34, "ต่ำไปเล็กน้อย"],
  [5.2, "ประเมินวันที่ร่วงแรงต่ำไป"],
  [null, "บอกไม่ได้ว่า GBM"],
])("has a sentence for a kurtosis of %s", async (kurtosis, sentence) => {
  api.changes = { kurtosis };
  await open();
  expect(text()).toContain(sentence);
  expect(text().includes("ต่ำไปเล็กน้อย")).toBe(kurtosis === 3.34);
});

describe("a page that is loaded again", () => {
  const reload = () => {
    cleanup();
    forgetStores();
    cache.clear();
  };

  it("goes back to the last result without a job, and keeps only the ID", async () => {
    await open();
    press("21");
    enter("60");
    await settle();
    const posts = api.posts();
    expect(Object.entries({ ...sessionStorage }).filter(([key]) => key.startsWith("simulation"))).toEqual([
      ["simulation-job:demo", uuid(posts)],
    ]);
    reload();
    await open();
    expect(api.posts()).toBe(posts);
    expect(target().value).toBe("60.00");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "21" }).checked).toBe(true);
    expect(text()).toContain("2.3%");
  });

  it("goes on with a job that is not finished", async () => {
    api.job = [{ status: "running", progress: 0.1 }];
    await open();
    reload();
    await open();
    expect(text()).toContain("กำลังเปิดผลล่าสุด");
    api.job = [{ status: "succeeded" }];
    await settle(4000);
    expect(text()).toContain("20.7%");
    expect(api.posts()).toBe(1);
  });

  it("does not simulate by itself when the result is gone", async () => {
    sessionStorage.setItem("simulation-job:demo", uuid(77));
    await open();
    await settle(5000);
    expect(screen.getByRole("alert").textContent).toContain("ไม่พบผลนี้แล้ว");
    expect(api.posts()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "จำลองอีกครั้ง" }));
    await settle();
    expect(text()).toContain("20.7%");
  });

  it("says so when the prices have a newer day", async () => {
    await open();
    reload();
    api.price = { as_of: "2026-12-21", close: 71 };
    await open();
    expect(text()).toContain("ผลนี้ใช้ข้อมูลถึง 18 ธ.ค. 2026 มีข้อมูลใหม่ถึง 21 ธ.ค. 2026");
    expect(text()).toContain("20.7%");
    await settle(5000);
    expect(api.posts()).toBe(1);
  });
});

it("stops asking when one leaves, and goes on when one comes back in another language", async () => {
  api.job = [{ status: "queued" }];
  await open();
  cleanup();
  await settle(100);
  const asked = api.asked.length;
  await settle(30_000);
  expect(api.asked).toHaveLength(asked);
  api.job = [{ status: "succeeded" }];
  await open("en");
  await settle(1000);
  expect(text()).toContain("20.7%");
  expect(text()).toContain("to touch 80.00 on at least one day");
  expect(api.posts()).toBe(1);
});

describe("the owner", () => {
  beforeEach(() => {
    api = fake.mine!;
    login.become("accepted");
  });

  it("starts with nothing, and is never given a target", async () => {
    await open();
    expect(text()).toContain("เลือกสินทรัพย์เพื่อเริ่มจำลอง");
    expect(target().disabled).toBe(true);
    await settle(5000);
    expect(api.posts()).toBe(0);
    await choose("DM01");
    await settle();
    expect(api.jobs).toEqual([{ instrument_id: 1, horizon_days: 63 }]);
    expect(target().value).toBe("");
    expect(text()).not.toContain("ค่าตัวอย่าง");
  });

  it("leaves nothing behind after signing out", async () => {
    await open();
    await choose("DM01");
    await settle();
    enter("80");
    await settle();
    expect(sessionStorage.getItem("simulation-job:mine")).toBe(uuid(2));
    act(() => login.become("expired"));
    expect(text()).toContain("การเข้าสู่ระบบหมดอายุ");
    expect(text()).not.toContain("20.7%");
    act(() => login.become("signed_out"));
    expect(sessionStorage.getItem("simulation-job:mine")).toBeNull();
    await settle();
    act(() => login.become("accepted"));
    await settle();
    expect(text()).toContain("เลือกสินทรัพย์เพื่อเริ่มจำลอง");
  });

  it("does not mix with the demo", async () => {
    await open();
    await choose("DM01");
    await settle();
    act(() => choice.choose("demo"));
    await settle();
    expect(fake.demo!.jobs).toHaveLength(1);
    expect(Object.keys({ ...sessionStorage }).filter((key) => key.startsWith("simulation")).sort()).toEqual([
      "simulation-job:demo",
      "simulation-job:mine",
    ]);
  });
});

it("fits the axis of a phone to what it shows, and keeps it for both methods", async () => {
  const ticks = () => [...document.querySelectorAll<HTMLElement>("[data-tick]")].map((tick) => [tick.dataset.tick, tick.style.top]);
  width = 390;
  await open();
  const places = ticks();
  expect(places.length).toBeGreaterThanOrEqual(2);
  expect(document.querySelector("[data-target]")).not.toBeNull();
  const model = screen.getByRole("combobox", { name: "วิธีจำลอง" });
  fireEvent.change(model, { target: { value: "bootstrap" } });
  expect(text()).toContain("19.0%");
  expect(ticks()).toEqual(places);
  resize(1440);
  // The wide one is as it was.
  expect(ticks()).not.toEqual(places);
});

it("has three columns in the table of a phone, and five in a wide one", async () => {
  const heads = () => screen.getAllByRole("columnheader").map((head) => head.textContent);
  await open();
  await show("ตาราง");
  expect(heads()).toEqual(["วันที่", "ขอบล่าง 90%", "ขอบล่าง 50%", "ค่ากลาง", "ขอบบน 50%", "ขอบบน 90%"]);
  resize(390);
  document.querySelectorAll("details").forEach((fold) => (fold.open = true));
  expect(heads()).toEqual(["วันที่", "ต่ำ 5%", "ค่ากลาง", "สูง 95%"]);
  const last = within(screen.getAllByRole("row").at(-1)!);
  expect(last.getByRole("rowheader").textContent).toBe("63");
  expect(last.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["57.31", "69.47", "84.52"]);
});

it("has the chance, the chart and the days first on a phone, and folds the rest", async () => {
  width = 390;
  await open();
  expect(text()).toContain("20.7% แตะ 80.00 ระหว่างทาง");
  expect(text()).toContain("ปิดเหนือ 80.00 ในวันสุดท้าย 11.7%");
  expect(text()).toContain("ไม่ใช่การพยากรณ์");
  expect(screen.queryByText("แสดงเป็น")).toBeNull();
  expect(document.querySelectorAll("[data-curve=sample]")).toHaveLength(0);
  expect([...document.querySelectorAll("details")].map(({ open }) => open)).toEqual([false, false]);
  const chart = screen.getByRole("slider");
  fireEvent.focus(chart);
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(text()).toContain("วันที่ 62 ค่ากลาง");
  fireEvent.pointerDown(document.body);
  expect(text()).toContain("20.7%");
});
