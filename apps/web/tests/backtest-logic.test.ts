import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import {
  bodyOf,
  formOf,
  isSame,
  issuesOf,
  newForm,
  type Preview,
  startParams,
  STARTS,
  stepped,
  type Strategy,
  withAsset,
} from "../lib/backtest/form";
import { barsOf, BEST_FIRST, countBars, differences, repeated, sorted } from "../lib/backtest/runs";
import english from "../messages/en.json";
import thai from "../messages/th.json";
import { FAMILY, run, strategiesOfTheApi } from "./backtest-api";

const STRATEGIES = strategiesOfTheApi();
const find = (code: string): Strategy => STRATEGIES.find((one) => one.code === code)!;
const SMA = find("sma_cross");
const ASSET = { id: 1, symbol: "DM01" };

describe("the strategies of the API", () => {
  it("are all there, with everything that is read from the code", () => {
    expect(STRATEGIES).toHaveLength(8);
    expect(SMA).toEqual({
      code: "sma_cross",
      parameters: [
        { name: "fast", kind: "integer", minimum: 5, maximum: 50 },
        { name: "slow", kind: "integer", minimum: 20, maximum: 250 },
      ],
      less_than: [{ smaller: "fast", larger: "slow" }],
      needs_seed: false,
    });
    expect(find("bollinger").parameters[1]).toMatchObject({ name: "k", kind: "decimal" });
    expect(find("random").needs_seed).toBe(true);
  });

  it.each([
    ["th", thai],
    ["en", english],
  ] as const)("have a name, a sentence and the names of every parameter: %s", (_, messages) => {
    const texts = messages.backtest.strategies as Record<
      string,
      { name: string; short: string; row: string; about: string; params?: Record<string, string> }
    >;
    expect(Object.keys(texts).sort()).toEqual(STRATEGIES.map(({ code }) => code).sort());
    for (const { code, parameters } of STRATEGIES) {
      expect(Object.keys(texts[code]?.params ?? {})).toEqual(parameters.map(({ name }) => name));
      expect(texts[code]).toMatchObject({ name: /./, short: /./, row: /./, about: /./ });
    }
  });

  it.each(STRATEGIES)("start with values that the API takes: $code", (strategy) => {
    expect(Object.keys(STARTS[strategy.code] ?? {})).toEqual(strategy.parameters.map(({ name }) => name));
    for (const parameter of strategy.parameters) {
      const { value, step } = STARTS[strategy.code]?.[parameter.name] ?? { value: Number.NaN, step: 0 };
      expect(value).toBeGreaterThanOrEqual(parameter.minimum);
      expect(value).toBeLessThanOrEqual(parameter.maximum);
      expect(step).toBeGreaterThan(0);
    }
    expect(issuesOf(newForm(strategy, ASSET), strategy)).toEqual({});
  });

  it("start with what was agreed", () => {
    expect(STARTS).toEqual({
      buy_hold: {},
      sma_cross: { fast: { value: 20, step: 5 }, slow: { value: 100, step: 10 } },
      ema_trend: { n: { value: 100, step: 10 } },
      rsi_reversion: { low: { value: 30, step: 1 }, exit: { value: 55, step: 1 } },
      macd: { fast: { value: 12, step: 1 }, slow: { value: 26, step: 1 }, signal: { value: 9, step: 1 } },
      bollinger: { n: { value: 20, step: 5 }, k: { value: 2, step: 0.1 } },
      donchian: { n: { value: 20, step: 5 }, m: { value: 10, step: 5 } },
      random: { hold: { value: 10, step: 1 } },
    });
  });
});

describe("the form", () => {
  const form = newForm(SMA, ASSET);
  const withParams = (fast: string, slow: string) => ({ ...form, params: { fast, slow } });

  it("steps inside the limits, without the noise of fractions", () => {
    const [n, k] = find("bollinger").parameters;
    expect(stepped("2", 0.1, k!, 2)).toBe("2.1");
    expect(stepped("2.7", 0.1, k!, 2)).toBe("2.8");
    expect(stepped("3", 0.1, k!, 2)).toBe("3");
    expect(stepped("48", 5, n!, 20)).toBe("50");
    expect(stepped("999", 5, n!, 20)).toBe("50");
    expect(stepped("", 5, n!, 20)).toBe("20");
  });

  it("says which limit is broken", () => {
    const range = { kind: "range", minimum: 5, maximum: 50, isWhole: true };
    for (const wrong of ["", "4", "51", "20.5", "abc", "1e1"]) {
      expect(issuesOf(withParams(wrong, "100"), SMA), wrong).toEqual({ "param-fast": range });
    }
    expect(issuesOf(withParams("30", "30"), SMA)).toEqual({
      "param-fast": { kind: "order", smaller: "fast", larger: "slow" },
    });
    expect(issuesOf({ ...form, costs: { commission: "500.1", slippage: "-1" } }, SMA)).toMatchObject({
      commission: { minimum: 0, maximum: 500 },
      slippage: { minimum: 0, maximum: 500 },
    });
  });

  it("takes both days or none, in the right order", () => {
    expect(issuesOf({ ...form, start: "2024-01-01" }, SMA)).toEqual({ end: { kind: "both_days" } });
    expect(issuesOf({ ...form, end: "2024-01-01" }, SMA)).toEqual({ start: { kind: "both_days" } });
    expect(issuesOf({ ...form, start: "2024-01-02", end: "2024-01-01" }, SMA)).toEqual({
      start: { kind: "day_order" },
    });
  });

  it("only looks at the seed of a strategy that has one", () => {
    expect(issuesOf({ ...form, seed: "x" }, SMA)).toEqual({});
    const random = { ...newForm(find("random"), ASSET), seed: "x" };
    expect(issuesOf(random, find("random"))).toHaveProperty("seed");
  });

  it("leaves out what it leaves to the API", () => {
    expect(bodyOf(form, SMA, FAMILY.id, ASSET)).toEqual({
      ...{ family_id: FAMILY.id, strategy: "sma_cross", instrument_id: 1 },
      ...{ params: { fast: 20, slow: 100 }, seed: 42 },
    });
    const full = {
      ...{ start: "2024-01-01", end: "2024-12-31", rf: "2.3" },
      costs: { commission: "1", slippage: "2.5" },
    };
    expect(bodyOf({ ...form, ...full }, SMA, FAMILY.id, ASSET)).toMatchObject({
      ...{ start: "2024-01-01", end: "2024-12-31", rf: { annual: 0.023 } },
      costs: { commission_bps: 1, slippage_bps: 2.5 },
    });
  });

  it("is filled from a run, and then matches it", () => {
    const one = run(1, { rf: { annual: 0.07 }, costs: { commission_bps: 1.5, slippage_bps: 5 } } as never);
    const filled = formOf(one);
    expect(filled).toEqual({
      asset: ASSET,
      strategy: "sma_cross",
      params: { fast: "20", slow: "100" },
      costs: { commission: "1.5", slippage: "5" },
      ...{ start: "2022-01-03", end: "2026-12-18", rf: "7", seed: "42" },
    });
    const body = bodyOf(filled, SMA, FAMILY.id, ASSET);
    const preview = { start: one.start, end: one.end, costs: one.costs, rf: one.rf } as Preview;
    expect(isSame(one, body, preview)).toBe(true);
    expect(isSame(one, { ...body, params: { fast: 25, slow: 100 } }, preview)).toBe(false);
    expect(isSame(one, body, { ...preview, end: "2026-12-17" })).toBe(false);
    expect(isSame(one, body, { ...preview, rf: null })).toBe(false);
    expect(isSame(one, { ...body, seed: 7 }, preview)).toBe(true);
    expect(isSame({ ...one, strategy: "random" }, { ...body, strategy: "random", seed: 7 }, preview)).toBe(
      false,
    );
    const real = { ...one, rf: { series: "UST13W" } } as typeof one;
    expect(formOf(real).rf).toBe("");
    expect(isSame(real, body, { ...preview, rf: real.rf })).toBe(true);
    expect(isSame(real, body, preview)).toBe(false);
  });

  it("forgets what belongs to the asset before", () => {
    const next = withAsset(formOf(run(1)), { id: 2, symbol: "DM02" });
    expect(next).toMatchObject({ asset: { id: 2 }, costs: null, start: "", end: "", rf: "" });
    expect(next.params).toEqual({ fast: "20", slow: "100" });
  });

  it("starts with the lowest value for a parameter that it does not know", () => {
    const parameters = [{ name: "x", kind: "integer" as const, minimum: 3, maximum: 9 }];
    expect(startParams({ ...SMA, code: "new", parameters })).toEqual({ x: "3" });
  });
});

describe("the table", () => {
  const names = (one: { params: Record<string, number> }) => `SMA ${one.params.fast}/${one.params.slow}`;
  const runs = [
    run(1, {}, { sharpe: null }),
    run(2, { params: { fast: 5, slow: 100 } }, { sharpe: -0.5 }),
    run(3, { params: { fast: 10, slow: 100 } }, { sharpe: 0.5 }),
  ];
  const [empty, low, high] = runs.map(({ id }) => id);
  const order = (...sort: [never]) => sorted(runs, ...sort, names).map(({ id }) => id);

  it("has empty values at the end in both directions", () => {
    expect(order(BEST_FIRST as never)).toEqual([high, low, empty]);
    expect(order({ by: "sharpe", isUp: true } as never)).toEqual([low, high, empty]);
    expect(order({ by: "name", isUp: true } as never)).toEqual([low, high, empty]); // 5, 10, 20
  });

  it("has bars on both sides of zero", () => {
    const bars = barsOf(runs);
    expect(bars.zero).toBe(50);
    expect(bars.of(-0.5)).toEqual({ left: 0, width: 50 });
    expect(bars.of(0.25)).toEqual({ left: 50, width: 25 });
    expect(barsOf([run(1, {}, { sharpe: 2 })]).zero).toBe(0);
    expect(barsOf([run(1, {}, { sharpe: null })])).toMatchObject({ zero: 50 });
  });

  it("says only what differs", () => {
    expect(differences(runs)).toEqual([]);
    const other = run(4, {
      instrument_id: 2,
      end: "2026-12-17",
      costs: { commission_bps: 9, slippage_bps: 5 },
    });
    expect(differences([...runs, other])).toEqual(["asset", "days", "costs"]);
    expect(repeated([run(1), run(2), other], names)).toEqual(new Set([run(1).id, run(2).id]));
  });

  it("never draws too many bars for the count", () => {
    expect(countBars(15, 1)).toEqual({ each: 1, now: 15, more: 1 });
    expect(countBars(0, 0)).toEqual({ each: 1, now: 0, more: 0 });
    for (const [now, more] of [
      [500, 1],
      [1_000_000, 24],
      [39, 9],
      [1, 400],
    ] as const) {
      const bars = countBars(now, more);
      expect(bars.now + bars.more).toBeLessThanOrEqual(42);
      expect(bars.more).toBeGreaterThan(0);
      expect(bars.now).toBeGreaterThan(0);
    }
  });
});

it("asks for the kind of number that the field takes, in both languages", () => {
  const text = (locale: "th" | "en", messages: typeof thai, isWhole: string) =>
    createTranslator({ locale, messages, namespace: "backtest.issues" })("range", {
      ...{ isWhole, minimum: "5", maximum: "50" },
    });
  expect(text("th", thai, "yes")).toBe("ใส่จำนวนเต็ม 5 ถึง 50");
  expect(text("en", english as never, "no")).toBe("Enter a number from 5 to 50");
});
