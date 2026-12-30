import { readFileSync } from "node:fs";

import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { RANDOM_MARKETS } from "../lib/audit/calibration";
import { apart, barsOf, gainScale, merged, ticks, yearTicks } from "../lib/audit/charts";
import { compare } from "../lib/audit/compare";
import { count, deciding, digitsFor, listed } from "../lib/audit/report";
import { lineOf, withDigits, withMinus } from "../lib/audit/texts";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { failed, old, REASONS, reasonsOfTheCore, report } from "./audit-data";
import { uuid } from "./backtest-api";

const textOf = (one: ReturnType<typeof report>, messages = thai, locale: "th" | "en" = "th") => {
  const line = lineOf(one)!;
  return createTranslator({ locale, messages, namespace: "report.line" })(
    line.key as "dsr.fail",
    line.values as never,
  );
};

describe("the sentence below the verdict", () => {
  it("knows every reason of the core", () => {
    expect(Object.keys(REASONS).sort()).toEqual(reasonsOfTheCore().sort());
  });

  const deciders = Object.keys(REASONS).filter((key) => key !== "sensitivity.no_parameters");
  it.each(deciders)("comes from the gate that made the verdict: %s", (key) => {
    const gate = failed(key);
    const one = report([gate]);
    expect(deciding(one)).toEqual([gate]);
    expect(lineOf(one)?.key.split(".")[0]).toBe(key.split(".")[0]);
    for (const text of [textOf(one), textOf(one, english, "en")]) {
      expect(text).not.toMatch(/[{}]|report\.line|NaN|undefined/);
    }
  });

  it.each([
    ["dsr.fail", {}, "ได้ Sharpe 0.69 แต่นับแล้ว 24 แบบ จึงต้องได้อย่างน้อย 1.17"],
    ["permutation.fail", {}, "สุ่มจังหวะซื้อขาย 1,000 แบบ ได้ดีเท่านี้ 11.8% ของครั้ง"],
    ["walk_forward.fail", {}, "ช่วงใหม่ได้ Sharpe เพียง 31% ของตอนเลือก ต้องได้ 50% ขึ้นไป"],
    [
      "walk_forward.fail",
      { sharpe: -0.3, train_sharpe: 0.31, efficiency: -0.97 },
      "ช่วงใหม่ได้ Sharpe −0.30 จาก 0.31 ตอนเลือก",
    ],
    ["cost_stress.fail", {}, "ถ้าต้นทุนเพิ่มเป็น 2 เท่า ผลตอบแทนรวมเป็น −3.2%"],
    [
      "sensitivity.fail",
      {},
      "ปรับค่าเล็กน้อยแล้ว Sharpe ยังเป็นบวกเพียง 45% ของแบบ ต้องได้ 70% ขึ้นไป",
    ],
    ["look_ahead.fail", {}, "สัญญาณเปลี่ยนใน 12 จาก 1,007 วันที่ตรวจ เมื่อตัดข้อมูลหลังวันนั้นออก"],
  ])("says it with the numbers: %s %o", (key, args, text) => {
    expect(textOf(report([failed(key, args as never)]))).toBe(text);
  });

  it("speaks of chance only if chance did well, and says the first condition that was missed", () => {
    expect(lineOf(report([failed("dsr.fail")]))?.key).toBe("dsr.fail");
    expect(lineOf(report([failed("dsr.fail"), failed("permutation.fail")]))?.key).toBe("permutation.fail");
    expect(lineOf(report([failed("data.fail", { days_status: "pass" })]))?.key).toBe("data.entries");
    // A gate that failed is said before one that was not checked.
    const both = report([failed("walk_forward.no_folds"), failed("sensitivity.fail")]);
    expect(lineOf(both)?.key).toBe("sensitivity.fail");
  });

  it("has less to say about evidence in an old report", () => {
    expect(textOf(report())).toBe("ได้ Sharpe 1.62 เกินเกณฑ์ 1.17 และสุ่มได้ดีเท่านี้เพียง 0.9% ของครั้ง");
    expect(textOf(old())).toBe("สุ่มจังหวะซื้อขาย 1,000 แบบ ได้ดีเท่านี้เพียง 0.9% ของครั้ง");
  });

  it("does not break on a reason that nobody knows", () => {
    const gate = { ...failed("dsr.fail"), reason_key: "audit.dsr.new" };
    expect(lineOf(report([gate]))?.key).toBe("dsr.new");
  });
});

describe("a value next to its limit", () => {
  it("never looks as if it were enough when it is not", () => {
    expect([digitsFor(1.168, 1.17, 2), digitsFor(0.69, 1.17, 2), digitsFor(5, 5, 1)]).toEqual([3, 2, 1]);
    const near = failed("dsr.fail", { sharpe: 1.1699, sharpe_required: 1.17 });
    expect(textOf(report([near]))).toContain("ได้ Sharpe 1.1699 แต่นับแล้ว 24 แบบ จึงต้องได้อย่างน้อย 1.1700");
    expect(textOf(report([failed("permutation.fail", { p_value: 0.0502 })]))).toContain("5.02%");
    expect(textOf(report([failed("cost_stress.fail", { total_return: -0.0002 })]))).toContain("−0.02%");
  });

  it("has more digits in the long reason too", () => {
    const text = "{p_value, number, ::percent .0} {p_value_max, number, ::percent .0}";
    expect(withDigits(text, { p_value: 0.0502, p_value_max: 0.05 })).toBe(
      "{p_value, number, ::percent .00} {p_value_max, number, ::percent .0}",
    );
    expect(withDigits(text, { p_value: 0.118, p_value_max: 0.05 })).toBe(text);
    expect(withMinus("ได้ -0.30 (-3%) 2024-01-05")).toBe("ได้ −0.30 (−3%) 2024-01-05");
  });
});

describe("the order of the gates", () => {
  it("is not passed, not checked, passed, not relevant, and never has the PBO", () => {
    const one = report([
      failed("sensitivity.no_parameters"),
      failed("walk_forward.no_folds"),
      failed("dsr.fail"),
      failed("permutation.fail"),
    ]);
    expect(listed(one).map(({ id }) => id.slice(0, 2))).toEqual(["G3", "G5", "G6", "G1", "G2", "G7", "G8"]);
    const counts = (["fail", "skipped", "pass", "not_applicable"] as const).map((status) => count(one, status));
    expect(counts).toEqual([2, 1, 3, 1]);
  });
});

describe("the charts", () => {
  it("have round ticks, and always 0%", () => {
    expect(ticks(-0.2, 0.7, 5)).toEqual([-0.2, 0, 0.2, 0.4, 0.6]);
    expect(ticks(-1.1, 0.9, 7)).toEqual([-1, -0.5, 0, 0.5]);
    expect(ticks(-0.2523, -0.2521, 4).length).toBeGreaterThan(0);
    const below = gainScale([0, -0.3, -0.5], [0, -0.2]);
    expect(below.high).toBeGreaterThan(0);
    expect(below.of(0)).toBeGreaterThan(0);
    expect(below.of(-0.5)).toBeLessThan(100);
    expect(gainScale([0, 0]).of(0)).toBeCloseTo(50);
  });

  it("keep the labels at the ends of the lines apart and inside", () => {
    for (const [one, other] of [
      [50, 50],
      [2, 4],
      [98, 97],
      [10, 90],
    ] as const) {
      const [first, second] = apart(one, other, 20);
      expect(Math.abs(first - second)).toBeGreaterThanOrEqual(20);
      expect(Math.min(first, second)).toBeGreaterThanOrEqual(10);
      expect(Math.max(first, second)).toBeLessThanOrEqual(90);
      expect(first <= second).toBe(one <= other);
    }
  });

  it("say each year once, and not the last weeks of a year", () => {
    const dates = ["2021-12-20", ...Array.from({ length: 24 }, (_, at) => `${2022 + Math.floor(at / 12)}-05-0${(at % 9) + 1}`)];
    expect(yearTicks(dates).map(({ year }) => year)).toEqual(["2022", "2023"]);
    expect(yearTicks(["2026-01-02", "2026-02-02"])).toEqual([{ year: "2026", at: 0 }]);
  });

  it.each([
    [40, 0],
    [40, 40],
    [40, 17],
    [39, 18],
    [23, 1],
    [23, 22],
    [22, 9],
    [2, 1],
  ])("keep the line on an edge and every round on a phone: %i bins, line %i", (size, line) => {
    const counts = Array.from({ length: size }, (_, at) => at * 3 + 1);
    const edges = Array.from({ length: size + 1 }, (_, at) => at / 8 - 2);
    const bars = barsOf({
      ...{ edges, counts, sharpe: edges[line]!, as_good: 0, rounds: 0, rounds_without_sharpe: 0 },
    });
    expect(bars.line).toBe(line);
    const few = merged(bars, 22);
    const sum = (values: number[]) => values.reduce((all, one) => all + one, 0);
    expect(few.counts.length).toBeLessThanOrEqual(22);
    expect(few.edges).toHaveLength(few.counts.length + 1);
    expect(few.edges[few.line]).toBe(edges[line]);
    expect(sum(few.counts.slice(few.line))).toBe(sum(counts.slice(line)));
    expect(sum(few.counts)).toBe(sum(counts));
  });
});

describe("a report that was made again", () => {
  const before = report([failed("dsr.fail")]);
  const again = { ...before, id: uuid(501) };

  it("is the same if everything is", () => {
    expect(compare(before, again, false)).toEqual({ parts: [], gates: [], isChartMissing: false, causes: [] });
  });

  it.each([
    ["the run", { run_id: uuid(7) }],
    ["the seed", { seed: 7 }],
    ["the rounds", { config: { ...before.config, rounds: 10 } }],
    ["the report", { id: before.id }],
  ])("is nothing to compare if it is not the same question: %s", (_, changes) => {
    expect(compare(before, { ...again, ...changes }, false)).toBeNull();
  });

  it("says what is different, and only the causes that are known", () => {
    const other = { ...report(), id: uuid(501), dsr: before.dsr };
    expect(compare(before, other, false)).toMatchObject({ parts: ["verdict", "gates"], gates: ["G3_DSR"], causes: [] });
    const counts = [401, 590, 9];
    const chart = { ...again, permutation: { ...again.permutation!, counts } };
    expect(compare(before, chart, false)).toMatchObject({ parts: ["chart"], causes: [] });
    const all = { ...chart, n_trials: 25, code_version: "other" };
    expect(compare(before, all, true)?.causes).toEqual(["n", "data", "code"]);
  });

  it("leaves out the chart that an old report does not have", () => {
    const first = old([failed("dsr.fail")]);
    expect(compare(first, again, false)).toMatchObject({ parts: [], isChartMissing: true });
  });
});

it("says the rates of the last calibration", () => {
  const text = readFileSync(new URL("../../../docs/calibration.md", import.meta.url), "utf8");
  const row = (name: string) => text.split("\n").find((line) => line.startsWith(`| ${name} |`))!.split("|");
  const [gbm, regime] = [row("สุ่ม GBM"), row("สุ่ม regime")];
  const share = (value = "") => Number(value.trim().replace("%", "")).toFixed(1);
  expect(RANDOM_MARKETS).toEqual({
    markets: [gbm, regime].reduce((all, one) => all + Number(one[2]!.trim().replace(",", "")), 0),
    all: share(/p ≤ 0\.05 ในตลาดสุ่มรวมทั้งสองแบบ: ([\d.]+)%/.exec(text)?.[1]),
    gbm: share(gbm[7]),
    regime: share(regime[7]),
  });
});
