// @vitest-environment jsdom
import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CARDS, Cards } from "../components/cards";
import { Luck } from "../components/luck";
import type { Language } from "../i18n/languages";
import { formatGain, formatMoney } from "../lib/format";
import { height, LANDING, LINES_ADDRESS, loadLines, nearest, neighbor } from "../lib/landing";
import { GROUPS, readyPages } from "../lib/navigation";
import english from "../messages/en.json";
import thai from "../messages/th.json";

const WEB = path.resolve(import.meta.dirname, "..");
const FILE = readFileSync(path.join(WEB, "public", LINES_ADDRESS), "utf8");
const COUNT_MS = 400 * (LANDING.counts.length - 1);

const media = { isWide: true, isReduced: false };
beforeEach(() => {
  Object.assign(media, { isWide: true, isReduced: false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion") ? media.isReduced : media.isWide,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(FILE)));
  HTMLCanvasElement.prototype.getContext = () => null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const page = (language: Language) => (
  <NextIntlClientProvider
    locale={language}
    messages={language === "th" ? thai : english}
    timeZone="Asia/Bangkok"
  >
    <Luck />
  </NextIntlClientProvider>
);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const slider = () => screen.getByRole("slider");
const spoken = () => slider().getAttribute("aria-valuetext") ?? "";
const statuses = () => screen.getAllByRole("status").map((one) => one.textContent);
const headers = () => screen.getAllByRole("columnheader").map((one) => one.textContent);
/** Straight to the answer. */
function reveal() {
  media.isReduced = true;
  click(/สุ่มเทียบ/);
}

describe("before the answer", () => {
  it.each(["th", "en"] as const)("nothing in the HTML says it: %s", (language) => {
    const html = renderToString(page(language));
    const { answer, reason, chart, phone } = (language === "th" ? thai : english).luck;
    const [own, winner] = [reason, phone.winner].map((text) => text.split(" {")[0] ?? "");
    for (const secret of ["Just luck", answer, own, winner, chart.median, phone.median, phone.ranges]) {
      expect(html).not.toContain(secret);
    }
    // For a phone and for a wide screen. CSS hides one of them.
    expect(html).toContain(phone.strategy);
    expect(html).toContain(phone.hint);
    expect(html).toContain((language === "th" ? thai : english).luck.question_text);
    expect(html).toContain("+265.9%");
  });

  it("has a chart and a table of the strategy only", () => {
    render(page("th"));
    expect(slider().getAttribute("aria-label")).toBe(thai.luck.chart.label);
    expect(spoken()).toBe("วันที่ 1,250 จาก 1,250, กลยุทธ์นี้ 365.9 (+265.9%)");
    click("ดูเป็นตาราง");
    expect(headers()).toEqual(["วันที่", "กลยุทธ์นี้"]);
    expect(screen.getAllByRole("row")).toHaveLength(12);
    expect(screen.getByRole("table").textContent).toContain("เริ่มจาก 100");
  });
});

describe("the count", () => {
  it("stops at every number that the data has, and says only the answer", async () => {
    const { container } = render(page("th"));
    click(/สุ่มเทียบ/);
    for (const { count } of LANDING.counts.slice(0, -1)) {
      expect(container.textContent).toContain(`เทียบแล้ว ${count.toLocaleString("en-US")} จาก 1,000 แบบ`);
      expect(statuses().join("")).toBe("");
      expect(spoken()).not.toContain("แบบสุ่ม");
      // Of the seven samples only those that are among the first so many.
      const thin = container.querySelectorAll("path[stroke-opacity]");
      expect(thin).toHaveLength(LANDING.samples.filter(({ strategy }) => strategy < count).length);
      await wait(400);
    }
    expect(statuses()[0]).toBe("Just luck.เป็นแค่โชค เส้นนี้คือแบบที่ดีที่สุดจากการสุ่ม 1,000 แบบ");
    expect(COUNT_MS).toBeLessThanOrEqual(3000);
  });

  it("goes on when something else is pressed, and ends with the page", async () => {
    const { unmount } = render(page("th"));
    click(/สุ่มเทียบ/);
    await wait(400);
    click(/สุ่มเทียบ/); // does not start again
    click("ดูเป็นตาราง");
    expect(headers()).toHaveLength(2);
    for (let left = COUNT_MS - 400; left > 0; left -= 400) {
      await wait(400);
    }
    expect(headers()).toHaveLength(6);
    click("ดูอีกครั้ง");
    expect(statuses().join("")).toBe("");
    expect(screen.getByRole("heading").textContent).toBe(thai.luck.question);
    click(/สุ่มเทียบ/);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is left out with reduced motion", () => {
    const { container } = render(page("th"));
    reveal();
    expect(statuses()[0]).toContain("Just luck.");
    expect(container.textContent).not.toContain("เทียบแล้ว");
    const link = screen.getByRole("link", { name: "ตรวจผลเทรดของคุณ" });
    expect(link.getAttribute("href")).toBe("/th/check");
  });
});

describe("all lines", () => {
  const choose = async (name: string) => {
    fireEvent.click(screen.getByRole("radio", { name }));
    await wait(0);
  };

  it("are loaded once, and only when somebody asks", async () => {
    const { container } = render(page("th"));
    reveal();
    expect(fetch).not.toHaveBeenCalled();
    await choose("ทุกเส้น");
    expect(container.querySelector("canvas")).not.toBeNull();
    await choose("แถบสี");
    expect(container.querySelector("canvas")).toBeNull();
    await choose("ทุกเส้น");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("can be chosen with the arrows, and each says its value", async () => {
    const { container } = render(page("th"));
    reveal();
    await choose("ทุกเส้น");
    fireEvent.keyDown(slider(), { key: "ArrowDown" });
    expect(spoken()).toContain("แบบสุ่มที่ 469, วันที่ 1,250 จาก 1,250 303.1 (+203.1%)");
    const thick = container.querySelector('path[stroke="var(--path-9)"]');
    expect(Number(thick?.getAttribute("stroke-width"))).toBeGreaterThan(3);
    fireEvent.keyDown(slider(), { key: "ArrowUp" });
    expect(spoken()).toContain("กลยุทธ์นี้");
  });

  it.each([
    ["missing", () => new Response("no", { status: 404 })],
    ["not complete", () => Response.json({ changes: [[1, 2]] })],
  ])("say so when the file is %s, and the bands stay", async (_, answer) => {
    vi.mocked(fetch).mockImplementationOnce(async () => answer());
    const { container } = render(page("th"));
    reveal();
    await choose("ทุกเส้น");
    expect(statuses()[1]).toContain(thai.luck.view.failed);
    expect(container.querySelector('path[fill="var(--random-90)"]')).not.toBeNull();
    click("ลองใหม่");
    await wait(0);
    expect(container.querySelector("canvas")).not.toBeNull();
  });

  it("are not drawn on a phone", async () => {
    media.isWide = false;
    const { container } = render(page("th"));
    reveal();
    await choose("ทุกเส้น");
    expect(container.querySelector("canvas")).toBeNull();
  });
});

describe("the chart", () => {
  it("moves with the keys of a slider, and Escape puts the values away", () => {
    const { container } = render(page("en"));
    fireEvent.focus(slider());
    const at = () => Number(slider().getAttribute("aria-valuenow"));
    const press = (key: string) => {
      fireEvent.keyDown(slider(), { key });
      return at();
    };
    expect([press("Home"), press("ArrowLeft"), press("ArrowRight"), press("PageUp")]).toEqual([0, 0, 10, 110]);
    expect([press("ArrowUp"), press("PageDown"), press("End")]).toEqual([120, 20, 1250]);
    expect(container.querySelector("dl")).not.toBeNull();
    press("Escape");
    expect(container.querySelector("dl")).toBeNull();
  });

  it("shows the value and the percent under the pointer", () => {
    const { container } = render(page("th"));
    reveal();
    slider().getBoundingClientRect = () => ({ left: 0, top: 0, width: 1250, height: 100 }) as DOMRect;
    fireEvent(slider(), new MouseEvent("pointermove", { bubbles: true, clientX: 500, clientY: 50 }));
    const hint = container.querySelector("dl")?.textContent ?? "";
    expect(hint).toContain("วันที่ 500 จาก 1,250");
    expect(hint).toContain("155.1 (+55.1%)");
    expect(hint).toContain("−16.3% ถึง +13.7%");
  });

  it("opens the ranges of one row of the table on a phone", () => {
    render(page("th"));
    reveal();
    click("ดูเป็นตาราง");
    click("ดูช่วงของแบบสุ่ม วันที่ 1,250");
    const ranges = within(screen.getByRole("table")).getAllByRole("definition");
    expect(ranges.map((one) => one.textContent)).toEqual([
      "−25.5% ถึง +20.9%",
      "−47.6% ถึง +73.2%",
      "−59.0% ถึง +146.2%",
    ]);
    expect(within(screen.getByRole("table")).getAllByRole("button", { expanded: true })).toHaveLength(1);
  });
});

describe("on a phone", () => {
  beforeEach(() => {
    media.isWide = false;
  });
  const point = (type: string, day: number) =>
    fireEvent(slider(), new MouseEvent(type, { bubbles: true, clientX: day, clientY: 50 }));
  function show(language: Language = "th") {
    const { container } = render(page(language));
    slider().getBoundingClientRect = () => ({ left: 0, top: 0, width: 1250, height: 100 }) as DOMRect;
    return container;
  }
  /** The two rows above the chart. After the answer the first one is hidden while a day is shown. */
  const day = (container: HTMLElement) => container.querySelector("p[aria-hidden]")?.textContent;

  it("counts on the button, which does nothing until the answer", async () => {
    const container = show();
    click(/สุ่มเทียบ/);
    for (const { count } of LANDING.counts.slice(0, -1)) {
      const main = screen.getByRole("button", { name: "สุ่มเทียบ 1,000 แบบ" });
      expect(main.textContent).toBe(`เทียบแล้ว ${count.toLocaleString("en-US")} จาก 1,000 แบบ`);
      fireEvent.click(main);
      expect(container.textContent).not.toContain("โชคดีที่สุด");
      expect(statuses().join("")).toBe("");
      await wait(400);
    }
    expect(screen.getByRole("button", { name: "ดูอีกครั้ง" })).toBeDefined();
  });

  it.each([
    ["th", "Just luck.เส้นส้มคือแบบที่โชคดีที่สุดใน 1,000 แบบ", "+265.9% ในราว 5 ปี"],
    ["en", "Just luck.The orange line is the luckiest of 1,000.", "+265.9% in about 5 years"],
  ] as const)("says the answer once: %s", (language, answer, profit) => {
    const container = show(language);
    media.isReduced = true;
    click(/1,000/);
    expect(statuses()[0]).toBe(answer);
    expect(container.textContent?.split(answer.slice(10))).toHaveLength(2);
    expect(container.textContent).not.toContain((language === "th" ? thai : english).luck.answer);
    expect(container.textContent).toContain(profit);
  });

  it("has a short title for the count in English", () => {
    show("en");
    click(/1,000/);
    expect(screen.getByRole("heading").textContent).toBe("Comparing…");
  });

  it("shows the day and the gain above the chart, and a screen reader still hears it all", () => {
    const container = show();
    reveal();
    const answer = statuses();
    point("pointerdown", 100);
    point("pointermove", 630);
    expect(day(container)).toBe("วันที่ 630 จาก 1,250");
    expect(container.textContent).toContain("+108.6% จากวันแรก");
    expect(container.textContent).not.toMatch(/208\.6|265\.9/);
    expect(container.querySelector("dl")).toBeNull();
    expect(spoken()).toContain("208.6 (+108.6%)");
    expect(spoken()).toContain("99%");
    expect(statuses()).toEqual(answer); // so it is not read out again
    fireEvent.pointerDown(document.body);
    expect(day(container)).toBeUndefined();
    expect(container.textContent).toContain("+265.9% ในราว 5 ปี");
  });

  it("does not give the answer away when somebody taps early", () => {
    const container = show();
    point("pointerdown", 630);
    expect(day(container)).toBe("วันที่ 630 จาก 1,250");
    expect(spoken()).toBe("วันที่ 630 จาก 1,250, กลยุทธ์นี้ 208.6 (+108.6%)");
    expect(container.textContent).not.toMatch(/โชคดี|Just luck|ช่วงการสุ่ม/);
  });

  it("puts the value away when the count ends, so that the answer is seen", async () => {
    const container = show();
    click(/สุ่มเทียบ/);
    for (let left = COUNT_MS; left > 400; left -= 400) {
      await wait(400);
    }
    point("pointerdown", 630);
    expect(day(container)).toBe("วันที่ 630 จาก 1,250");
    await wait(400);
    expect(statuses()[0]).toContain("โชคดีที่สุด");
    expect(day(container)).toBeUndefined();
    expect(container.querySelector(".opacity-0")).toBeNull();
  });

  it("puts the value away when the finger scrolls the page", () => {
    const container = show();
    point("pointerdown", 630);
    expect(day(container)).toBe("วันที่ 630 จาก 1,250");
    point("pointercancel", 630);
    expect(day(container)).toBeUndefined();
    expect(container.textContent).toContain("+265.9%");
  });

  it("has a short name for the table", () => {
    show();
    const button = screen.getByRole("button", { name: "ดูตาราง" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.textContent).toBe("ซ่อนตาราง");
  });
});

describe("the numbers", () => {
  it("have one digit after the point", () => {
    expect([formatGain(2.659), formatGain(-0.0428), formatGain(0)]).toEqual(["+265.9%", "−4.3%", "0.0%"]);
    expect(formatMoney(365.9)).toBe("365.9");
  });

  it("are not written in a component or a text", () => {
    const files = globSync("{app,components,messages}/**/*.{tsx,json}", { cwd: WEB });
    const written = files.filter((file) =>
      /265\.9|365\.9|1\.7668|0\.7171/.test(readFileSync(path.join(WEB, file), "utf8")),
    );
    expect(files.length).toBeGreaterThan(20);
    expect(written).toEqual([]);
    expect(JSON.stringify([thai.luck, thai.home, english.luck, english.home])).not.toMatch(/1,?000|1,?250/);
  });

  it("have a place on an axis from the bottom to the top", () => {
    expect([height(LANDING.axis.min), height(LANDING.axis.max)]).toEqual([100, 0]);
  });

  it("find lines by their height", async () => {
    const lines = await loadLines(new AbortController().signal);
    const [end, best] = [125, LANDING.best];
    expect(lines).toHaveLength(LANDING.strategies);
    expect(Array.from(lines[best] ?? [])).toEqual(LANDING.line);
    expect(nearest(lines, end, 0)).toBe(best);
    expect(neighbor(lines, end, best, true)).toBe(best);
    expect(neighbor(lines, end, neighbor(lines, end, best, false), true)).toBe(best);
  });
});

describe("the cards", () => {
  it("lead to pages that exist, in the language of the page", () => {
    render(
      <NextIntlClientProvider locale="en" messages={english} timeZone="Asia/Bangkok">
        <Cards />
      </NextIntlClientProvider>,
    );
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual(["/en/lab/backtest", "/en/check", "/en/lab/monte-carlo", "/en/markets"]);
    for (const { path: to } of CARDS) {
      expect(existsSync(path.join(WEB, "app/[locale]", to, "page.tsx")), to).toBe(true);
    }
  });

  it("do not bring a tab before its page is real", () => {
    const ready = readyPages(GROUPS.find(({ name }) => name === "lab")?.pages ?? []);
    expect(ready.map(({ name }) => name)).toEqual(["backtest", "audit", "monte_carlo"]);
  });

  it("are the only place with the colors of their pictures", () => {
    const files = globSync("{app,components,lib}/**/*.{ts,tsx}", { cwd: WEB });
    const users = files.filter((file) => readFileSync(path.join(WEB, file), "utf8").includes("--art-"));
    expect(users).toEqual([path.join("components", "pictures.tsx")]);
  });
});
