/** Answers of GET /markets/heatmap with made-up companies. Nothing here is of a real market. */

import type { Heatmap, Stock } from "../lib/markets/stocks";

export const DAY = "2026-12-18";
const SECTORS = [
  ...["Information Technology", "Financials", "Health Care", "Consumer Discretionary"],
  ...["Communication Services", "Industrials", "Consumer Staples", "Energy", "Utilities"],
  ...["Real Estate", "Materials"],
];

export function stock(at: number, changes: Partial<Stock> = {}): Stock {
  const symbol = changes.symbol ?? `ZX${String(at).padStart(3, "0")}`;
  const made: Stock = {
    instrument_id: at,
    symbol,
    name_en: `Made Up ${symbol}`,
    name_th: null,
    sector: "Energy",
    as_of: DAY,
    freshness: "simulated",
    price: 100,
    change: 0.01,
    class_market_cap: 1e9,
    market_cap_as_of: DAY,
    notes: {},
    ...changes,
  };
  const empty = (why: string) => ({ empty: why, warnings: [] });
  const notes = {
    ...(made.price === null && { price: empty("NO_PRICE") }),
    ...(made.change === null && { change: empty(made.price === null ? "NO_PRICE" : "NO_BASE_PRICE") }),
    ...(made.class_market_cap === null && { class_market_cap: empty("NO_REPORT") }),
  };
  return { ...made, notes: notes as Stock["notes"] };
}

/** The same numbers every time. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function heatmap(items: Stock[], changes: Partial<Heatmap> = {}): Heatmap {
  const day = changes.reference_day === undefined ? DAY : changes.reference_day;
  const sectors = [...new Set(items.map(({ sector }) => sector))];
  return {
    universe: { code: "DEMO", name_en: "Demo", name_th: "เดโม" },
    period: "1d",
    reference_day: day,
    counts: {
      members: items.length,
      without_change: items.filter(({ change }) => change === null).length,
      without_market_cap: items.filter((one) => one.class_market_cap === null).length,
      incomplete: items.filter((one) => one.change === null || one.class_market_cap === null).length,
      other_day: items.filter((one) => one.change !== null && one.as_of !== day).length,
    },
    groups: sectors.map((sector) => {
      const own = items.filter((one) => one.sector === sector);
      const used = own.filter((one) => one.change !== null && one.class_market_cap !== null && one.as_of === day);
      const now = used.reduce((all, one) => all + one.class_market_cap!, 0);
      const start = used.reduce((all, one) => all + one.class_market_cap! / (1 + one.change!), 0);
      return {
        sector,
        change: used.length === 0 ? null : now / start - 1,
        used: used.length,
        members: own.length,
        notes: (used.length === 0 ? { change: { empty: "NO_USABLE_MEMBER", warnings: [] } } : {}) as Stock["notes"],
      };
    }),
    benchmark: {
      symbol: "DMIDX",
      name_en: "Demo Index",
      name_th: "ดัชนีเดโม",
      asset_class: "index",
      as_of: DAY,
      freshness: "simulated",
      change: 0.0047,
      notes: {},
    },
    items,
    ...changes,
  };
}

/** 503 in 11 groups: very large and very small ones, two symbols of one company, and gaps. */
export function large(): Heatmap {
  const next = dice(7);
  const items = Array.from({ length: 503 }, (_, at) => {
    const wave = Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(2 * Math.PI * next());
    const sector = SECTORS[Math.floor(next() ** 1.4 * SECTORS.length)]!;
    return stock(at + 1, {
      sector,
      name_en: at % 41 === 0 ? `Made Up International Holdings No. ${at + 1}` : `Made Up ${at + 1}`,
      price: 20 + 400 * next(),
      change: 0.014 * wave,
      class_market_cap: at < 6 ? 4e12 / (at + 1.4) : 4e10 * Math.exp(1.1 * wave * 0.4 + 1.3 * (next() * 2 - 1)),
    });
  });
  const put = (at: number, changes: Partial<Stock>) => {
    items[at] = stock(at + 1, { ...items[at], ...changes });
  };
  // One company with two symbols, each with the market cap of its own class.
  put(2, { symbol: "ZTWO", name_en: "Made Up Twins (Class A)", sector: "Communication Services" });
  put(3, { symbol: "ZTWOB", name_en: "Made Up Twins (Class B)", sector: "Communication Services" });
  put(20, { price: null, change: null, as_of: null });
  put(21, { change: null });
  put(22, { class_market_cap: null, market_cap_as_of: null });
  put(23, { price: null, change: null, as_of: null, class_market_cap: null, market_cap_as_of: null });
  put(24, { as_of: "2026-12-17" });
  put(25, { as_of: "2026-12-17" });
  return heatmap(items);
}

/** The first 40 of them, with every kind of gap. For what does not depend on the number of stocks. */
export const some = (): Heatmap => heatmap(large().items.slice(0, 40));
