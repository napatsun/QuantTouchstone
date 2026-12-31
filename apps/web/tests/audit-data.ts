/** Made-up reports: each gate and each reason that the core can give. */

import { readFileSync } from "node:fs";

import type { Gate, Report, RunDetail } from "../lib/audit/report";
import { FAMILY, uuid } from "./backtest-api";

export type Id = Gate["id"];
const PASSED: Record<Id, [value: Gate["value"], threshold: Gate["threshold"]]> = {
  G1_DATA: [
    { days: 1259, entries: 12, held_share: 0.4 },
    { days: 750, entries: 3, held_min: 0.1, held_max: 0.9 },
  ],
  G2_LOOK_AHEAD: [0, 0],
  G3_DSR: [0.97, 0.95],
  G4_PBO: [null, null],
  G5_PERMUTATION: [0.009, 0.05],
  G6_WALK_FORWARD: [0.61, 0.5],
  G7_COST_STRESS: [0.413, 0],
  G8_SENSITIVITY: [0.78, 0.7],
} as Record<Id, [Gate["value"], Gate["threshold"]]>;

export const pass = (id: Id): Gate => ({
  id,
  status: id === "G4_PBO" ? "not_applicable" : "pass",
  affects_verdict: id !== "G4_PBO",
  value: PASSED[id][0],
  threshold: PASSED[id][1],
  reason_key: id === "G4_PBO" ? "audit.pbo.too_few_configs" : null,
  reason_args: id === "G4_PBO" ? { configs: 1, configs_required: 10 } : {},
});

/** Every reason but those of a verdict that is only information: its gate, its value and its arguments. */
export const REASONS: Record<string, [Id, Gate["status"], Gate["value"], Gate["reason_args"]]> = {
  "data.fail": [
    "G1_DATA",
    "fail",
    { days: 404, entries: 1, held_share: 0.42 } as unknown as Gate["value"],
    {
      ...{ days: 404, days_required: 750, days_status: "fail" },
      ...{ entries: 1, entries_required: 3, entries_status: "fail" },
      ...{ held_share: 0.42, held_min: 0.1, held_max: 0.9, held_status: "pass" },
    },
  ],
  "look_ahead.fail": [
    "G2_LOOK_AHEAD",
    "fail",
    12,
    { signal_date: "2024-01-05", cut_date: "2024-01-08", changed: 12, checked: 1007 },
  ],
  "dsr.fail": ["G3_DSR", "fail", 0.3, { n_trials: 24, sharpe: 0.69, sharpe_required: 1.17 }],
  "dsr.out_of_reach": ["G3_DSR", "fail", 0.1, { n_trials: 24, sharpe: 0.4, kurtosis: 90 }],
  "dsr.too_few_returns": ["G3_DSR", "skipped", null, { days: 1, days_required: 2 }],
  "dsr.zero_deviation": ["G3_DSR", "skipped", null, {}],
  "dsr.no_standard_error": ["G3_DSR", "skipped", null, { sharpe: 0.5, skewness: 9, kurtosis: 1 }],
  "permutation.fail": ["G5_PERMUTATION", "fail", 0.118, { p_value: 0.118, p_value_max: 0.05 }],
  "permutation.zero_deviation": ["G5_PERMUTATION", "skipped", null, {}],
  "permutation.too_few_shifts": [
    "G5_PERMUTATION",
    "skipped",
    null,
    { shifts: 65, shifts_required: 200, days: 200, days_required: 335 },
  ],
  "walk_forward.fail": [
    "G6_WALK_FORWARD",
    "fail",
    0.31,
    { sharpe: 0.2, train_sharpe: 0.645, efficiency: 0.31, efficiency_required: 0.5 },
  ],
  "walk_forward.no_test_sharpe": [
    "G6_WALK_FORWARD",
    "fail",
    null,
    { folds: 4, efficiency_required: 0.5 },
  ],
  "walk_forward.train_not_positive": [
    "G6_WALK_FORWARD",
    "fail",
    null,
    { sharpe: -0.08, train_sharpe: -0.2, efficiency_required: 0.5 },
  ],
  "walk_forward.no_folds": ["G6_WALK_FORWARD", "skipped", null, { days: 405, days_required: 630 }],
  "walk_forward.no_choice": ["G6_WALK_FORWARD", "skipped", null, { folds: 4 }],
  "cost_stress.fail": [
    "G7_COST_STRESS",
    "fail",
    -0.032,
    { total_return: -0.032, cost_bps: 10, break_even_bps: 7.5 },
  ],
  "cost_stress.no_trades": ["G7_COST_STRESS", "fail", 0, {}],
  "cost_stress.loss_without_costs": [
    "G7_COST_STRESS",
    "fail",
    -0.092,
    { total_return: -0.092, cost_bps: 10 },
  ],
  "sensitivity.fail": [
    "G8_SENSITIVITY",
    "fail",
    0.45,
    { positive_share: 0.45, share_required: 0.7, neighbours: 24 },
  ],
  "sensitivity.no_parameters": ["G8_SENSITIVITY", "not_applicable", null, {}],
  "sensitivity.too_few_neighbours": [
    "G8_SENSITIVITY",
    "skipped",
    null,
    { neighbours: 2, neighbours_required: 4 },
  ],
};

/** All reasons of the core that are not for G4, read from its code. */
export function reasonsOfTheCore(): string[] {
  const file = "../../../packages/quanttouchstone/src/quanttouchstone/audit/gates.py";
  const text = readFileSync(new URL(file, import.meta.url), "utf8");
  const table = text.slice(text.indexOf("\nREASONS: "), text.indexOf("\n@dataclass(frozen=True)\nclass Gate"));
  return [...table.matchAll(/"([a-z_]+\.[a-z_]+)": "/g)]
    .map(([, key = ""]) => key)
    .filter((key) => !key.startsWith("pbo."));
}

export function failed(reason: string, args: Gate["reason_args"] = {}, value?: Gate["value"]): Gate {
  const [id, status, known, own] = REASONS[reason]!;
  return {
    ...pass(id),
    status,
    value: value === undefined ? known : value,
    reason_key: `audit.${reason}`,
    reason_args: { ...own, ...args },
  };
}

const IDS = Object.keys(PASSED) as Id[];
const IDLE = {
  sharpe: 0.68,
  as_good: 9,
  rounds: 1000,
  rounds_without_sharpe: 0,
  edges: [-0.32, 0.18, 0.68, 1.18],
  counts: [400, 591, 9],
};

/** The verdict by the rule of spec 07, section 9.2. */
export function verdictOf(gates: Gate[]): Report["verdict"] {
  const is = (ids: Id[], ...statuses: Gate["status"][]) =>
    gates.some(({ id, status }) => ids.includes(id) && statuses.includes(status));
  if (is(["G2_LOOK_AHEAD"], "fail")) {
    return "INVALID";
  }
  if (is(["G1_DATA", "G2_LOOK_AHEAD"], "fail", "skipped") || is(["G3_DSR", "G5_PERMUTATION"], "skipped")) {
    return "INCONCLUSIVE";
  }
  if (is(["G3_DSR", "G5_PERMUTATION"], "fail")) {
    return "NO_EVIDENCE";
  }
  const strength: Id[] = ["G6_WALK_FORWARD", "G7_COST_STRESS", "G8_SENSITIVITY"];
  return is(strength, "fail", "skipped") ? "FRAGILE" : "EVIDENCE_FOUND";
}

/** A report where only these gates did not pass. */
export function report(others: Gate[] = [], changes: Partial<Report> = {}): Report {
  const gates = IDS.map((id) => others.find((gate) => gate.id === id) ?? pass(id));
  return {
    id: uuid(500),
    run_id: uuid(101),
    family_id: FAMILY.id,
    verdict: verdictOf(gates),
    n_trials: 24,
    created_at: "2026-12-20T03:30:00Z",
    gates,
    warnings: [],
    config: {
      thresholds: {},
      rounds: 1000,
      permutation_rounds: 1000,
      pbo_blocks: 16,
      g2_cuts: "all",
      g2_days_checked: 1007,
      g2_days_total: 1007,
      external_trials: 3,
    },
    dsr: { sharpe: 1.62, sharpe_required: 1.17 },
    permutation: IDLE,
    notes: {},
    seed: 42,
    code_version: "0123456789ab",
    data_hash: "made-up",
    ...changes,
  } as Report;
}

/** As it was before the numbers of the charts were kept. */
export const old = (others: Gate[] = []): Report =>
  report(others, {
    dsr: null,
    permutation: null,
    notes: {
      dsr: { empty: "NOT_RECORDED", warnings: [] },
      permutation: { empty: "NOT_RECORDED", warnings: [] },
    },
  });

export const EQUITY: NonNullable<RunDetail["equity"]> = {
  dates: ["2025-12-01", "2025-12-31", "2026-01-02", "2026-01-30", "2026-02-02"],
  strategy: [1, 0.95, 1.1, 1.2, 1.25],
  buy_hold: [1, 1.05, 1.1, 1.2, 1.24],
};
