/** What one sets for a simulation, and how its numbers are said (spec 09, section 6). */

import type { components } from "../api/schema";
import { formatNumber, formatPrice, formatShare } from "../format";

export type Model = components["schemas"]["Model"];
export type Result = components["schemas"]["PriceResult"];
export type Shape = "bands" | "lines" | "table";

export const HORIZONS = [21, 63, 126, 252] as const;
export const START_HORIZON = 63;

export type Issue = "number" | "positive" | "same_as_the_price_now";

/** An empty field is no target. The API decides too, this only saves a request. */
export function targetOf(text: string, close: number | null): { target: number | null } | { issue: Issue } {
  const plain = text.replace(/[\s,]/g, "").replace("−", "-");
  if (plain === "") {
    return { target: null };
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain) || !Number.isFinite(Number(plain))) {
    return { issue: "number" };
  }
  const target = Number(plain);
  if (target <= 0) {
    return { issue: "positive" };
  }
  return target === close ? { issue: "same_as_the_price_now" } : { target };
}

/** As the other prices are written, and longer only when it would not be the same number. */
export function textOfTarget(target: number | null): string {
  if (target === null) {
    return "";
  }
  const text = formatPrice(target);
  return Number(text.replaceAll(",", "")) === target ? text : formatNumber(target, 0, { maximumFractionDigits: 20 });
}

/**
 * The target that the demo starts with: 15% above the last close, rounded to 1, 2 or 5 of a decimal
 * place. That step is 2% of the price at most.
 */
export function exampleOf(close: number): number {
  const most = close * 0.02;
  const size = 10 ** Math.floor(Math.log10(most));
  const step = [5, 2, 1].map((one) => one * size).find((one) => one <= most * (1 + 1e-9)) ?? size;
  return Number((Math.round((close * 115) / 100 / step) * step).toPrecision(12));
}

/** In thousandths, so 1 is 0.1%. From 3 rounds on, and never below one place after the point. */
const leastOf = (rounds: number): number => Math.max(1, Math.ceil(3000 / rounds));

/**
 * So many rounds cannot tell a very small chance from none. Below the least one it is "less than", and
 * the same from the other side. `all` is for none of the rounds, or each of them.
 */
export function chanceOf(probability: number, rounds: number): {
  kind: "exact" | "less" | "more";
  value: string;
  all: "never" | "always" | null;
} {
  const hits = Math.round(probability * rounds);
  const least = leastOf(rounds);
  const all = hits === 0 ? "never" : hits === rounds ? "always" : null;
  if (hits * 1000 < least * rounds) {
    return { kind: "less", value: formatShare(least / 1000), all };
  }
  if ((rounds - hits) * 1000 < least * rounds) {
    return { kind: "more", value: formatShare(1 - least / 1000), all };
  }
  return { kind: "exact", value: formatShare(probability), all };
}

/** Chosen by the value that one reads, so the sentence and the number always agree. */
export function tailsOf(kurtosis: number | null): "unknown" | "thin" | "alike" | "fat" | "very_fat" {
  if (kurtosis === null) {
    return "unknown";
  }
  const shown = Number(formatNumber(kurtosis, 2, { useGrouping: false }));
  return shown < 2.8 ? "thin" : shown <= 3.2 ? "alike" : shown <= 4 ? "fat" : "very_fat";
}

/** Days for the table: about a dozen, evenly, and always the last one. Each is a day of the fan. */
export function tableDays(horizon: number, rows = 12): number[] {
  const count = Math.min(rows, horizon);
  return Array.from({ length: count }, (_, at) => Math.round(((at + 1) * horizon) / count));
}
