/** Results of Trade Check with made-up numbers, in the form of the API. */

import type { Result } from "../lib/check/store";
import sampleOfApi from "./check-sample.json";

/** The answer of the API to public/samples/trades.csv with a capital of 10,000, 5 tries and seed 42. */
export const sample = sampleOfApi as unknown as Result;

type Args = Record<string, number | string>;
const message = (key: string, args: Args = {}) => ({ key: `tradecheck.${key}`, args }) as Result["reasons"][number];
const day = (at: number) => new Date(Date.UTC(2026, 0, 1 + at)).toISOString().slice(0, 10);
const sum = (values: number[]) => values.reduce((all, one) => all + one, 0);

export type Options = {
  profit?: number[];
  symbols?: string[];
  verdict?: Result["verdict"];
  nTried?: number;
  /** The last p5 and p95 of the band. Null: there is none. */
  band?: [number, number] | null;
  best?: number[];
  dsr?: number | null;
  share?: number | null;
  missed?: ("dsr" | "interval")[];
  concentration?: "spread" | "concentrated" | "no_profit";
  worst?: Result["drawdown"]["worst_period"];
  actual?: number;
  extraCost?: number;
};

const REASONS = {
  interval: message("reasons.interval", { unit: "closing_days", low: -0.001, high: 0.004 }),
  dsr: (args: Args) => message("reasons.dsr", { unit: "closing_days", sharpe: 0.31, expected_best: 0.16, dsr_required: 0.95, ...args }),
};
export const FEW = [
  message("reasons.too_few", { unit: "closing_days", count: 12, required: 30 }),
  message("reasons.too_few_losses", { unit: "closing_days", count: 2, required: 5 }),
];

/** Two trades close on each day. */
export function trades(options: Options = {}): Result {
  const profit = options.profit ?? [100, -40, 80, 60, -30, 50];
  const total = sum(profit);
  const verdict = options.verdict ?? "NO_EVIDENCE";
  const isUnknown = verdict === "INCONCLUSIVE";
  const nTried = options.nTried ?? 5;
  const used = Math.min(100, nTried);
  const ends = Array.from({ length: Math.ceil(profit.length / 2) }, (_, at) => Math.min(profit.length, 2 * at + 2));
  const dates = ends.map((_, at) => day(at));
  const best = options.best ?? [1];
  const remaining = total - sum(best.map((number) => profit[number - 1]!));
  const dsr = isUnknown ? null : options.dsr === undefined ? 0.7267 : options.dsr;
  const band = isUnknown ? null : options.band === undefined ? ([-100, 400] as const) : options.band;
  const rise = (to: number) => ends.map((_, at) => (to * (at + 1)) / ends.length);
  const missed = options.missed ?? ["dsr"];
  const isGain = total > 0;
  return {
    verdict,
    reasons: isUnknown
      ? FEW
      : verdict === "EVIDENCE_FOUND"
        ? [message("reasons.evidence", { unit: "closing_days", low: 0.0002, high: 0.004, dsr: dsr!, dsr_required: 0.95, n_tried: nTried })]
        : missed.map((one) => (one === "interval" ? REASONS.interval : REASONS.dsr({ dsr: dsr!, n_tried: nTried }))),
    format: "trades",
    n_trades: profit.length,
    n_days: ends.length,
    winning_days: 2,
    losing_days: 1,
    luck: {
      mean: 0.001,
      low: isUnknown ? null : 0.0002,
      high: isUnknown ? null : 0.004,
      sharpe: isUnknown ? null : 0.31,
      expected_best: isUnknown ? null : 0.16,
      dsr,
      share_as_good: isUnknown ? null : options.share === undefined ? 0.0685 : options.share,
      band: band && {
        date: dates,
        p5: rise(band[0]),
        p25: rise(band[0] + (band[1] - band[0]) * 0.3),
        p50: rise((band[0] + band[1]) / 2),
        p75: rise(band[0] + (band[1] - band[0]) * 0.7),
        p95: rise(band[1]),
        n_tried_used: used,
        rounds: 2000,
        notes: used < nTried ? [message("notes.band_tries", { n_tried: nTried, used })] : [],
      },
    },
    concentration: {
      removed: best.length,
      total,
      remaining,
      message: message(`answers.concentration.${options.concentration ?? (isGain ? "spread" : "no_profit")}`, {
        unit: "trades",
        removed: best.length,
      }),
    },
    costs: {
      extra_cost_bps: options.extraCost ?? 0,
      added: [5, 10, 20].map((bps) => ({ bps, profit: total - bps * 2 })),
      break_even_bps: isGain ? 12.34 : null,
      message: message(isGain ? "answers.costs.break_even" : "answers.costs.no_profit", {
        extra_cost_bps: options.extraCost ?? 0,
        ...(isGain ? { break_even_bps: 12.34 } : {}),
      }),
    },
    drawdown: {
      actual: options.actual ?? -0.0206,
      simulated_95: isUnknown ? null : -0.0473,
      level: -0.2,
      probability: isUnknown ? null : 0,
      message: isUnknown
        ? message("answers.drawdown.measured", { drawdown: options.actual ?? -0.0206 })
        : message("answers.drawdown.simulated", { drawdown: -0.0206, drawdown_95: -0.0473, probability: 0, level: -0.2 }),
      worst_period:
        options.worst === undefined
          ? { start_date: dates[0]!, start_trade: 2, end_date: dates[1]!, end_trade: 4 }
          : options.worst,
    },
    limitations: [
      message("limitations.no_risk_free_rate"),
      message("limitations.dsr_is_estimate"),
      message("limitations.depends_on_n_tried", { n_tried: nTried }),
      message("limitations.history_not_verified"),
      message("limitations.overlapping_trades"),
    ],
    notes: [message("notes.daily_results", { trades: profit.length, days: ends.length })],
    n_tried: nTried,
    seed: 42,
    rounds: 2000,
    ignored_columns: 0,
    trades: {
      number: profit.map((_, at) => at + 1),
      symbol: options.symbols ?? profit.map((_, at) => `DM${at + 1}`),
      closed_on: profit.map((_, at) => day(Math.floor(at / 2))),
      profit,
      best,
    },
    days: { date: dates, cumulative: ends.map((end) => sum(profit.slice(0, end))), last_trade: ends },
  } as Result;
}

/** Four days of an account. The band is in percent of the start, like the results. */
export function equity(options: Omit<Options, "profit" | "symbols"> & { cumulative?: number[] } = {}): Result {
  const cumulative = options.cumulative ?? [0.02, -0.01, 0.05, 0.083];
  const base = trades({ ...options, profit: [1, 1, 1, 1, 1, 1, 1, 1] });
  const total = cumulative.at(-1)!;
  const place = (text: string) => JSON.parse(JSON.stringify(base).replaceAll('"closing_days"', `"${text}"`)) as Result;
  const result = place("days");
  const band = result.luck.band;
  return {
    ...result,
    format: "equity",
    n_trades: null,
    n_days: cumulative.length,
    luck: {
      ...result.luck,
      band: band && {
        ...band,
        ...Object.fromEntries((["p5", "p25", "p50", "p75", "p95"] as const).map((one) => [one, band[one].map((value) => value / 1000)])),
      },
    },
    concentration: {
      removed: 12,
      total,
      remaining: total - 0.2,
      message: message(`answers.concentration.${total > 0 ? "concentrated" : "no_profit"}`, { unit: "days", removed: 12 }),
    },
    costs: { extra_cost_bps: null, added: [], break_even_bps: null, message: message("answers.costs.not_enough_data") },
    drawdown: {
      ...result.drawdown,
      worst_period: { start_date: day(0), start_trade: null, end_date: day(1), end_trade: null },
    },
    limitations: result.limitations.slice(0, 4),
    notes: [],
    trades: null,
    days: { date: cumulative.map((_, at) => day(at)), cumulative, last_trade: null },
  } as Result;
}
