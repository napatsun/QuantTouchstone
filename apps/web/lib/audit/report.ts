/** What a report says, in the order in which the page says it (spec 07, section 9; 09, section 6). */

import type { components } from "../api/schema";

type Schemas = components["schemas"];
export type Report = Schemas["AuditDetail"];
export type Gate = Schemas["GateShown"];
export type RunDetail = Schemas["RunDetail"];
export type Chance = Schemas["PermutationShown"];

/** G4 is for information only and is not in the list. */
const ORDER = [
  ...(["G3_DSR", "G5_PERMUTATION", "G1_DATA", "G2_LOOK_AHEAD"] as const),
  ...(["G6_WALK_FORWARD", "G7_COST_STRESS", "G8_SENSITIVITY"] as const),
];
const STATUSES = ["fail", "skipped", "pass", "not_applicable"] as const;
export type Shown = (typeof STATUSES)[number];

export const gateOf = (report: Report, id: Gate["id"]): Gate | undefined =>
  report.gates.find((gate) => gate.id === id);

/** The seven gates: not passed, not checked, passed, not relevant. */
export const listed = (report: Report): Gate[] =>
  STATUSES.flatMap((status) =>
    ORDER.map((id) => gateOf(report, id)).filter((gate) => gate?.status === status),
  ).filter((gate) => gate !== undefined);

export const count = (report: Report, status: Shown): number =>
  listed(report).filter((gate) => gate.status === status).length;

/** The gates that made the verdict what it is, the most important one first. The rule is `verdict` of the core. */
export function deciding(report: Report): Gate[] {
  const pick = (ids: Gate["id"][], ...statuses: Gate["status"][]) =>
    statuses.flatMap((status) =>
      ids.map((id) => gateOf(report, id)).filter((gate) => gate?.status === status),
    );
  const found = {
    INVALID: () => pick(["G2_LOOK_AHEAD"], "fail"),
    INCONCLUSIVE: () => [
      ...pick(["G1_DATA", "G2_LOOK_AHEAD"], "fail", "skipped"),
      ...pick(["G3_DSR", "G5_PERMUTATION"], "skipped"),
    ],
    NO_EVIDENCE: () => pick(["G5_PERMUTATION", "G3_DSR"], "fail"),
    FRAGILE: () => pick(["G6_WALK_FORWARD", "G7_COST_STRESS", "G8_SENSITIVITY"], "fail", "skipped"),
    EVIDENCE_FOUND: () => [],
  }[report.verdict]();
  return found.filter((gate) => gate !== undefined);
}

export const numberOf = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** Also from a report that is older than `dsr`, where only a gate that failed has them. */
export function sharpes({ dsr, ...report }: Report): { got: number | null; needed: number | null } {
  const args = gateOf(report as Report, "G3_DSR")?.reason_args ?? {};
  return {
    got: dsr?.sharpe ?? numberOf(args.sharpe),
    needed: dsr?.sharpe_required ?? numberOf(args.sharpe_required),
  };
}

/** The size of the comparison group, if a gate says it. */
export const groupSize = (report: Report): number | null =>
  numberOf(gateOf(report, "G4_PBO")?.reason_args.configs);

/**
 * How many digits a value needs next to its limit. With too few, a value that is just too low would
 * look as if it were enough.
 */
export function digitsFor(value: number, limit: number, digits: number): number {
  const most = digits + 4;
  for (let now = digits; now < most; now++) {
    const seen = Math.sign(Number(value.toFixed(now)) - Number(limit.toFixed(now)));
    if (seen === Math.sign(value - limit)) {
      return now;
    }
  }
  return most;
}
