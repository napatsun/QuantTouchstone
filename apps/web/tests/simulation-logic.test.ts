import { describe, expect, it } from "vitest";

import {
  across,
  outside,
  pastDays,
  pastOf,
  pastStart,
  priceScale,
  priceTicks,
  spread,
  targetPlace,
} from "../lib/simulation/scale";
import { chanceOf, exampleOf, HORIZONS, tableDays, tailsOf, targetOf, textOfTarget } from "../lib/simulation/settings";
import real from "./simulation-data.json";

describe("the target", () => {
  it.each([
    ["", { target: null }],
    ["  ", { target: null }],
    ["80", { target: 80 }],
    ["94,000.50", { target: 94_000.5 }],
    [".5", { target: 0.5 }],
    ["abc", { issue: "number" }],
    ["1e3", { issue: "number" }],
    ["8 0 x", { issue: "number" }],
    ["0", { issue: "positive" }],
    ["-5", { issue: "positive" }],
    ["−5", { issue: "positive" }],
    ["69.58", { issue: "same_as_the_price_now" }],
    ["69.580", { issue: "same_as_the_price_now" }],
  ])("reads “%s”", (text, found) => expect(targetOf(text, 69.58)).toEqual(found));

  it.each([
    [69.58, 80],
    [81_733.12, 94_000],
    [3.47, 4],
    [0.0123, 0.0142],
    [100, 116],
  ])("gives an example for %s that is easy to read", (close, example) => {
    expect(exampleOf(close)).toBe(example);
    expect(Math.abs(example / close - 1.15)).toBeLessThan(0.0101);
  });

  it.each([null, 80, 94_000, 0.0142, 80.123456, 0.00001234])("is the same number after it was written: %s", (target) =>
    expect(targetOf(textOfTarget(target), 1)).toEqual({ target }),
  );
});

describe("the chance", () => {
  const say = (hits: number, rounds: number) => {
    const { kind, value, all } = chanceOf(hits / rounds, rounds);
    return [kind, value, all];
  };
  it("has 0.1% as the least with 10,000 rounds", () => {
    expect(say(2072, 10_000)).toEqual(["exact", "20.7%", null]);
    expect(say(10, 10_000)).toEqual(["exact", "0.1%", null]);
    expect(say(9, 10_000)).toEqual(["less", "0.1%", null]);
    expect(say(0, 10_000)).toEqual(["less", "0.1%", "never"]);
    expect(say(9990, 10_000)).toEqual(["exact", "99.9%", null]);
    expect(say(9991, 10_000)).toEqual(["more", "99.9%", null]);
    expect(say(10_000, 10_000)).toEqual(["more", "99.9%", "always"]);
  });
  it("has 0.2% as the least with 2,000 rounds", () => {
    expect(say(4, 2000)).toEqual(["exact", "0.2%", null]);
    expect(say(3, 2000)).toEqual(["less", "0.2%", null]);
    expect(say(0, 2000)).toEqual(["less", "0.2%", "never"]);
    expect(say(1996, 2000)).toEqual(["exact", "99.8%", null]);
    expect(say(1997, 2000)).toEqual(["more", "99.8%", null]);
    expect(say(2000, 2000)).toEqual(["more", "99.8%", "always"]);
  });
});

it.each([
  [null, "unknown"],
  [2.794, "thin"],
  [2.795001, "alike"],
  [2.8, "alike"],
  [3.2, "alike"],
  [3.2049, "alike"],
  [3.2051, "fat"],
  [3.34, "fat"],
  [4.0049, "fat"],
  [4.0051, "very_fat"],
])("calls a kurtosis of %s %s", (kurtosis, name) => expect(tailsOf(kurtosis)).toBe(name));

it.each(HORIZONS)("has the last day in the table of %s days, and no day twice", (horizon) => {
  const days = tableDays(horizon);
  expect(days.at(-1)).toBe(horizon);
  expect(new Set(days).size).toBe(12);
  expect(Math.min(...days)).toBeGreaterThan(0);
});
it("has the days of the design", () =>
  expect(tableDays(63)).toEqual([5, 11, 16, 21, 26, 32, 37, 42, 47, 53, 58, 63]));

describe("the past", () => {
  const { rows } = real.prices.data;
  it("has 27% of the width, and 21 days at least", () => {
    expect(HORIZONS.map(pastDays)).toEqual([21, 23, 47, 93]);
    expect(across(0, 21, 21)).toBe(50);
  });
  it("ends at the start of the simulation", () => {
    const past = pastOf(rows, "2026-12-18", 69.58, 23);
    expect(past).toHaveLength(24);
    expect(past?.at(-1)).toMatchObject({ date: "2026-12-18", close: 69.58 });
    expect(rows.filter(({ date }) => date >= pastStart("2026-12-18", 47)).length).toBeGreaterThan(48);
  });
  it("is left out when it does not fit to the result", () => {
    expect(pastOf(rows, "2026-12-18", 70, 23)).toBeNull();
    expect(pastOf(rows, "2026-12-19", 69.58, 23)).toBeNull();
    expect(pastOf([], "2026-12-18", 69.58, 23)).toBeNull();
  });
});

describe("the axis", () => {
  const scaleOf = (start: number, volatility: number, years: number, inside: number[] = []) =>
    priceScale({ start, volatility, years, inside });
  const narrow = scaleOf(69.58, 0.238, 21 / 252);
  const wide = scaleOf(81_733, 0.612, 252 / 365);

  it("has 4 times the usual range, and the same change in percent is as high everywhere", () => {
    expect(Math.log(narrow.high / 69.58)).toBeCloseTo(4 * 0.238 * Math.sqrt(21 / 252), 10);
    expect(narrow.of(69.58)).toBeCloseTo(50, 10);
    expect(narrow.of(60) - narrow.of(66)).toBeCloseTo(narrow.of(70) - narrow.of(77), 10);
  });
  it("grows when the past would leave it", () => {
    const grown = scaleOf(69.58, 0.238, 21 / 252, [30]);
    expect(grown.of(30)).toBeLessThan(100);
    expect(grown.high).toBe(narrow.high);
  });
  it.each([
    ["narrow", narrow, 8.5],
    ["wide", wide, 8.5],
    ["narrow on a phone", narrow, 15],
    ["wide on a phone", wide, 15],
    ["below 1", scaleOf(0.0123, 0.9, 1), 8.5],
  ])("has round numbers with room between them: %s", (_, scale, gap) => {
    const ticks = priceTicks(scale, gap);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    ticks.forEach((tick, at) => {
      expect(String(Number(tick.toPrecision(2)))).toBe(String(tick));
      if (at > 0) {
        expect(scale.of(ticks[at - 1]!) - scale.of(tick)).toBeGreaterThanOrEqual(gap);
      }
    });
  });
  it("puts a target that is far away at the edge", () => {
    expect(targetPlace(narrow, 100_000)).toEqual({ at: 0, isOutside: "above" });
    expect(targetPlace(narrow, 0.01)).toEqual({ at: 100, isOutside: "below" });
    expect(targetPlace(narrow, 69.58).isOutside).toBeNull();
  });
  it("counts the lines that leave it", () => {
    expect(outside([[69, 70], [69, 1000, 70], [1, 69]], narrow)).toBe(2);
  });
});

it("moves labels apart and keeps them inside", () => {
  expect(spread([10, 50, 90], 5)).toEqual([10, 50, 90]);
  for (const places of [[50, 51, 52, 53, 54], [0, 0, 0], [99, 100, 100, 98], [54, 50, 52]]) {
    const found = spread(places, 5).sort((a, b) => a - b);
    expect(found[0]).toBeGreaterThanOrEqual(0);
    expect(found.at(-1)).toBeLessThanOrEqual(100);
    found.forEach((place, at) => at > 0 && expect(place - found[at - 1]!).toBeGreaterThanOrEqual(5 - 1e-9));
  }
});
