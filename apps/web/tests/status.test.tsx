// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Status } from "../components/status/status";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { Problem } from "../lib/api/problem";
import { cache } from "../lib/api/use-answer";
import type { ShareCount } from "../lib/status/approvals";
import type { DataStatus } from "../lib/status/sources";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { failure } from "./backtest-api";
import { approved, demo, HOSTED, NEVER, NOW, share, status } from "./status-data";

vi.hoisted(() => {
  // The signal of jsdom is not the one that the Request of Node takes.
  const Plain = globalThis.Request;
  globalThis.Request = class extends Plain {
    constructor(input: RequestInfo | URL, init: RequestInit = {}) {
      super(input, { ...init, signal: null });
    }
  };
});

type Body = { symbol: string; accession: string; cover_shares: number; use_shares: number };
type Reply = { status?: number; body: unknown };
const LATEST = { blocked_by: null, retry_at: null, unused_decisions: 0, report_seconds: null, update: null };
const [LIST, APPROVE, REVOKE] = ["GET /share-approvals", "POST /share-approvals", "POST /share-approvals/revoke"];

/** It keeps the decisions, as the real one does. */
class Api {
  asked: { name: string; body: Body | null }[] = [];
  data: DataStatus = status();
  shares: ShareCount[] = [];
  /** Instead of the normal answer, one for each request. */
  next: Record<string, (() => Reply | Promise<Reply>)[]> = {};
  constructor(readonly isDemo: boolean) {}
  count = (name: string) => this.asked.filter((one) => one.name === name).length;

  decide(name: string, body: Body): Reply {
    this.shares = this.shares.map((item) =>
      item.symbol !== body.symbol ? item
      : name === APPROVE ? approved(item)
      : { ...item, status: "waiting", approval: null, can_approve: true, automatic_stopped: true },
    );
    return { body: { data: { ...body, decision: "x", decided_at: NOW.toISOString(), is_new: true }, meta: this.meta } };
  }
  get meta() {
    return { is_demo: this.isDemo, freshness: "stale", as_of: null, sources: [], warnings: [] };
  }

  reach = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const path = new URL(address, "http://api.example.test").pathname.replace("/api/v1", "");
    const name = `${init.method ?? "GET"} ${path}`;
    const body = init.body instanceof Blob && init.body.size > 0 ? (JSON.parse(await init.body.text()) as Body) : null;
    this.asked.push({ name, body });
    const own = this.next[name]?.shift();
    const answer: Reply = own
      ? await own()
      : name === "GET /status/data" ? { body: { data: this.data, meta: this.meta } }
      : name === "GET /data-updates/latest" ? { body: { data: LATEST, meta: this.meta } }
      : name === LIST ? { body: { data: { items: this.shares }, meta: this.meta } }
      : this.decide(name, body!);
    return Response.json(answer.body, { status: answer.status ?? 200 });
  };
}

const fake = vi.hoisted(() => ({ demo: null as Api | null, mine: null as Api | null }));
const login = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { status: "signed_out", checks: 0 };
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
      askApi: (path: string, init: RequestInit) => fake.mine!.reach(path, init),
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
  reach: (path: string, init: RequestInit) => fake.demo!.reach(path, init),
}));

let api: Api;
const copied: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  sessionStorage.clear();
  localStorage.clear();
  cache.clear();
  copied.length = 0;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  fake.demo = new Api(true);
  fake.demo.data = demo();
  api = fake.mine = new Api(false);
  choice.choose("mine");
  login.state.checks = 0;
  login.become("accepted");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 8; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  });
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
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
async function press(name: string | RegExp) {
  button(name).focus();
  fireEvent.click(button(name));
  await settle();
}
const spoken = () => screen.getAllByRole("status")[0]!.textContent;
const lost = () => Promise.reject(new Problem("unsure"));
const row = (name: string) => {
  const found = screen.getAllByRole("listitem").find((one) => one.querySelector("span")?.textContent?.startsWith(`${name} `));
  if (!found) {
    throw new Error(`no row for ${name}`);
  }
  return found;
};

describe("how far the data goes", () => {
  it("shows every source with its day, and the newest fetch from outside", async () => {
    await open();
    for (const [name, value] of [
      ["หุ้นและกองทุน", "30 ธ.ค. 2026"], ["บิตคอยน์", "30 ธ.ค. 2026"], ["ผลตอบแทนย้อนหลัง", "30 ธ.ค. 2026"],
      ["ค่าเงินบาท", "30 ธ.ค. 2026"], ["ค่าเงินบาทสำรอง", "26 ธ.ค. 2026"], ["อัตราปลอดความเสี่ยง", "30 ธ.ค. 2026"],
      ["P/E และอัตราส่วน", "30 ธ.ค. 2026"], ["งบการเงิน", "อ่านครบ 31 ธ.ค. 2026"],
      ["รายชื่อ S&P 500", "ตรงกัน · ตรวจ 31 ธ.ค. 2026"],
    ] as const) {
      expect(row(name).textContent).toContain(value);
    }
    expect(text()).toContain("ดึงสำเร็จล่าสุด 31 ธ.ค. 2026");
    expect(text()).toContain("07:12"); // not 07:20 of our own cleanup
    for (const part of ["ตรวจล่าสุด", "ข้อควรรู้", "ลบงานเดโม", "รออนุมัติ", "ค้าง"]) {
      expect(text()).not.toContain(part);
    }
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("marks what is late, and says what it affects", async () => {
    api.data = status({
      "fx/ecb": { is_late: true, data_through: "2026-12-24", status: "failed", error: "<b>HTTP 503</b>" },
    });
    await open();
    expect(row("ค่าเงินบาท").textContent).toContain("24 ธ.ค. 2026 ช้า 6 วัน");
    expect(row("ค่าเงินบาท").className).toContain("bg-strip");
    expect(text()).toContain(thai.status.rows.ecb.effect);
    const error = screen.getByText("<b>HTTP 503</b>"); // as text, and folded
    expect(error.closest("details")!.open).toBe(false);
    expect(document.querySelector("b")).toBeNull();
    expect(text()).not.toMatch(/ลองใหม่.*\d\d:\d\d/);
  });

  it.each([
    ["prices/alpaca", "prices"], ["btc/alpaca", "btc"], ["indicators/calculated", "indicators"],
    ["fx/ecb", "ecb"], ["fx/fed", "fed"], ["rates/us_treasury", "rates"],
    ["valuations/calculated", "valuations"], ["sec/sec_edgar", "sec"], ["index_check/wikipedia", "index_check"],
  ] as const)("says what %s affects when it is late, and when it never ran", async (id, name) => {
    api.data = status({ [id]: { is_late: true, succeeded_at: "2026-12-10T00:00:00Z" } });
    await open();
    expect(text()).toContain(thai.status.rows[name].effect);
    cleanup();
    cache.clear();
    api.data = status({ [id]: NEVER });
    await open("en");
    expect(text()).toContain(english.status.rows[name].effect);
  });

  it("does not hide a job that it does not know, and shows its name as text", async () => {
    api.data = status({ "<i>gold/mint": { is_late: true, received: 3 } });
    await open();
    expect(row("<i>gold (mint)").textContent).toContain("งานที่หน้านี้ยังไม่รู้จัก");
    expect(text()).toContain(thai.status.unknown_effect);
    expect(document.querySelector("i")).toBeNull();
  });

  it("says how many symbols differ, never as a share", async () => {
    api.data = status({ "index_check/wikipedia": { received: 501, expected: 503 } });
    await open();
    expect(row("รายชื่อ S&P 500").textContent).toContain("ต่างกัน 2 ตัว");
    await press("ดูจำนวนและเวลาที่ดึงข้อมูล");
    expect(text()).not.toContain("501 จาก 503");
  });

  it("says that the last run was partial or failed, in different words", async () => {
    api.data = status({
      "prices/alpaca": { status: "partial", received: 500, expected: 507 },
      "fx/fed": { status: "failed", received: 0 },
    });
    await open();
    expect(text()).toContain("รอบล่าสุดได้ 500 จาก 507 วันที่ที่แสดงคือรอบที่ครบล่าสุด");
    expect(text()).toContain("รอบล่าสุดของค่าเงินบาทสำรองไม่สำเร็จ");
    expect(text()).toContain("ยังไม่นับว่าช้า");
  });

  it.each([
    ["cleanup/local", "cleanup"], ["reference/wikipedia", "reference_index"],
    ["reference/manual", "reference_assets"], ["approvals/manual", "approvals"],
  ] as const)("shows our own job %s only when it has a problem", async (id, name) => {
    api.data = status({ [id]: { status: "failed", error: "made up" } });
    await open();
    expect(text()).toContain(`งานภายในไม่สำเร็จ: ${thai.status.internal[name].name}`);
    expect(text()).toContain("งานภายในมีปัญหา 1 งาน");
    cleanup();
    cache.clear();
    api.data = status({ [id]: { is_late: true } });
    await open();
    expect(text()).toContain(`งานภายในช้า: ${thai.status.internal[name].name}`);
  });

  it("says that a run is on, and that it may have been stopped", async () => {
    api.data = status({ "prices/alpaca": { status: "running" }, "cleanup/local": { status: "running" } });
    await open();
    expect(text()).toContain("กำลังดึง: หุ้นและกองทุน, ลบงานเดโมที่หมดอายุ");
    expect(text()).toContain("อาจถูกปิดกลางคัน");
  });

  it("shows three possible missing dividends, and then all", async () => {
    api.data.dividend_gaps = [1, 2, 3, 4, 5].map((id) => ({
      instrument_id: id, symbol: `MADE${id}`, start: "2026-01-02", end: "2026-04-02", missing: 1,
    }));
    await open();
    expect(text()).toContain("MADE3");
    expect(text()).not.toContain("MADE4");
    await press("ดูปันผลที่อาจขาดทั้งหมด 5 รายการ");
    expect(text()).toContain("MADE5");
  });

  it("warns about a big database", async () => {
    api.data.database_bytes = 712_000_000;
    await open();
    expect(text()).toContain("ฐานข้อมูลใหญ่เกิน 700 MB");
    expect(text()).toContain("ตอนนี้ใช้ 712 MB");
  });

  it("opens the table in its place", async () => {
    await open();
    expect(screen.queryByRole("table")).toBeNull();
    await press("ดูจำนวนและเวลาที่ดึงข้อมูล");
    const table = within(screen.getByRole("table"));
    expect(table.getAllByRole("row")).toHaveLength(10);
    for (const part of ["507 จาก 507", "251 วัน", "ตรงกัน"]) {
      expect(table.getAllByText(part).length).toBeGreaterThan(0);
    }
    expect(text()).toContain("ฐานข้อมูลใช้ 212 MB");
    await press("ซ่อนจำนวนและเวลาที่ดึงข้อมูล");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("names only the sources of the answer at the foot", async () => {
    await open();
    const links = () => within(screen.getByRole("region", { name: "ที่มาของข้อมูล" })).getAllByRole("link");
    expect(links()).toHaveLength(7); // six sources and the license of Wikipedia
    links().forEach((link) => expect(link.getAttribute("href")).toMatch(/^https:/));
    const credits = () => within(screen.getByRole("region")).getAllByRole("listitem").map((one) => one.textContent);
    expect(credits()).toEqual([
      "ราคาจาก Alpaca (เปิดแท็บใหม่) ใช้ส่วนตัวเท่านั้น",
      "ค่าเงินบาทคำนวณเองจากอัตราของ ECB (เปิดแท็บใหม่)",
      "ค่าเงินบาทสำรองจาก Fed H.10 (เปิดแท็บใหม่)",
      "อัตราปลอดความเสี่ยงจาก กระทรวงการคลังสหรัฐ (เปิดแท็บใหม่)",
      "งบการเงินจาก SEC EDGAR (เปิดแท็บใหม่)",
      "รายชื่อ S&P 500 จาก Wikipedia (เปิดแท็บใหม่) ใช้ภายใต้ CC BY-SA 4.0 (เปิดแท็บใหม่)",
    ]);
    cleanup();
    await open("en");
    expect(within(screen.getByRole("region")).getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      "Prices from Alpaca (opens a new tab), for private use only",
      "Baht rate calculated by us from rates of the ECB (opens a new tab)",
      "Backup baht rate from Fed H.10 (opens a new tab)",
      "Risk-free rate from the US Treasury (opens a new tab)",
      "Company reports from SEC EDGAR (opens a new tab)",
      "S&P 500 list from Wikipedia (opens a new tab), used under CC BY-SA 4.0 (opens a new tab)",
    ]);
    cleanup();
    cache.clear();
    api.data = status({}, { providers: HOSTED });
    await open();
    expect(links()).toHaveLength(6);
    expect(text()).not.toContain("Alpaca");
  });
});

describe("share counts that wait", () => {
  const confirm = async (symbol = "ACME") => {
    await press(`อนุมัติ ${symbol}`);
    return press(`ยืนยัน ${symbol}`);
  };
  beforeEach(() => {
    api.shares = [share("ACME")];
  });

  it("shows every digit before it approves, and sends what it showed", async () => {
    api.shares = [share("ACME", { method: "<img src=x> cover minus trust", name: "<u>ACME</u>" })];
    await open();
    expect(text()).toContain("รอคุณกด");
    await press("อนุมัติ ACME");
    for (const part of [
      ...["ใช้จำนวนหุ้นนี้กับ ACME ไหม", "1,234,567,890", "−34,567,890", "1,200,000,000"],
      ...["<img src=x> cover minus trust", "จำนวนที่ระบบใช้เทียบ", "1,200,000,001", "หลังรอบอ่านงบและคำนวณถัดไป"],
    ]) {
      expect(text()).toContain(part);
    }
    expect(document.querySelector("img, u")).toBeNull();
    expect(text()).not.toContain("หุ้นในทรัสต์");
    expect(document.activeElement?.textContent).toContain("ใช้จำนวนหุ้นนี้กับ ACME ไหม");
    await press("ยืนยัน ACME");
    expect(api.asked.find(({ name }) => name === APPROVE)!.body).toEqual({
      symbol: "ACME", accession: "0-26-ACME", cover_shares: 1_234_567_890, use_shares: 1_200_000_000,
    });
    expect(text()).toContain("อนุมัติ ACME แล้ว");
    expect(text()).toContain("จะใช้ 1,200,000,000 หุ้น");
    expect(spoken()).toContain("อนุมัติ ACME แล้ว");
    expect(document.activeElement?.textContent).toBe("อนุมัติ ACME แล้ว");
    expect(screen.getByRole("heading", { level: 2, name: "อนุมัติแล้ว" })).toBeTruthy();
  });

  it("goes back without sending anything", async () => {
    await open();
    await press("อนุมัติ ACME");
    await press("ยกเลิก ACME");
    expect(button("อนุมัติ ACME")).toBeTruthy();
    expect(api.count(APPROVE)).toBe(0);
  });

  it("takes an approval back, and says that none comes by itself", async () => {
    api.shares = [approved(share("ACME"))];
    await open();
    await press("ถอนการอนุมัติ ACME");
    expect(api.asked.find(({ name }) => name === REVOKE)!.body).toEqual({ symbol: "ACME", accession: "0-26-ACME" });
    expect(text()).toContain("จะไม่อนุมัติ ACME อัตโนมัติจนกว่าคุณจะอนุมัติเอง");
    expect(button("อนุมัติ ACME")).toBeTruthy();
  });

  it("sends one request, however often it is pressed", async () => {
    await open();
    await press("อนุมัติ ACME");
    const answer = Promise.withResolvers<Reply>();
    api.next[APPROVE] = [() => answer.promise];
    const yes = button("ยืนยัน ACME");
    for (let time = 0; time < 5; time += 1) {
      fireEvent.click(yes);
    }
    await settle();
    fireEvent.click(button(/กำลังบันทึก/));
    fireEvent.click(button("ยกเลิก ACME"));
    expect(text()).toContain("ใช้จำนวนหุ้นนี้กับ ACME ไหม");
    answer.resolve(api.decide(APPROVE, { symbol: "ACME" } as Body));
    await settle();
    expect(api.count(APPROVE)).toBe(1);
    expect(text()).toContain("อนุมัติ ACME แล้ว");
  });

  it.each(["not_waiting", "already_decided", "only_command", "report_changed"] as const)(
    "has its own words for %s, and loads the list again",
    async (reason) => {
      await open();
      api.next[APPROVE] = [() => failure(409, "CONFLICT", { reason }) as Reply];
      await confirm();
      const words = thai.status.shares.messages[reason].replaceAll("{symbol}", "ACME");
      expect(text()).toContain(words);
      expect(spoken()).toBe(words);
      expect(api.count(LIST)).toBe(2);
      noButton("ยืนยัน ACME");
    },
  );

  it("asks to wait while data is fetched, and stays where it is", async () => {
    await open();
    api.next[APPROVE] = [() => failure(409, "CONFLICT", { reason: "ingest_running" }) as Reply];
    await confirm();
    expect(text()).toContain("รอให้เสร็จแล้วกดใหม่");
    expect(api.count(LIST)).toBe(1);
    await press("ยืนยัน ACME");
    expect(text()).toContain("อนุมัติ ACME แล้ว");
  });

  it.each([
    [429, "RATE_LIMITED", { retry_after_seconds: 42 }, "รอ 42 วินาที"],
    [404, "NOT_FOUND", {}, "ไม่พบ ACME"],
    [422, "VALIDATION_ERROR", {}, "ACME: "],
  ] as const)("has a way out of %i", async (code, name, details, words) => {
    await open();
    api.next[APPROVE] = [() => failure(code, name, details) as Reply];
    await confirm();
    expect(text()).toContain(words);
  });

  it("asks about the login after a 401", async () => {
    await open();
    api.next[APPROVE] = [() => failure(401, "UNAUTHENTICATED") as Reply];
    await confirm();
    expect(login.state.checks).toBe(1);
  });

  it("does not send again when a request is lost, and looks at the list", async () => {
    await open();
    api.next[APPROVE] = [lost];
    await confirm();
    expect(api.count(APPROVE)).toBe(1);
    expect(api.count(LIST)).toBe(2);
    expect(text()).toContain("ตอนที่ตรวจยังไม่มีการอนุมัติ");
    expect(button("อนุมัติ ACME")).toBeTruthy();
  });

  it("sees in the list that a lost request had arrived", async () => {
    await open();
    api.next[APPROVE] = [
      () => {
        api.decide(APPROVE, { symbol: "ACME" } as Body);
        return lost();
      },
    ];
    await confirm();
    expect(api.count(APPROVE)).toBe(1);
    expect(text()).toContain("จะใช้ 1,200,000,000 หุ้น");
  });

  it("has only a button for the list when that is lost too", async () => {
    await open();
    api.next[APPROVE] = [lost];
    api.next[LIST] = [() => Promise.reject(new Problem("no_answer"))];
    await confirm();
    expect(text()).toContain("ไม่แน่ใจว่าคำขอของ ACME ไปถึงไหม");
    noButton("อนุมัติ ACME");
    noButton("ยืนยัน ACME");
    await press("โหลดรายการใหม่ ACME");
    expect(button("อนุมัติ ACME")).toBeTruthy();
    expect(api.count(APPROVE)).toBe(1);
  });

  it("closes the last step when the numbers change under it", async () => {
    api.shares = [share("ACME"), share("BOLT")];
    await open();
    await press("อนุมัติ ACME");
    api.shares = [share("ACME", { proposed_shares: 1_100_000_000 }), share("BOLT")];
    await confirm("BOLT"); // which loads the list
    noButton("ยืนยัน ACME");
    expect(text()).toContain("ข้อมูลของ ACME เปลี่ยนระหว่างที่เปิดอยู่");
    expect(api.asked.filter(({ name }) => name === APPROVE).map(({ body }) => body!.symbol)).toEqual(["BOLT"]);
  });

  it("keeps several companies apart and in their order", async () => {
    api.shares = [share("ACME"), share("BOLT"), share("CRUX")];
    await open();
    await press("อนุมัติ ACME");
    await press("อนุมัติ BOLT");
    api.next[APPROVE] = [() => failure(409, "CONFLICT", { reason: "ingest_running" }) as Reply];
    await press("ยืนยัน BOLT");
    await press("ยืนยัน ACME");
    expect(text()).toContain("อนุมัติ ACME แล้ว");
    expect(button("ยืนยัน BOLT")).toBeTruthy();
    expect(button("อนุมัติ CRUX")).toBeTruthy();
    const names = screen.getAllByRole("heading", { level: 3 }).map((one) => /ACME|BOLT|CRUX/.exec(one.textContent)?.[0]);
    expect(names.filter(Boolean)).toEqual(["ACME", "BOLT", "CRUX"]);
  });

  it.each(["NO_PROPOSAL", "PROPOSAL_OUT_OF_RANGE", "UNVESTED_SHARES", "OTHER_DAY", "AFTER_MERGER", "NEW_ONE"])(
    "has no button to approve with %s, but the reason and the command",
    async (code) => {
      const command = "uv run qts shares approve ACME --use N --reason TEXT";
      api.shares = [share("ACME", { can_approve: false, blocked_by: [code] as never, command })];
      await open();
      noButton("อนุมัติ ACME");
      const words = (thai.status.shares.blocked as Record<string, string>)[code] ?? "NEW_ONE";
      expect(text()).toContain(words);
      expect(text()).toContain("แทน N, TEXT");
      await press("คัดลอกคำสั่ง");
      expect(copied).toEqual([command]);
      expect(document.querySelector("pre")!.textContent).toBe(command);
      expect(text()).toContain("คัดลอกแล้ว");
    },
  );

  it("opens the report in a new tab, or says why there is no button", async () => {
    api.shares = [share("ACME"), share("BOLT", { report_url: null })];
    await open();
    const link = screen.getByRole("link", { name: "ดูงบ ของ ACME (เปิดแท็บใหม่)" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("link", { name: /ดูงบ ของ BOLT/ })).toBeNull();
    expect(text()).toContain(thai.status.shares.no_report);
  });

  it("does not take the state of the data away when the list has a problem", async () => {
    api.next[LIST] = [() => failure(500, "INTERNAL_ERROR") as Reply];
    await open();
    expect(text()).toContain("ราคาหุ้นเป็นของวันล่าสุดแล้ว");
    expect(text()).toContain("จำนวนหุ้นที่รออนุมัติ");
    fireEvent.click(screen.getByRole("button", { name: /ลอง/ }));
    await settle();
    expect(button("อนุมัติ ACME")).toBeTruthy();
  });

  it("is empty before the reports were ever read", async () => {
    api.data = status({ "sec/sec_edgar": NEVER });
    api.shares = [];
    await open();
    expect(text()).not.toContain("จำนวนหุ้นที่รออนุมัติ");
    expect(text()).not.toContain("รอคุณกด");
  });
});

describe("who looks at it", () => {
  it("shows a visitor one row, and asks for nothing of the owner", async () => {
    login.become("signed_out");
    await open();
    expect(text()).toContain("ข้อมูลเดโมพร้อมใช้ครบ");
    expect(text()).toContain("ตลาดเดโม");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(fake.demo!.asked.map(({ name }) => name)).toEqual(["GET /status/data"]);
    expect(api.asked).toEqual([]);
  });

  it("says that missing dividends of the demo are simulated", async () => {
    login.become("signed_out");
    fake.demo!.data = demo({}, {
      dividend_gaps: [{ instrument_id: 1, symbol: "DM01", start: "2026-01-02", end: "2026-04-02", missing: 1 }],
    });
    await open();
    expect(text()).toContain("DM01");
    expect(text()).toContain("ไม่ใช่หุ้นจริง");
  });

  it.each([["never", "ยังไม่ได้สร้างข้อมูลเดโม"], ["running", "กำลังสร้าง"], ["failed", "ไม่สำเร็จ"], ["partial", "ไม่สำเร็จ"]])(
    "does not call the demo ready when it is %s",
    async (state, words) => {
      login.become("signed_out");
      fake.demo!.data = demo({ status: state, succeeded_at: null, data_through: null });
      await open();
      expect(text()).toContain(words);
      expect(text()).not.toContain("พร้อมใช้ครบ");
    },
  );

  it("hides everything of the owner at once when the login ends", async () => {
    api.shares = [share("ACME")];
    await open();
    await press("อนุมัติ ACME");
    act(() => login.become("expired"));
    expect(text()).not.toMatch(/ACME|30 ธ\.ค\. 2026|Alpaca/);
    expect(text()).toContain(thai.states.expired.title);
    act(() => login.become("accepted"));
    await settle();
    noButton("ยืนยัน ACME"); // the step does not come back with the login
  });

  it("does not bring data back when an answer comes after the login ended", async () => {
    api.shares = [share("ACME")];
    await open();
    await press("อนุมัติ ACME");
    const answer = Promise.withResolvers<Reply>();
    api.next[APPROVE] = [() => answer.promise];
    await press("ยืนยัน ACME");
    act(() => login.become("expired"));
    answer.resolve(api.decide(APPROVE, { symbol: "ACME" } as Body));
    await settle();
    expect(text()).not.toContain("ACME");
    expect(cache.getQueryData(["mine", "share-approvals"])).toBeUndefined();
  });

  it("says what is wrong when the state itself cannot be loaded", async () => {
    api.next["GET /status/data"] = [() => failure(500, "INTERNAL_ERROR") as Reply];
    await open();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /ลอง/ }));
    await waitFor(() => expect(text()).toContain("ไม่มีแหล่งไหนช้า"));
  });

  it("speaks English too", async () => {
    api.shares = [share("ACME")];
    await open("en");
    await press("Approve ACME");
    expect(text()).toContain("Use this share count for ACME?");
    expect(text()).not.toMatch(/[ก-๙]/);
  });
});
