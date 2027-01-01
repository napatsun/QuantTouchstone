// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { useSentence } from "../components/status/texts";
import type { Language } from "../i18n/languages";
import {
  daysLate,
  daysSince,
  type DataStatus,
  differences,
  isTooBig,
  lackOf,
  lastFetched,
  sortSources,
  type Source,
} from "../lib/status/sources";
import { summarize } from "../lib/status/summary";
import { wordParts } from "../lib/status/words";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { HOSTED, NEVER, NOW, source, SOURCES, status } from "./status-data";

afterEach(cleanup);

function speaker(language: Language) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale={language} messages={language === "th" ? thai : english} timeZone="Asia/Bangkok">
      {children}
    </NextIntlClientProvider>
  );
  const { result } = renderHook(() => useSentence(), { wrapper });
  return (data: DataStatus) => result.current(summarize(sortSources(data.sources), NOW.getTime()));
}

const late = (through: string, changes: Partial<Source> = {}) => ({ is_late: true, data_through: through, ...changes });
const PRICES = "prices/alpaca";
const [ECB, SEC, RATES] = ["fx/ecb", "sec/sec_edgar", "rates/us_treasury"];
const failed: Partial<Source> = { status: "failed", received: 0, expected: null };
const partial: Partial<Source> = { status: "partial", received: 500, expected: 507 };
const running: Partial<Source> = { status: "running", received: null, expected: null };
const behind = { data_through: "2026-12-29" };
const all = (changes: Partial<Source>) =>
  Object.fromEntries(Object.keys(SOURCES).map((id) => [id, changes]));

const CASES: [string, DataStatus, string, string][] = [
  ["normal", status(), "ราคาหุ้นเป็นของวันล่าสุดแล้ว ไม่มีแหล่งไหนช้า", "Stock prices are up to date. Nothing is late"],
  ["nothing yet", status(all(NEVER)), "ยังไม่เคยดึงข้อมูล", "No data has been fetched yet"],
  ["one late", status({ [ECB]: late("2026-12-24") }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว มีแค่ค่าเงินบาทที่ช้า 6 วัน",
    "Stock prices are up to date. Only the baht rate is late, by 6 days"],
  ["one late without a day", status({ [SEC]: { is_late: true, succeeded_at: "2026-12-17T01:00:00Z" } }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่งบการเงินช้า ครบล่าสุด 14 วันก่อน",
    "Stock prices are up to date, but the company report data is late, last complete 14 days ago"],
  ["several late", status({ [ECB]: late("2026-12-24"), [RATES]: late("2026-12-22"), [SEC]: { is_late: true } }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่มี 3 แหล่งที่ช้า", "Stock prices are up to date, but 3 sources are late"],
  ["prices late", status({ [PRICES]: late("2026-12-24") }),
    "ราคาหุ้นช้า 6 วัน มีถึง 24 ธ.ค. 2026", "Stock prices are 6 days late. They end on 24 Dec 2026"],
  ["prices and one late", status({ [PRICES]: late("2026-12-24"), [ECB]: late("2026-12-29") }),
    "ราคาหุ้นช้า 6 วัน มีถึง 24 ธ.ค. 2026 และค่าเงินบาทช้า 1 วัน",
    "Stock prices are 6 days late. They end on 24 Dec 2026, and the baht rate is 1 day late"],
  ["prices never", status({ [PRICES]: NEVER }), "ยังไม่เคยดึงราคาหุ้น", "Stock prices have not been fetched yet"],
  ["prices never complete", status({ [PRICES]: { ...NEVER, ...failed, is_late: true } }),
    "ราคาหุ้นยังไม่เคยดึงได้ครบ", "Stock prices have never been complete"],
  ["one never", status({ [SEC]: NEVER }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่ยังไม่เคยดึงงบการเงิน",
    "Stock prices are up to date, but the company report data has not been fetched yet"],
  ["several never", status({ [SEC]: NEVER, [ECB]: { ...NEVER, ...failed, is_late: true } }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่มี 2 แหล่งที่ยังไม่เคยดึงได้ครบ",
    "Stock prices are up to date, but 2 sources have never been complete"],
  ["late and never", status({ [SEC]: NEVER, [ECB]: late("2026-12-24") }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่มี 1 แหล่งที่ช้ากับอีก 1 แหล่งที่ยังไม่เคยดึงได้ครบ",
    "Stock prices are up to date, but 1 source is late and 1 has never been complete"],
  ["failed, not late", status({ [ECB]: failed }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่รอบล่าสุดของค่าเงินบาทไม่สำเร็จ",
    "Stock prices are up to date, but the last run of the baht rate failed"],
  ["partial, not late", status({ [PRICES]: partial }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่รอบล่าสุดของราคาหุ้นได้ 500 จาก 507",
    "Stock prices are up to date, but the last run of stock prices got 500 of 507"],
  ["failed and partial", status({ [ECB]: failed, [SEC]: partial }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว แต่รอบล่าสุดไม่สำเร็จ 1 แหล่ง และได้ไม่ครบ 1 แหล่ง",
    "Stock prices are up to date, but the last run failed for 1 source and was not complete for 1"],
  ["running", status({ [PRICES]: running }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว กำลังดึงข้อมูลรอบใหม่", "Stock prices are up to date. A new run is in progress"],
  ["behind", status({ [PRICES]: behind }),
    "ราคาหุ้นมีถึง 29 ธ.ค. 2026 ของวันล่าสุดยังไม่มา",
    "Stock prices end on 29 Dec 2026. The latest day is not here yet"],
  ["behind, and one late", status({ [PRICES]: behind, [ECB]: late("2026-12-24") }),
    "ราคาหุ้นมีถึง 29 ธ.ค. 2026 ของวันล่าสุดยังไม่มา และค่าเงินบาทช้า 6 วัน",
    "Stock prices end on 29 Dec 2026. The latest day is not here yet, and the baht rate is 6 days late"],
  ["hosted", status({}, { providers: HOSTED }),
    "ไม่มีแหล่งไหนช้า ที่นี่ไม่มีราคาหุ้นจริง", "Nothing is late. Real stock prices are not kept here"],
  ["hosted, one never", status({ [SEC]: NEVER }, { providers: HOSTED }),
    "ยังไม่เคยดึงงบการเงิน", "The company report data has not been fetched yet"],
  ["hosted, nothing yet", status(all(NEVER), { providers: HOSTED }),
    "ยังไม่เคยดึงข้อมูล", "No data has been fetched yet"],
  ["a source that the page does not know", status({ "gold/mint": late("2026-12-28", { expected_through: "2026-12-30" }) }),
    "ราคาหุ้นเป็นของวันล่าสุดแล้ว มีแค่ gold (mint) ที่ช้า 2 วัน",
    "Stock prices are up to date. Only gold (mint) is late, by 2 days"],
];

describe("the sentence on top", () => {
  it.each(CASES)("%s", (_, data, th, en) => {
    expect(speaker("th")(data)).toBe(th);
    expect(speaker("en")(data)).toBe(en);
  });
});

/** Every state that the API can give a source: the last run, whether it ever was complete, late or not. */
function states(id: string): [string, Partial<Source>][] {
  const runs = { succeeded: {}, failed, partial, running } as Record<string, Partial<Source>>;
  const hasDay = SOURCES[id]!.data_through != null;
  const found: [string, Partial<Source>][] = [["never", NEVER]];
  for (const [name, run] of Object.entries(runs)) {
    found.push([`${name}, current`, run]);
    found.push([`${name}, late`, { ...run, is_late: true, ...(hasDay ? { data_through: "2026-12-22" } : { succeeded_at: "2026-12-10T00:00:00Z" }) }]);
    if (hasDay) {
      found.push([`${name}, behind`, { ...run, ...behind }]);
    }
    if (name !== "succeeded") {
      found.push([`${name}, never complete`, { ...run, succeeded_at: null, data_through: null, is_late: true }]);
    }
  }
  return found;
}

describe("every set of states", () => {
  const isFine = ({ is_late, status: last, succeeded_at: done }: Source) =>
    !is_late && last === "succeeded" && done !== null;
  const check = (say: (data: DataStatus) => string, data: DataStatus, name: string) => {
    const text = say(data);
    const { rows } = sortSources(data.sources);
    const sources = rows.map((row) => row.source);
    const prices = sources.find(({ job }) => job === "prices");
    const others = sources.filter((one) => one !== prices);
    const lateOnes = others.filter((one) => one.is_late && lackOf(one) === null);
    const isBehind = prices?.data_through != null && prices.data_through < prices.expected_through!;
    const fail = `${name}: ${text}`;
    expect(text.trim(), fail).not.toBe("");
    expect(text, fail).not.toMatch(/undefined|null|NaN|status\./);
    // "Nothing is late" and "up to date" only when the list of days on the same page says so too.
    expect(text.includes("ไม่มีแหล่งไหนช้า"), fail).toBe(sources.every(isFine) && !isBehind);
    expect(text.includes("เป็นของวันล่าสุดแล้ว"), fail).toBe(
      prices !== undefined && prices.succeeded_at !== null && !prices.is_late && !isBehind,
    );
    const saysLate = text.replace("ไม่มีแหล่งไหนช้า", "").includes("ช้า");
    const pricesAreLate = prices !== undefined && prices.is_late && lackOf(prices) === null;
    expect(saysLate, fail).toBe(pricesAreLate || lateOnes.length > 0);
    expect(text.includes("ราคาหุ้นช้า"), fail).toBe(pricesAreLate);
    if (others.some((one) => lackOf(one) !== null)) {
      expect(text, fail).toContain("ยังไม่เคย");
    }
  };

  it("has every state that the API can give", () => {
    expect([PRICES, ECB, SEC].map((id) => states(id).length)).toEqual([16, 16, 12]);
  });
  // One test for each state of the prices, so that none is a long one.
  it.each(states(PRICES))("has one sentence that fits, for prices (%s) with two other sources", (one, prices) => {
    const say = speaker("th");
    for (const [two, ecb] of states(ECB)) {
      for (const [three, sec] of states(SEC)) {
        check(say, status({ [PRICES]: prices, [ECB]: ecb, [SEC]: sec }), `${one} / ${two} / ${three}`);
      }
    }
  });

  it("has one that fits for each source alone, and where there are no prices", () => {
    const say = speaker("th");
    for (const id of Object.keys(SOURCES).filter((one) => !/local|manual|reference/.test(one))) {
      for (const [name, state] of states(id)) {
        check(say, status({ [id]: state }), `${id} ${name}`);
        if (HOSTED.includes(id.split("/")[1]!)) {
          check(say, status({ [id]: state }, { providers: HOSTED }), `hosted ${id} ${name}`);
        }
      }
    }
  });
});

describe("the sources", () => {
  it("has each one in one place, also those that it does not know", () => {
    const data = status({ "gold/mint": {}, "prices/other": {} });
    const { groups, rows, internal } = sortSources(data.sources);
    expect(groups.map(({ name, rows: own }) => [name, own.map((row) => row.name)])).toEqual([
      ["prices", ["prices", "btc", "indicators"]],
      ["money", ["ecb", "fed", "rates"]],
      ["companies", ["valuations", "sec", "index_check"]],
      ["others", [null, null]],
    ]);
    expect(rows.length + internal.length).toBe(data.sources.length);
  });

  it("counts calendar days from the last day to the one that should be there", () => {
    expect(daysLate(source("fx/ecb", { data_through: "2026-12-24", expected_through: "2026-12-30" }))).toBe(6);
    expect(daysLate(source("fx/ecb", { data_through: "2026-12-30", expected_through: "2026-12-30" }))).toBeNull();
    expect(daysLate(source("sec/sec_edgar"))).toBeNull();
    // 23:30 in Thailand is still the day before.
    expect(daysSince("2026-12-30T16:30:00Z", Date.parse("2026-12-30T17:30:00Z"))).toBe(1);
  });

  it("has the newest fetch from outside, not one of our own jobs", () => {
    const data = status({ [RATES]: { succeeded_at: "2026-12-31T00:15:00Z" } });
    expect(lastFetched(sortSources(data.sources))).toBe("2026-12-31T00:15:00Z");
    expect(lastFetched(sortSources(status(all(NEVER)).sources))).toBeNull();
  });

  it("counts differences of the list only after a run that worked", () => {
    const check = (changes: Partial<Source>) =>
      differences(source("index_check/wikipedia", { received: 500, expected: 503, ...changes }));
    expect([check({}), check({ status: "failed" }), check({ status: "running" })]).toEqual([3, null, null]);
  });

  it("warns above 700 MB of 1,000,000 bytes", () => {
    expect([null, 700_000_000, 700_000_001].map(isTooBig)).toEqual([false, false, true]);
  });

  it("says the number of days that the code allows an old rate", () => {
    const file = "../../../packages/quanttouchstone/src/quanttouchstone/backtest/__init__.py";
    const limit = /^MAX_RATE_AGE = (\d+)/m.exec(readFileSync(`${import.meta.dirname}/${file}`, "utf8"))?.[1];
    expect(thai.status.rows.rates.effect).toContain(`${limit} วันทำการ`);
    expect(english.status.rows.rates.effect).toContain(`${limit} business days`);
  });
});

describe("the end of a line", () => {
  const all = (part: object): string[] =>
    Object.values(part).flatMap((value) => (typeof value === "string" ? [value] : all(value as object)));
  const held = (text: string, isNarrow = false) => wordParts(text, isNarrow).filter((_, at) => at % 2 === 1);

  it("never changes a text", () => {
    for (const text of [...all(thai.status), ...all(english.status)]) {
      expect(wordParts(text).join("")).toBe(text);
      expect(wordParts(text, true).join("")).toBe(text);
    }
  });

  it("is never after a word that says no", () => {
    for (const text of all(thai.status)) {
      for (const part of wordParts(text).filter((_, at) => at % 2 === 0)) {
        expect(part, text).not.toContain("ไม่");
      }
    }
  });

  it("is not inside of the name of a source, a date or an amount", () => {
    const say = speaker("th");
    expect(held(say(status({ [ECB]: late("2026-12-24") })))).toEqual(["ราคาหุ้น", "วันล่าสุด", "ค่าเงินบาท", "6 วัน"]);
    expect(held(say(status({ [PRICES]: late("2026-12-24") })))).toEqual(["ราคาหุ้น", "6 วัน", "24 ธ.ค. 2026"]);
    expect(held(thai.status.rows.ecb.effect)).toContain("ไม่ได้รับผล");
    for (const name of ["ecb", "fed", "rates", "indicators", "sec", "btc", "prices"] as const) {
      const { inline } = thai.status.rows[name];
      expect(held(inline)).toEqual([inline]);
    }
    expect(held("ค่าเงินบาทสำรอง", true)).toEqual(["ค่าเงินบาท"]); // the column of the table is narrow
  });
});
