/** What a result says, before it is a sentence. The verdict comes from the API and nothing else. */

import { digitsFor } from "../audit/report";
import { formatNumber } from "../format";
import type { Result } from "./store";

export type Unit = "trades" | "days";
export const unitOf = ({ format }: Result): Unit => (format === "trades" ? "trades" : "days");

const MOST_DIGITS = 6;
/** With so many digits that a value that is not 0 does not look like 0. */
export function digitsToSee(value: number, digits: number): number {
  let now = digits;
  while (now < MOST_DIGITS && value !== 0 && Number(value.toFixed(now)) === 0) {
    now++;
  }
  return now;
}

export type Show = {
  /** +1,021 or +8.3%: a profit or a loss. */
  signed: (value: number) => string;
  /** 1,021 without a sign, after a word that says it. */
  size: (value: number) => string;
};

/** Money without a currency, or percent for an account. */
export function showOf(result: Result): Show {
  if (result.format === "equity") {
    const percent = (value: number, signDisplay: "exceptZero" | "never") =>
      formatNumber(value, digitsToSee(value * 100, 1), { style: "percent", signDisplay });
    return {
      signed: (value) => percent(value, "exceptZero"),
      size: (value) => percent(value, "never"),
    };
  }
  const largest = (result.trades?.profit ?? []).reduce((most, one) => Math.max(most, Math.abs(one)), 0);
  const digits = largest >= 100 || largest === 0 ? 0 : largest >= 1 ? 2 : 4;
  const money = (value: number, signDisplay: "exceptZero" | "never") =>
    formatNumber(value, digitsToSee(value, digits), { signDisplay });
  return { signed: (value) => money(value, "exceptZero"), size: (value) => money(value, "never") };
}

/** `almost`: not 0, but no number of digits that one would read shows it. */
export type Kind = "gain" | "loss" | "zero" | "almost";
export function kindOf(result: Result): Kind {
  const { total } = result.concentration;
  const seen = Number((result.format === "equity" ? total * 100 : total).toFixed(MOST_DIGITS));
  return total === 0 ? "zero" : seen === 0 ? "almost" : total > 0 ? "gain" : "loss";
}

export type Place = "in" | "above" | "below";
/** Where the last value is, next to the 90% of luck. It decides nothing. */
export function placeOf({ luck, concentration: { total } }: Result): Place | null {
  const [low, high] = [luck.band?.p5.at(-1), luck.band?.p95.at(-1)];
  if (low === undefined || high === undefined) {
    return null;
  }
  return total < low ? "below" : total > high ? "above" : "in";
}

export type Case = Place | "loss" | "even" | "found" | "unknown";
export function caseOf(result: Result): Case {
  if (result.verdict === "EVIDENCE_FOUND") {
    return "found";
  }
  if (result.verdict !== "NO_EVIDENCE") {
    return "unknown";
  }
  const kind = kindOf(result);
  return kind === "loss" ? "loss" : kind !== "gain" ? "even" : (placeOf(result) ?? "in");
}

const last = (key: string) => key.split(".").at(-1)!;
export const answerOf = ({ key }: { key: string }): string => last(key);

/** The tests that were not passed, as the API says. */
export function missedTests({ reasons }: Result): { dsr: boolean; interval: boolean } {
  const keys = reasons.map(({ key }) => last(key));
  return { dsr: keys.includes("dsr"), interval: keys.includes("interval") };
}

export const REQUIRED_DSR = 0.95;
/** 0.73, or 0.9499 where 0.95 would look as if it were enough. */
export const dsrText = (dsr: number): string => formatNumber(dsr, digitsFor(dsr, REQUIRED_DSR, 2));

/** −2.1%, or −0.04% where one digit would show 0. */
export const fallText = (share: number): string =>
  formatNumber(share, digitsToSee(share * 100, 1), { style: "percent" });

/** 0.42% of 42.27 bps. */
export const costText = (bps: number): string =>
  formatNumber(bps / 10_000, digitsToSee(bps / 100, 2), { style: "percent" });
/** What was typed, with all of its digits. */
export const exactCostText = (bps: number): string =>
  formatNumber(bps / 10_000, 2, { style: "percent", maximumFractionDigits: 8 });

export type CostRow = { cost: number; profit: number | null };
/** By cost. The break-even is among them, without a number: next to nothing is left there. */
export function costRows({ costs }: Result): CostRow[] {
  const rows: CostRow[] = costs.added.map(({ bps, profit }) => ({ cost: bps, profit }));
  if (costs.break_even_bps != null) {
    rows.push({ cost: costs.break_even_bps, profit: null });
  }
  return rows.sort((one, other) => one.cost - other.cost);
}

export type ShareText = { key: "about"; share: string } | { key: "less" | "more" };
/** Never with decimals: it is no p-value, and nobody should read it as one. */
export function shareText(share: number): ShareText {
  if (share < 0.01) {
    return { key: "less" };
  }
  return share > 0.99 ? { key: "more" } : { key: "about", share: formatNumber(share, 0, { style: "percent" }) };
}

const MOST_CIRCLES = 3;
/** The numbers of the best trades that get a circle: never one that lost money. */
export function circled({ trades }: Result): number[] {
  if (trades === null) {
    return [];
  }
  const profit = (number: number) => trades.profit[number - 1] ?? 0;
  return trades.best
    .filter((number) => profit(number) > 0)
    .sort((one, other) => profit(other) - profit(one) || one - other)
    .slice(0, MOST_CIRCLES)
    .sort((one, other) => one - other);
}

const LONGEST = 80;
/** A name from the file can be as long as the file. It is shown as text, and never as HTML. */
export const symbolText = (symbol: string): string => {
  const letters = Array.from(symbol.slice(0, 2 * LONGEST + 2));
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST).join("")}…` : symbol;
};
