// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Market } from "../components/markets/market";
import type { Language } from "../i18n/languages";
import { choice } from "../lib/api/choice";
import { cache } from "../lib/api/use-answer";
import { formatChange } from "../lib/format";
import { type Heatmap, leftOut, stepOf } from "../lib/markets/stocks";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { heatmap, large, some, stock } from "./markets-data";

type Reply = { data?: unknown; error?: unknown; response: Response };
const api = vi.hoisted(() => ({
  ask: (() => Promise.resolve()) as (period: string, signal: AbortSignal) => Promise<unknown>,
  asked: [] as string[],
  isHosted: false,
  status: "signed_out",
}));
vi.mock("../lib/api/client", async (original) => {
  const client = {
    GET: (_path: string, { params, signal }: { params: { query: { period: string } }; signal: AbortSignal }) => {
      api.asked.push(params.query.period);
      return api.ask(params.query.period, signal);
    },
  };
  return { ...(await original<object>()), api: { demo: client, mine: client } };
});
vi.mock("../lib/api/server", () => ({
  API: "http://api.example.test",
  isWaking: () => false,
  onWaking: () => () => undefined,
  isHosted: () => Promise.resolve(api.isHosted),
}));
vi.mock("../lib/login/session", () => ({
  session: { status: () => api.status, isLoginOpen: () => true, subscribe: () => () => undefined, askApi: () => Promise.resolve(null) },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/th/markets", useRouter: () => ({}) }));

const META = { sources: ["synthetic"], as_of: "2026-12-18", freshness: "simulated", is_demo: true, warnings: [] };
const good = (data: Heatmap, meta = {}): Reply => ({ data: { data, meta: { ...META, ...meta } }, response: new Response() });
const bad = (status: number, code: string): Reply => ({
  error: { error: { code, message_key: "", details: {}, request_id: "made-up-id" } },
  response: new Response(null, { status }),
});
const replies = (reply: Reply) => {
  api.ask = () => Promise.resolve(reply);
};

let isPhone = false;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  cache.clear();
  api.asked.length = 0;
  api.isHosted = false;
  api.status = "signed_out";
  isPhone = false;
  choice.choose("demo");
  window.history.replaceState(null, "", "/th/markets");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: isPhone ? /max-width|< ?\d/.test(query) : /min-width|>/.test(query),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly call: () => void) {}
      observe() {
        this.call();
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show(search = "", language: Language = "th") {
  const page = (query: string) => (
    <NextIntlClientProvider locale={language} messages={language === "th" ? thai : english} timeZone="Asia/Bangkok">
      <Market search={query} />
    </NextIntlClientProvider>
  );
  const { rerender } = render(page(search));
  return { go: (query: string) => rerender(page(query)) };
}
/** As one reads it: a space that does not break is a space. */
const plain = (node: Element | null) => (node?.textContent ?? "").replaceAll("\u00a0", " ");
const text = () => plain(document.body);
const cells = () =>
  waitFor(() => {
    const all = [...document.querySelectorAll<SVGGElement>("g[role=option]")];
    expect(all.length).toBeGreaterThan(0);
    return all;
  });
const reading = () => plain(document.querySelector("[data-reading]"));

describe("the map", () => {
  it("has a cell for each stock with a market cap, in the color of its number", async () => {
    const map = large();
    replies(good(map));
    show();
    const drawn = await cells();
    expect(drawn).toHaveLength(501);
    const bySymbol = new Map(map.items.map((one) => [one.symbol, one]));
    for (const cell of drawn) {
      const label = cell.getAttribute("aria-label")!;
      const one = bySymbol.get(label.split(/[ ,]/)[0]!)!;
      expect(cell.dataset.step).toBe(one.change === null ? "none" : stepOf(one.change, "1d"));
      expect(label).toContain(one.change === null ? "ไม่มีราคา" : formatChange(one.change));
      // A price of another day can be seen without choosing the cell.
      const isOther = leftOut(one, map.reference_day) === "other_day";
      expect(cell.querySelector("[stroke-dasharray]") !== null).toBe(isOther);
    }
    const summary = document.querySelector("[data-summary]")!.textContent!;
    expect(summary).toContain("ไม่มีผลตอบแทน 3 ตัว");
    expect(summary).toContain("ราคาคนละวัน 2 ตัว");
    expect(summary).toContain("ไม่มีมูลค่าตลาด 2 ตัว");
    const [up, rest] = summary.match(/\d+/g)!.map(Number);
    expect(up! + rest! + 3 + 2).toBe(503);
  });

  it.each(["th", "en"] as const)("names a cell by what it shows, and then by the rest, once (%s)", async (language) => {
    const map = large();
    replies(good(map));
    show("", language);
    const seen = new Set<string>();
    for (const cell of await cells()) {
      const shown = [...cell.querySelectorAll("text")].map((one) => one.textContent!);
      const label = cell.getAttribute("aria-label")!;
      const parts = label.split(", ");
      const one = map.items.find(({ instrument_id: id }) => cell.id === `stock-${id}`)!;
      // Letter by letter, also the minus sign.
      expect([shown.join(" "), label.slice(0, shown.join(" ").length)]).toEqual([shown.join(" "), shown.join(" ")]);
      expect(parts[0]).toBe(one.change === null ? one.symbol : `${one.symbol} ${formatChange(one.change)}`);
      expect(new Set(parts).size).toBe(parts.length);
      expect(label.match(/%/g)?.length ?? 0).toBe(one.change === null ? 0 : 1);
      seen.add(one.change === null ? "none" : formatChange(one.change)[0]!).add(`${shown.length} texts`);
    }
    expect([...seen].sort()).toEqual(["+", "0", "0 texts", "1 texts", "2 texts", "none", "−"].sort());
  });

  it.each([
    ["th", "th", ["ZX001 +1.25%, Made Up ZX001, พลังงาน, ราคาปิด 100.00 ดอลลาร์", "ZX002 −2.00%, ", "ZX003 0.00%, ", "ZX004 0.00%, ", "ZX005, Made Up ZX005, พลังงาน, ไม่มีราคาต้นช่วงให้เทียบ, ราคาปิด", "ZX006, Made Up ZX006, พลังงาน, ไม่มีราคา, มูลค่า", "ZX007 +1.00%, "]],
    ["en", "en", ["ZX001 +1.25%, Made Up ZX001, Energy, ", "ZX002 −2.00%, ", "ZX003 0.00%, ", "ZX004 0.00%, ", "ZX005, Made Up ZX005, Energy, ", "ZX006, Made Up ZX006, Energy, ", "ZX007 +1.00%, "]],
  ] as const)("names every kind of cell in words that one can read (%s)", async (_, language, starts) => {
    const kinds = [
      { change: 0.0125 },
      { change: -0.02 },
      { change: 0 },
      { change: -0.00001 },
      { change: null },
      { change: null, price: null, as_of: null },
      { as_of: "2026-12-17" },
    ];
    replies(good(heatmap(kinds.map((kind, at) => stock(at + 1, kind)))));
    show("", language);
    const labels = (await cells()).map((cell) => cell.getAttribute("aria-label")!.replaceAll("\u00a0", " ")).sort();
    starts.forEach((start, at) => expect(labels[at]!.startsWith(start), `${labels[at]} / ${start}`).toBe(true));
    expect(labels[6]).toMatch(/17 (ธ\.ค\.|Dec) 2026/);
  });

  it("says everything about a cell above the map, with the keyboard and with a finger", async () => {
    replies(
      good(
        heatmap([
          stock(1, { class_market_cap: 3e12, name_en: "Made Up One", price: 1234.5 }),
          stock(2, { class_market_cap: 1e12, change: -0.02, as_of: "2026-12-17", market_cap_as_of: "2026-12-16" }),
          stock(3, { class_market_cap: 1e11, change: null }),
        ]),
      ),
    );
    show();
    await cells();
    const box = screen.getByRole("listbox");
    const chosen = () => document.getElementById(box.getAttribute("aria-activedescendant") ?? "");
    fireEvent.keyDown(box, { key: "Home" });
    expect(reading()).toContain("ZX001 Made Up One พลังงาน");
    expect(reading()).toContain("+1.00%");
    expect(reading()).toContain("ราคาปิด 1,234.50 ดอลลาร์");
    expect(reading()).toContain("มูลค่าตลาด 3.00 ล้านล้านดอลลาร์");
    expect(chosen()?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "PageDown" });
    expect(reading()).toContain("ราคาของวันที่ 17 ธ.ค. 2026");
    expect(reading()).toContain("มูลค่าตลาดของวันที่ 16 ธ.ค. 2026");
    fireEvent.keyDown(box, { key: "End" });
    expect(reading()).toContain("ไม่มีราคาต้นช่วงให้เทียบ");
    expect(reading()).not.toContain("0.00%");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(reading()).toBe("");
    expect(chosen()).toBeNull();
    fireEvent.click(box, { clientX: 5, clientY: 60 });
    expect(reading()).toContain("ZX001");
    // Beside all cells it is still the nearest one.
    fireEvent.click(box, { clientX: 2000, clientY: 2000 });
    expect(reading()).not.toBe("");
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});

describe("above the map on a phone", () => {
  const idle = () => document.querySelector("[data-idle]")!;
  const rooms = () => [...document.querySelectorAll("[data-room]")];

  it("has the scale and the hint above the map only, and a chosen cell takes their place", async () => {
    isPhone = true;
    replies(good(some()));
    show();
    await cells();
    expect(document.querySelectorAll("[data-scale]")).toHaveLength(1);
    expect(plain(idle())).toContain("−3%+3%แตะช่องเพื่อดูรายละเอียด");
    expect(text().split("แตะช่องเพื่อดูรายละเอียด")).toHaveLength(2);
    // What the steps, the stripes and the dashes mean is below the map.
    const box = screen.getByRole("listbox");
    for (const words of ["เปลี่ยนสีที่", "ราคาคนละวันกับตัวอื่น"]) {
      const below = screen.getByText(new RegExp(words));
      expect(box.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    fireEvent.keyDown(box, { key: "Home" });
    expect(reading()).not.toBe("");
    // It is hidden, and still keeps its room.
    expect(idle().className).toContain("invisible");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(idle().className).not.toContain("invisible");
  });

  it("keeps room for the longest texts of the stocks that are shown", async () => {
    isPhone = true;
    const long = "Made Up Very Long International Holdings and Partners of Nowhere";
    const items = Array.from({ length: 40 }, (_, at) => stock(at + 1, at === 30 ? { name_en: long } : {}));
    replies(good(heatmap(items)));
    show();
    await cells();
    expect(rooms().length).toBeLessThan(10);
    expect(plain(rooms()[0]!)).toContain(long);
    expect(rooms().every((one) => one.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("stays as it was on a computer", async () => {
    replies(good(some()));
    show();
    await cells();
    expect(rooms()).toHaveLength(0);
    expect(document.querySelector("[data-idle]")).toBeNull();
    const scale = document.querySelector("[data-scale]")!;
    expect(screen.getByRole("listbox").compareDocumentPosition(scale) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(text()).toContain("ชี้ที่ช่องเพื่อดูรายละเอียด");
  });
});

describe("the texts", () => {
  it.each(["th", "en"] as const)("keep every date in one piece (%s)", async (language) => {
    const old = { as_of: "2026-12-17", market_cap_as_of: "2026-12-16" };
    const map = heatmap([stock(1, old), stock(2), stock(3)]);
    replies(good({ ...map, benchmark: { ...map.benchmark!, as_of: "2026-12-17" } }));
    isPhone = true;
    show("", language);
    await cells();
    for (const cell of [0, 1, 2]) {
      fireEvent.keyDown(screen.getByRole("listbox"), { key: cell === 0 ? "Home" : "PageDown" });
      const all = document.body.textContent!;
      expect(all).toMatch(/1[678]\u00a0(ธ\.ค\.|Dec)\u00a02026/);
      expect(all).not.toMatch(/\d (ธ\.ค\.|Dec)|(ธ\.ค\.|Dec) \d/);
    }
  });

  it("have no dot of their own between them, so none can be left at the end of a line", async () => {
    replies(good(some()));
    show();
    await cells();
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Home" });
    expect(text()).not.toContain("·");
  });
});

describe("the top", () => {
  it("compares with the index of the demo, and calls SPY a fund", async () => {
    replies(good(heatmap([stock(1)])));
    show();
    await cells();
    expect(text()).toContain("ดัชนีเดโม +0.47% ใน 1 วัน ข้อมูลถึง 18 ธ.ค. 2026");
    cleanup();
    cache.clear();
    const map = heatmap([stock(1)]);
    const spy = { ...map.benchmark!, symbol: "SPY", name_en: "Made Up Fund", name_th: null, asset_class: "etf" as const };
    replies(good({ ...map, benchmark: { ...spy, as_of: "2026-12-17" } }));
    show();
    await cells();
    expect(text()).toContain("กองทุน SPY +0.47% ใน 1 วัน ถึง 17 ธ.ค. 2026 ส่วนหุ้นถึง 18 ธ.ค. 2026");
    expect(text()).not.toContain("S&P");
    cleanup();
    cache.clear();
    replies(good({ ...map, benchmark: { ...spy, change: null } }));
    show("", "en");
    await cells();
    expect(text()).toContain("No value of SPY fund for this period. Data up to");
  });

  it("keeps the choices in the address", async () => {
    replies(good(heatmap([stock(1)])));
    window.history.replaceState(null, "", "/th/markets?other=1");
    show("other=1");
    await cells();
    fireEvent.click(screen.getByRole("radio", { name: "1 เดือน" }));
    expect(window.location.search).toBe("?other=1&period=1m");
    fireEvent.change(screen.getByLabelText("แสดงเป็น"), { target: { value: "table" } });
    expect(window.location.search).toBe("?other=1&view=table");
  });

  it("never shows old numbers under a new period, however fast one changes it", async () => {
    const open = new Map<string, (reply: Reply) => void>();
    api.ask = (period) => new Promise((done) => open.set(period, done));
    const answer = (period: string, change: number) =>
      act(async () => open.get(period)!(good({ ...heatmap([stock(1, { change })]), period: period as "1d" })));
    const page = show("view=table");
    await answer("1d", 0.0111);
    await screen.findByText("+1.11%", { selector: "td span" });
    page.go("period=1w&view=table");
    expect(text()).not.toContain("+1.11%");
    page.go("period=ytd&view=table");
    await waitFor(() => expect(open.has("ytd")).toBe(true));
    await answer("ytd", 0.0333);
    await screen.findByText("+3.33%", { selector: "td span" });
    await answer("1w", 0.0222);
    expect(text()).not.toContain("+2.22%");
    expect(text()).toContain("+3.33%");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "YTD" }).checked).toBe(true);
  });
});

describe("the lists", () => {
  const part = (name: string) => within(screen.getByRole("heading", { name }).parentElement!);

  it("says when nothing went up, or down", async () => {
    replies(good(heatmap([1, 2, 3].map((at) => stock(at, { change: -0.01 * at })))));
    show();
    await cells();
    expect(part("ขึ้นมากที่สุด").queryAllByRole("listitem")).toHaveLength(0);
    expect(text()).toContain("ไม่มีตัวที่ขึ้นในช่วงนี้");
    expect(part("ลงมากที่สุด").getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      ...["ZX003 พลังงาน−3.00%", "ZX002 พลังงาน−2.00%", "ZX001 พลังงาน−1.00%"],
    ]);
    cleanup();
    cache.clear();
    replies(good(heatmap([1, 2].map((at) => stock(at)))));
    show();
    await cells();
    expect(text()).toContain("2 ตัวขึ้น 0 ตัวลงหรือเท่าเดิม");
    expect(text()).toContain("ไม่มีตัวที่ลงในช่วงนี้");
  });

  it("names the groups in both languages, and leaves an unknown one as it is", async () => {
    const sectors = ["Information Technology", "Health Care", "Made-up Things", null];
    const map = heatmap(sectors.map((sector, at) => stock(at + 1, { sector, change: at === 1 ? null : 0.01 })));
    replies(good(map));
    show();
    await cells();
    const names = () => part("กลุ่ม").getAllByRole("listitem").map(plain);
    expect(names().slice(0, 3).join()).toMatch(/เทคโนโลยี/);
    expect(names().join()).toContain("Made-up Things");
    expect(names().join()).toContain("ไม่ระบุกลุ่ม");
    expect(names().at(-1)).toContain("สุขภาพใช้ 0 จาก 1 ตัว");
    expect(names().at(-1)).not.toContain("0.00%");
  });

  it("has names for every group of the demo and of the real index", () => {
    expect(Object.keys(thai.markets.sectors)).toHaveLength(14);
  });
});

describe("the table", () => {
  // By the elements: to find them by role takes seconds with so many rows.
  const rows = () => [...document.querySelectorAll("tbody th[scope=row]")].map((one) => one.textContent!);
  const heads = () => [...document.querySelectorAll<HTMLElement>("th[scope=col]")];
  const head = (name: string) => heads().find((one) => one.textContent === name)!;
  const shown = () => waitFor(() => expect(document.querySelector("table")).not.toBeNull());

  it("has all stocks, and sorts them by every column", async () => {
    replies(good(large()));
    show("view=table");
    await shown();
    expect(rows()).toHaveLength(503);
    expect(rows().slice(-2)).toEqual(["ZX023", "ZX024"]);
    fireEvent.click(head("เปลี่ยนแปลง").querySelector("button")!);
    const down = rows();
    expect(head("เปลี่ยนแปลง").getAttribute("aria-sort")).toBe("descending");
    fireEvent.click(head("เปลี่ยนแปลง").querySelector("button")!);
    expect(head("เปลี่ยนแปลง").getAttribute("aria-sort")).toBe("ascending");
    expect(rows().slice(-3)).toEqual(["ZX021", "ZX022", "ZX024"]);
    expect(down.slice(-3)).toEqual(["ZX021", "ZX022", "ZX024"]);
    expect(rows()[0]).toBe(down.at(-4));
  });

  it("has three columns on a phone, and one can choose the third", async () => {
    isPhone = true;
    replies(good(some()));
    show("view=table");
    await shown();
    expect(heads()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("ดูเพิ่ม"), { target: { value: "sector" } });
    expect(heads().map((one) => one.textContent)).toEqual(["หุ้น", "เปลี่ยนแปลง", "กลุ่ม"]);
    expect(head("กลุ่ม").getAttribute("aria-sort")).toBe("ascending");
  });

  it("shows the groups on their own on a phone only", async () => {
    replies(good(heatmap([stock(1)])));
    show("view=groups");
    await cells();
    cleanup();
    isPhone = true;
    show("view=groups");
    await screen.findByRole("heading", { name: "กลุ่ม" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("the states", () => {
  const nothing = heatmap(
    [1, 2].map((at) => stock(at, { price: null, change: null, as_of: null, class_market_cap: null, market_cap_as_of: null })),
    { reference_day: null, benchmark: null },
  );

  it("is loading without any number", () => {
    api.ask = () => new Promise(() => undefined);
    show();
    expect(screen.getByRole("status").textContent).toBe(thai.states.loading);
    expect(text()).not.toContain("%");
  });

  it("keeps stale data with a word about it", async () => {
    replies(good(heatmap([stock(1)]), { freshness: "stale" }));
    show();
    await cells();
    expect(screen.getByText(thai.states.stale.badge)).toBeDefined();
  });

  it("shows an error with its number", async () => {
    replies(bad(500, "INTERNAL"));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("made-up-id");
  });

  it("asks to sign in again", async () => {
    api.status = "expired";
    choice.choose("mine");
    replies(bad(401, "UNAUTHENTICATED"));
    show();
    await screen.findByRole("alert");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it.each([
    [true, "เว็บนี้ไม่เก็บราคาหุ้นจริง"],
    [false, "qts daily"],
  ])("says that there are no real prices (hosted: %s)", async (isHosted, words) => {
    api.isHosted = isHosted;
    api.status = "accepted";
    choice.choose("mine");
    replies(good(nothing, { as_of: null, is_demo: false, sources: [] }));
    show();
    await screen.findByText(thai.markets.no_prices.title);
    await waitFor(() => expect(text()).toContain(words));
    expect(text()).not.toContain("%");
    replies(good(heatmap([stock(1)])));
    fireEvent.click(screen.getByRole("button", { name: "ดูเดโม" }));
    await cells();
  });

  it("says so as well when the index is not there", async () => {
    api.status = "accepted";
    choice.choose("mine");
    replies(bad(404, "NOT_FOUND"));
    show();
    await screen.findByText(thai.markets.no_prices.title);
  });

  it("names the sources and the days", async () => {
    const old = [1, 2].map((at) => stock(at, { market_cap_as_of: "2026-12-17" }));
    replies(good(heatmap(old), { sources: ["alpaca", "sec_edgar", "something_new"] }));
    show();
    await cells();
    expect(text()).toContain("ใช้ราคาปิด ข้อมูลถึง 18 ธ.ค. 2026");
    expect(text()).toContain("มูลค่าตลาดเป็นของวันที่ 17 ธ.ค. 2026");
    expect(text()).toContain("แหล่งข้อมูล: Alpaca, SEC EDGAR, something_new");
  });
});
