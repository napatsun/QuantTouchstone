/** What the page says about the stocks of an index: up or down, steps of color, lists and order. */

import type { components } from "../api/schema";
import type { Period } from "./query";

export type Heatmap = components["schemas"]["Heatmap"];
export type Stock = components["schemas"]["Cell"];
export type Group = components["schemas"]["Group"];

/** A smaller change is shown as 0.00% by `formatChange`. */
const SHOWN = 0.00005;
/** From here on a change has the strongest color (spec 09, section 2). */
export const LIMITS: Record<Period, number> = { "1d": 0.03, "1w": 0.07, "1m": 0.15, ytd: 0.4 };

/** What is shown as 0.00% is neither up nor down, in every place of the page. */
export const directionOf = (change: number): -1 | 0 | 1 =>
  Math.abs(change) < SHOWN ? 0 : change > 0 ? 1 : -1;

/** Where a step of color ends and the next one begins: at 1/3, at 2/3 and at the limit. */
export const edgesOf = (period: Period): [number, number, number] => {
  const limit = LIMITS[period];
  return [limit / 3, (limit * 2) / 3, limit];
};

export type Step = "0" | `${"up" | "down"}-${1 | 2 | 3 | 4}`;
export const STEPS: Step[] = [
  ...(["down-4", "down-3", "down-2", "down-1"] as const),
  "0",
  ...(["up-1", "up-2", "up-3", "up-4"] as const),
];

/** By the exact value, also when it is rounded to the edge. */
export function stepOf(change: number, period: Period): Step {
  const direction = directionOf(change);
  if (direction === 0) {
    return "0";
  }
  const passed = edgesOf(period).filter((edge) => Math.abs(change) >= edge).length;
  return `${direction > 0 ? "up" : "down"}-${(passed + 1) as 1 | 2 | 3 | 4}`;
}

/** Why a stock is not compared with the others, or `null`. Each stock has one answer. */
export function leftOut(stock: Stock, day: string | null): "no_change" | "other_day" | null {
  return stock.change === null ? "no_change" : stock.as_of !== day ? "other_day" : null;
}

type Compared = Stock & { change: number };
const compared = ({ items, reference_day: day }: Heatmap) =>
  items.filter((stock): stock is Compared => leftOut(stock, day) === null);

export type Counts = { up: number; rest: number; noChange: number; otherDay: number };

/** The four together are all members. */
export function countsOf(map: Heatmap): Counts {
  const all = compared(map);
  const up = all.filter(({ change }) => directionOf(change) > 0).length;
  const noChange = map.items.filter(({ change }) => change === null).length;
  const rest = all.length - up;
  return { up, rest, noChange, otherDay: map.items.length - all.length - noChange };
}

const bySymbol = (one: { symbol: string }, other: { symbol: string }) =>
  one.symbol < other.symbol ? -1 : one.symbol > other.symbol ? 1 : 0;

/** The stocks that went the furthest this way, and only those that went this way at all. */
export const moversOf = (map: Heatmap, way: 1 | -1, count = 5): Compared[] =>
  compared(map)
    .filter(({ change }) => directionOf(change) === way)
    .sort((one, other) => way * (other.change - one.change) || bySymbol(one, other))
    .slice(0, count);

/** The best first, and a group without a value at the end. */
export const groupsInOrder = (groups: Group[]): Group[] =>
  [...groups].sort(
    (one, other) =>
      (other.change ?? -Infinity) - (one.change ?? -Infinity) ||
      (one.sector ?? "").localeCompare(other.sector ?? "", "en"),
  );

/** The day of the market caps of most members, or the newer of two. */
export function capDayOf(stocks: Stock[]): string | null {
  const days = new Map<string, number>();
  for (const { market_cap_as_of: day } of stocks) {
    if (day !== null) {
      days.set(day, (days.get(day) ?? 0) + 1);
    }
  }
  const [first] = [...days].sort(([a, n], [b, m]) => m - n || (a < b ? 1 : -1));
  return first?.[0] ?? null;
}

// --- the table

export const COLUMNS = ["symbol", "name", "sector", "price", "change", "class_market_cap"] as const;
export type Column = (typeof COLUMNS)[number];
export type Order = { by: Column; isDown: boolean };
/** A stock with the texts that it is sorted by, in the language of the page. */
export type Row = { stock: Stock; name: string; sector: string | null };

/** An empty value is at the end, whichever way the table is sorted. */
export function sortRows(rows: Row[], { by, isDown }: Order, language: string): Row[] {
  const texts = new Intl.Collator(language);
  const valueOf = (row: Row): string | number | null =>
    by === "name" ? row.name : by === "sector" ? row.sector : row.stock[by];
  const way = isDown ? -1 : 1;
  return [...rows].sort((one, other) => {
    const [a, b] = [valueOf(one), valueOf(other)];
    if (a === null || b === null) {
      return Number(a === null) - Number(b === null) || bySymbol(one.stock, other.stock);
    }
    const difference = typeof a === "string" ? texts.compare(a, String(b)) : a - Number(b);
    return way * difference || bySymbol(one.stock, other.stock);
  });
}
