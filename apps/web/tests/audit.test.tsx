// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LatestReport } from "../components/audit/latest";
import { ReportPage } from "../components/audit/report";
import { TAB_AGAIN } from "../components/navigation";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { cache } from "../lib/api/use-answer";
import type { Report } from "../lib/audit/report";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { EQUITY, failed, old, REASONS, report } from "./audit-data";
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
  return { useRouter: () => router, usePathname: () => "/th/lab/audit" };
});

let api: FakeApi;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-20T05:00:00Z") });
  sessionStorage.clear();
  cache.clear();
  went.to.length = 0;
  Element.prototype.scrollIntoView = vi.fn();
  api = fake.demo = new FakeApi();
  fake.mine = new FakeApi(false);
  login.become("signed_out");
  choice.choose("mine");
  api.runs = [run(1)];
  api.detail = { equity: EQUITY };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const t = thai.report;
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = async () => {
  for (let turn = 0; turn < 6; turn++) {
    await tick(20);
  }
};
const inside = (content: React.ReactNode, language: Language = "th") => (
  <NextIntlClientProvider
    locale={language}
    messages={language === "th" ? thai : english}
    timeZone="Asia/Bangkok"
  >
    {content}
  </NextIntlClientProvider>
);
async function open(one: Report, { language = "th" as Language, repeats = undefined as string | undefined } = {}) {
  api.audits = [one, ...api.audits.filter(({ id }) => id !== one.id)];
  const shown = render(inside(<ReportPage id={one.id} repeats={repeats} />, language));
  await settle();
  return shown;
}
const page = () => document.body.textContent ?? "";
const press = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]!);
const verdict = () => document.querySelector("[data-verdict]")!;
const AUDIT = "POST /backtests/#/audit";
const JOB = "GET /jobs/#";

describe("the verdict", () => {
  it.each([
    ["INVALID", [failed("look_ahead.fail")], ""],
    ["INCONCLUSIVE", [failed("data.fail")], ""],
    ["NO_EVIDENCE", [failed("dsr.fail")], "highlight-luck"],
    ["FRAGILE", [failed("sensitivity.fail")], ""],
    ["EVIDENCE_FOUND", [], "highlight-real"],
  ] as const)("%s", async (name, gates, mark) => {
    await open(report([...gates]));
    const texts = thai.verdicts.audit[name];
    expect(verdict().textContent).toBe(texts.headline);
    expect(verdict().getAttribute("lang")).toBe("en");
    expect(verdict().firstElementChild?.className).toBe(mark);
    expect(page()).toContain(texts.meaning);
    const needsNote = name === "NO_EVIDENCE" || name === "INCONCLUSIVE";
    expect(page().includes(thai.verdicts.notes.no_evidence)).toBe(needsNote);
    expect(screen.getAllByRole("heading", { level: 1 }).map((one) => one.textContent)).toEqual([t.title]);
  });

  it("does not speak of chance when only the count was too much", async () => {
    await open(report([failed("dsr.fail")]));
    expect(verdict().parentElement?.textContent).toContain("นับแล้ว 24 แบบ");
    expect(verdict().parentElement?.textContent).not.toContain("สุ่ม");
    expect(page()).not.toContain("ดีที่สุดจาก");
  });

  const EVERY = Object.keys(REASONS).flatMap((key) => [["th", key] as const, ["en", key] as const]);
  it.each(EVERY)("has every reason in full: %s, %s", async (language, key) => {
    const messages = language === "th" ? thai : english;
    await open(report([failed(key)]), { language });
    fireEvent.click(screen.getByRole("button", { name: messages.report.see_method }));
    const [gate, name] = key.split(".") as ["dsr", "fail"];
    const { meaning } = messages.audit[gate][name];
    expect(document.getElementById("method")?.textContent).toContain(meaning.split(" {")[0]);
    expect(page()).not.toMatch(/[{}]|NaN|undefined|(report|audit)\.\w+\./);
  });
});

describe("the list of the gates", () => {
  it("has a word for every status, and counts only what passed", async () => {
    await open(
      report([failed("dsr.fail"), failed("walk_forward.no_folds"), failed("sensitivity.no_parameters")]),
    );
    expect(page()).toContain("ผ่าน 4 จาก 7 ด่าน");
    expect(page()).toContain("ตรวจไม่ได้ 1 · ไม่เกี่ยว 1");
    const statuses = [...document.querySelectorAll("tr[data-gate]")].map((row) => row.getAttribute("data-gate"));
    expect(statuses).toEqual(["fail", "skipped", "pass", "pass", "pass", "pass", "not_applicable"]);
    expect([...document.querySelectorAll("tr[data-gate] td:last-child")].map((cell) => cell.textContent)).toEqual([
      ...["ไม่ผ่าน", "ตรวจไม่ได้", "ผ่าน", "ผ่าน", "ผ่าน", "ผ่าน", "ไม่เกี่ยว"],
    ]);
    // A ring for what was not checked.
    const dots = [...document.querySelectorAll("tr[data-gate] th span")].map(({ className }) => className);
    expect(dots.map((one) => one.includes("border-muted"))).toEqual([
      ...[false, true, false, false, false, false, true],
    ]);
  });

  it("shows what was got and what was needed", async () => {
    await open(report());
    expect([...document.querySelectorAll("tr[data-gate]")].map((row) => row.textContent)).toEqual([
      "หักผลที่ลองหลายแบบSharpe 1.621.17 ขึ้นไปผ่าน",
      "ดีกว่าจังหวะสุ่ม0.9%ไม่เกิน 5%ผ่าน",
      "ข้อมูลพอ1,259 วัน750 วันขึ้นไปผ่าน",
      "ไม่ใช้ข้อมูลอนาคตไม่พบต้องไม่พบเลยผ่าน",
      "ใช้กับช่วงใหม่ได้61%50% ขึ้นไปผ่าน",
      "ทนต้นทุน 2 เท่า+41.3%ยังต้องกำไรผ่าน",
      "ปรับค่าแล้วยังดี78%70% ขึ้นไปผ่าน",
    ]);
  });

  it.each([
    ["data.fail", ["404 วัน", "เข้า 1 ครั้ง", "3 ครั้งขึ้นไป"]],
    ["dsr.out_of_reach", ["Sharpe 0.40", "ไม่มีค่าที่พอ"]],
    ["permutation.too_few_shifts", ["65 แบบ", "200 แบบขึ้นไป"]],
    ["walk_forward.train_not_positive", ["Sharpe −0.08", "ตอนเลือกต้องเป็นบวก"]],
    ["walk_forward.no_folds", ["405 วัน", "630 วันขึ้นไป"]],
    ["sensitivity.too_few_neighbours", ["2 แบบ", "4 แบบขึ้นไป"]],
  ])("says what is special about %s", async (key, texts) => {
    await open(report([failed(key)], key.startsWith("dsr") ? { dsr: null } : {}));
    const row = document.querySelector("tr[data-gate=fail], tr[data-gate=skipped]")!.textContent;
    texts.forEach((text) => expect(row).toContain(text));
  });

  it("never shows a share of a negative Sharpe", async () => {
    const args = { sharpe: -0.3, train_sharpe: 0.31, efficiency: -0.97 };
    await open(report([failed("walk_forward.fail", args)]));
    expect(document.querySelector("tr[data-gate=fail]")?.textContent).toContain("Sharpe −0.3050% ของ 0.31 ขึ้นไป");
    expect(page()).not.toContain("97%");
  });

  it("has rows to open on a phone, and one for all that passed", async () => {
    await open(report([failed("dsr.fail"), failed("permutation.fail")]));
    const closed = [...document.querySelectorAll("details")];
    expect(closed.map(({ open: isOpen }) => isOpen)).toEqual([false, false, false]);
    expect(closed[0]?.textContent).toContain(thai.audit.dsr.fail.meaning);
    expect(closed[2]?.querySelector("summary")?.textContent).toBe("อีก 5 ด่าน ผ่านทั้งหมด");
  });
});

describe("the charts", () => {
  it("have a table each, and one can move along the line with the keys", async () => {
    await open(report());
    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("aria-valuetext")).toBe("2 ก.พ. 2026: กลยุทธ์ +25.0% ซื้อแล้วถือ +24.0%");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.getAttribute("aria-valuetext")).toContain("1 ธ.ค. 2025: กลยุทธ์ 0.0%");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuetext")).toContain("กลยุทธ์ −5.0%");
    screen.getAllByRole("button", { name: t.equity.to_table }).forEach((one) => fireEvent.click(one));
    const tables = [...document.querySelectorAll("table")];
    const months = tables.find((one) => one.textContent?.includes("31 ธ.ค. 2025"));
    const bins = tables.find((one) => one.textContent?.includes(t.chance.from_here));
    expect(within(months!).getAllByRole("row")).toHaveLength(4); // the head, December, January, February
    expect(bins).toBeDefined();
    expect(within(bins!).getAllByRole("row")).toHaveLength(5);
  });

  it.each([
    ["th", ["ผลตอบแทน", "3 ม.ค. 2022", "ถึง 18 ธ.ค. 2026"]],
    ["en", ["returns", "from 3 Jan 2022", "to 18 Dec 2026"]],
  ] as const)("never breaks a line inside a word or a date of the title, in %s", async (language, parts) => {
    await open(report(), { language });
    const title = screen.getAllByRole("heading", { level: 2 }).find((one) => one.textContent?.includes(parts[0]));
    const whole = [...title!.querySelectorAll(".whitespace-nowrap")].map((one) => one.textContent);
    expect(whole).toEqual(parts);
    expect(title!.textContent).toContain(parts.join(" "));
  });

  it("says the real number of rounds, those without a Sharpe, and the size of the group", async () => {
    const pbo = { ...failed("dsr.fail"), id: "G4_PBO", reason_key: "audit.pbo.info", status: "info" } as const;
    await open(
      report([{ ...pbo, value: 0.2, reason_args: { configs: 12, pbo: 0.2 } }], {
        permutation: { ...report().permutation!, rounds: 1120, rounds_without_sharpe: 120 },
      }),
    );
    expect(page()).toContain("เทียบกับการสุ่มจังหวะ 1,120 แบบ");
    expect(page()).toContain("9 แบบทำได้ดีเท่านี้หรือดีกว่า");
    expect(page()).toContain("กลุ่มเปรียบเทียบมี 12 แบบ");
    expect(page()).toContain("อีก 120 รอบไม่มี Sharpe");
  });

  it("offers a new audit where the old report has no numbers for the chart", async () => {
    await open(old([failed("permutation.fail")]));
    expect(page()).toContain(t.chance.NOT_RECORDED);
    press(t.again);
    await settle();
    expect(api.count(AUDIT)).toBe(1);
  });

  it.each(["TOO_FEW_SHIFTS", "NOT_DEFINED"] as const)("says why there are none: %s", async (empty) => {
    const notes = { permutation: { empty, warnings: [] } };
    await open(report([failed("permutation.too_few_shifts")], { permutation: null, notes }));
    expect(page()).toContain(t.chance[empty]);
    expect(screen.queryByRole("button", { name: t.again })).toBeNull();
  });

  it("keeps the rest of the report when the daily returns are gone, or the run cannot be read", async () => {
    api.detail = { equity: null, purged_at: "2026-12-20T03:00:00Z" };
    const shown = await open(report());
    expect(page()).toContain(t.equity.purged);
    expect(page()).toContain("ผ่าน 7 จาก 7 ด่าน");
    shown.unmount();
    cache.clear();
    api.instead["GET /backtests/#"] = () => failure(500, "INTERNAL");
    await open(report());
    expect(screen.getByRole("alert").textContent).toContain(thai.errors.internal);
    expect(page()).toContain("ผ่าน 7 จาก 7 ด่าน");
  });
});

describe("how it is computed", () => {
  it("has all numbers, and what was only sampled or chosen here", async () => {
    const one = report([failed("dsr.fail")]);
    await open({ ...one, config: { ...one.config, g2_cuts: "sample", g2_days_checked: 200 } });
    const panel = document.getElementById("method")!;
    expect(panel.className).toContain("hidden");
    expect(panel.className).toContain("print:block");
    press(t.see_method);
    expect(panel.className).not.toMatch(/(^| )hidden/);
    for (const text of [
      "24 แบบ เป็นจำนวนที่กรอกเอง 3",
      "200 จาก 1,007 วัน",
      "ตรวจแบบสุ่ม อาจไม่พบบางกรณี",
      "0123456789ab",
      "ในตลาดสุ่มจำลอง 2,000 ชุด ด่านนี้ปล่อยผ่าน 5.1% (GBM 5.4%, regime 4.8%)",
      t.method.pbo,
      t.method.chosen,
      t.method.n_about,
    ]) {
      expect(panel.textContent).toContain(text);
    }
    press(t.hide_method);
    expect(panel.className).toMatch(/(^| )hidden/);
  });
});

describe("the warnings", () => {
  const ALL = {
    ...{ TRIED_IN_OTHER_FAMILY: { families: 1, trials: 2, external_trials: 0 } },
    ...{ TRIALS_ADDED_SINCE: { n_trials: 24, n_trials_now: 30 }, DATA_CHANGED: {}, DATA_NOT_COMPARED: {} },
    ...{ DIVIDEND_GAP: { symbol: "DM01", missing: 1, start: "2024-01-05", end: "2024-04-08" } },
  };

  it("are above the verdict, each as a sentence, and an unknown one breaks nothing", async () => {
    const own = Object.entries({
      ...{ FEW_ENTRIES: { entries: 8, entries_advised: 10 }, TRIALS_OUTSIDE_WINDOW: { trials: 3 } },
      ...{ EXTERNAL_TRIALS_WITHOUT_SHARPE: { trials: 3 }, DIVIDEND_GAP: ALL.DIVIDEND_GAP, NEW_ONE: {} },
    }).map(([code, args]) => ({ code, args }));
    const one = report([], { warnings: own as Report["warnings"] });
    api.auditWarnings[one.id] = Object.entries(ALL).map(([code, args]) => ({ code, args }));
    await open(one);
    const items = [...document.querySelectorAll("[data-warning]")];
    // The one about dividends is in both, and is said once.
    expect(items).toHaveLength(9);
    items.forEach((item) => expect(item.textContent).not.toMatch(/[{}]|family|warnings\./));
    expect(page()).toContain("ช่วง 5 ม.ค. 2024–8 เม.ย. 2024");
    expect(page()).toContain("มีคำเตือนที่หน้านี้ไม่รู้จัก: NEW_ONE");
    expect(items[0]!.compareDocumentPosition(verdict())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // With other data only the run can be made again.
    expect(screen.getByRole("button", { name: t.rerun })).toBeDefined();
    expect(screen.queryByRole("button", { name: t.again })).toBeNull();
  });

  it("audits again after more tries, and compares", async () => {
    const one = report();
    api.auditWarnings[one.id] = [{ code: "TRIALS_ADDED_SINCE", args: ALL.TRIALS_ADDED_SINCE }];
    api.job = [{ status: "succeeded", resource_id: uuid(501) }];
    await open(one);
    press(t.again);
    await settle();
    expect(went.to).toEqual([`/th/lab/audit/${uuid(501)}?repeats=${one.id}`]);
  });

  it("runs the same config with the data of today, then audits the new run", async () => {
    const one = report();
    api.auditWarnings[one.id] = [{ code: "DATA_CHANGED", args: {} }];
    api.runs.push(run(2));
    api.instead[JOB] = (_, turn) => ({
      body: {
        data: { status: "succeeded", progress: 1, error_code: null, resource_id: turn === 1 ? run(2).id : uuid(502) },
        meta: {},
      },
    });
    await open(one);
    press(t.rerun);
    await settle();
    await settle();
    const { family_id, strategy, params, start, end, costs, rf, seed, instrument_id } = run(1);
    const sent = { family_id, strategy, params, start, end, costs, rf, seed, instrument_id };
    expect(api.last("POST /backtests")).toEqual(sent);
    expect(api.count(AUDIT)).toBe(1);
    expect(went.to).toEqual([`/th/lab/audit/${uuid(502)}`]); // nothing to compare
  });
});

describe("the same seed again", () => {
  it("sends the seed and the rounds of the report once", async () => {
    api.job = [{ status: "running", progress: 0.2 }];
    await open(report([], { seed: 7 }));
    press(t.repeat);
    press(t.repeat);
    await settle();
    expect(api.count(AUDIT)).toBe(1);
    expect(api.last(AUDIT)).toEqual({ seed: 7, paths: 1000 });
    expect(page()).toContain("กำลังตรวจ 20%");
    expect(sessionStorage.getItem(`audit-job-${uuid(500)}:demo`)).toContain(uuid(901));
  });

  const first = report([failed("dsr.fail")]);
  const note = () => document.querySelector("[data-repeated]")?.textContent ?? "";
  it.each<[string, Partial<Report>, Report, string[], string[]]>([
    ["same", {}, first, [t.repeated.same], [t.repeated.unknown]],
    ["old", {}, { ...old([failed("dsr.fail")]) }, [t.repeated.same_old], []],
    [
      "n",
      { n_trials: 25, dsr: { sharpe: 1.62, sharpe_required: 1.2 } },
      first,
      ["ข้อมูลกราฟ", "จาก 24 เป็น 25"],
      [t.repeated.unknown, t.repeated.code],
    ],
    [
      "unknown",
      { dsr: { sharpe: 1.62, sharpe_required: 1.2 } },
      first,
      [t.repeated.unknown],
      [t.repeated.same],
    ],
  ])("says whether it is the same: %s", async (_, changes, before, texts, others) => {
    api.audits = [before];
    await open({ ...first, id: uuid(501), ...changes }, { repeats: before.id });
    texts.forEach((text) => expect(note()).toContain(text));
    others.forEach((text) => expect(note()).not.toContain(text));
  });

  it("knows that the data has changed, and what to say when the first one is gone", async () => {
    api.audits = [first];
    api.auditWarnings[first.id] = [{ code: "DATA_CHANGED", args: {} }];
    const shown = await open({ ...report(), id: uuid(501) }, { repeats: first.id });
    expect(note()).toContain(t.repeated.data);
    expect(note()).toContain(t.repeated.verdict);
    shown.unmount();
    cache.clear();
    api.audits = [];
    await open({ ...first, id: uuid(501) }, { repeats: first.id });
    expect(note()).toContain(thai.errors.not_found);
  });
});

describe("paper", () => {
  it("has what a reader needs, and its mark on every page", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    await open(report());
    press(t.print);
    expect(print).toHaveBeenCalledTimes(1);
    const paper = document.querySelector("[data-paper]")!;
    expect(paper.firstElementChild?.className).toContain("print:table-header-group");
    expect(paper.firstElementChild?.textContent).toBe(thai.shell.demo_strip);
    for (const text of ["DM01 SMA 20/100", "3 ม.ค. 2022 ถึง 18 ธ.ค. 2026", "slippage 5 bps", "2% ต่อปี"]) {
      expect(document.getElementById("method")?.textContent).toContain(text);
    }
  });

  it("says that the data of the owner is private", async () => {
    login.become("accepted");
    fake.mine!.audits = [report()];
    fake.mine!.runs = [run(1)];
    render(inside(<ReportPage id={uuid(500)} />));
    await settle();
    expect(document.querySelector("[data-paper]")?.firstElementChild?.textContent).toBe(thai.shell.owner_badge);
  });
});

describe("the states", () => {
  it.each([404, 422])("says that a report is not there: %i", async (status) => {
    api.instead["GET /audits/#"] = () => failure(status, status === 404 ? "NOT_FOUND" : "VALIDATION");
    await open(report());
    expect(page()).toContain(t.missing.title);
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(["/th/lab/audit", "/th/lab/backtest"]);
  });

  it("can be asked again after a problem, and hides everything when the login is over", async () => {
    api.instead["GET /audits/#"] = (_, turn) => (turn === 1 ? failure(500, "INTERNAL") : null);
    const shown = await open(report());
    press(thai.states.problem.retry);
    await settle();
    expect(verdict()).not.toBeNull();
    shown.unmount();
    login.become("accepted");
    fake.mine!.audits = [report()];
    fake.mine!.runs = [run(1)];
    render(inside(<ReportPage id={uuid(500)} />));
    await settle();
    act(() => login.become("expired"));
    expect(page()).toContain(thai.states.expired.title);
    expect(document.querySelector("[data-verdict]")).toBeNull();
  });
});

describe("the latest report", () => {
  const show = async () => {
    const shown = render(inside(<LatestReport />));
    await settle();
    return shown;
  };

  it("leads to the backtest while there is none", async () => {
    await show();
    expect(page()).toContain(t.empty.title);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/th/lab/backtest");
  });

  it("stays the same below the reader until the tab is pressed again", async () => {
    const [before, after] = [report([failed("dsr.fail")]), { ...report(), id: uuid(501) }];
    api.audits = [before];
    await show();
    expect(verdict().getAttribute("data-verdict")).toBe("NO_EVIDENCE");
    api.audits = [after, before];
    await act(() => cache.invalidateQueries());
    await settle();
    expect(verdict().getAttribute("data-verdict")).toBe("NO_EVIDENCE");
    act(() => void window.dispatchEvent(new Event(TAB_AGAIN)));
    await settle();
    expect(verdict().getAttribute("data-verdict")).toBe("EVIDENCE_FOUND");
    expect(went.to).toEqual([]); // so the way back does not come here again
  });

  it("chooses anew when it is opened again, and never keeps that of the other view", async () => {
    api.audits = [report([failed("dsr.fail")])];
    const shown = await show();
    shown.unmount();
    api.audits = [{ ...report(), id: uuid(501) }];
    await show();
    expect(verdict().getAttribute("data-verdict")).toBe("EVIDENCE_FOUND");
    fake.mine!.audits = [{ ...report([failed("data.fail")]), id: uuid(700) }];
    fake.mine!.runs = [run(1)];
    act(() => login.become("accepted"));
    expect(document.querySelector("[data-verdict]")).toBeNull();
    await settle();
    expect(verdict().getAttribute("data-verdict")).toBe("INCONCLUSIVE");
    expect(FAMILY.id).toBe(uuid(1));
  });
});
