/**
 * The numbers in the sentences of a report, as text. A value that is just too low must not look as if
 * it were enough, so it gets more digits then.
 */

import { formatCount, formatGain, formatShare, formatSharpe } from "../format";
import { deciding, digitsFor, type Gate, gateOf, numberOf, type Report, sharpes } from "./report";

/** A value next to its limit. */
export const shareTo = (value: number, limit: number, digits = 1): string =>
  formatShare(value, digitsFor(value * 100, limit * 100, digits));
export const gainTo = (value: number): string => formatGain(value, digitsFor(value * 100, 0, 1));
export const sharpeTo = (value: number, limit: number): string =>
  formatSharpe(value, digitsFor(value, limit, 2));
export const pTo = (p: number, limit: number): string => shareTo(p, limit, p < 0.001 ? 2 : 1);
/** 5% or 0.5%, as short as it is exact. */
export const limitOf = (share: number): string =>
  formatShare(share, Number((share * 100).toFixed(6)) % 1 === 0 ? 0 : 1);

export const roundsOf = ({ permutation, config }: Report): number =>
  permutation?.rounds ?? config.permutation_rounds;

export type Line = { key: string; values: Record<string, string> };

const CONDITIONS = ["days", "entries", "held"] as const;
export type Condition = (typeof CONDITIONS)[number];
/** The conditions of G1 that were not met. */
export const missed = (gate: Gate): Condition[] =>
  CONDITIONS.filter((one) => gate.reason_args[`${one}_status`] === "fail");

/** The numbers of a sentence below the verdict. */
function valuesOf({ reason_args: args }: Gate, report: Report): Record<string, string> {
  const at = (name: string) => numberOf(args[name]) ?? 0;
  const [needed, train] = [at("sharpe_required"), at("train_sharpe")];
  const formats: Record<string, () => string> = {
    held_share: () =>
      shareTo(at("held_share"), at("held_share") < at("held_min") ? at("held_min") : at("held_max")),
    held_min: () => limitOf(at("held_min")),
    held_max: () => limitOf(at("held_max")),
    sharpe: () => sharpeTo(at("sharpe"), "sharpe_required" in args ? needed : 0),
    sharpe_required: () => sharpeTo(needed, at("sharpe")),
    train_sharpe: () => sharpeTo(train, 0),
    p_value: () => pTo(at("p_value"), at("p_value_max")),
    p_value_max: () => limitOf(at("p_value_max")),
    efficiency: () => shareTo(at("efficiency"), at("efficiency_required"), 0),
    efficiency_required: () => limitOf(at("efficiency_required")),
    total_return: () => gainTo(at("total_return")),
    positive_share: () => shareTo(at("positive_share"), at("share_required"), 0),
    share_required: () => limitOf(at("share_required")),
  };
  const values = Object.keys(args).map((name) => [name, (formats[name] ?? (() => formatCount(at(name))))()]);
  return { ...Object.fromEntries(values), rounds: formatCount(roundsOf(report)) };
}

/** The sentence below the verdict, from the gate that made it. Null if there is none that fits. */
export function lineOf(report: Report): Line | null {
  if (report.verdict === "EVIDENCE_FOUND") {
    const p = gateOf(report, "G5_PERMUTATION");
    const p_value = pTo(numberOf(p?.value) ?? 0, numberOf(p?.threshold) ?? 0.05);
    const { got, needed } = sharpes(report);
    return got !== null && needed !== null
      ? {
          key: "found.all",
          values: { sharpe: sharpeTo(got, needed), sharpe_required: sharpeTo(needed, got), p_value },
        }
      : { key: "found.old", values: { rounds: formatCount(roundsOf(report)), p_value } };
  }
  const [gate] = deciding(report);
  if (gate?.reason_key == null) {
    return null;
  }
  const key = gate.reason_key.replace(/^audit\./, "");
  const values = valuesOf(gate, report);
  if (key === "data.fail") {
    return { key: `data.${missed(gate)[0] ?? "days"}`, values };
  }
  const isNegative = key === "walk_forward.fail" && (numberOf(gate.reason_args.sharpe) ?? 0) < 0;
  return { key: isNegative ? "walk_forward.fail_negative" : key, values };
}

/** Which values of a reason stand next to which limits, and with how many digits as a rule. */
const LIMITS: [name: string, limit: string | number, scale: number, digits: number][] = [
  ["p_value", "p_value_max", 100, 1],
  ["sharpe", "sharpe_required", 1, 2],
  ["sharpe_required", "sharpe", 1, 2],
  ["sharpe", 0, 1, 2],
  ["train_sharpe", 0, 1, 2],
  ["positive_share", "share_required", 100, 1],
  ["total_return", 0, 100, 1],
  ["held_share", "held_min", 100, 1],
  ["held_share", "held_max", 100, 1],
];

/** The text of a reason with more digits where they are needed. */
export function withDigits(text: string, args: Gate["reason_args"]): string {
  const most = new Map<string, number>();
  for (const [name, limit, scale, digits] of LIMITS) {
    const value = numberOf(args[name]);
    const other = typeof limit === "number" ? limit : numberOf(args[limit]);
    if (value !== null && other !== null) {
      const needed = digitsFor(value * scale, other * scale, digits);
      if (needed > digits) {
        most.set(name, Math.max(needed, most.get(name) ?? 0));
      }
    }
  }
  return [...most].reduce(
    (now, [name, digits]) =>
      now.replace(
        new RegExp(`(\\{${name}, number, ::(?:percent )?)\\.0+\\}`, "g"),
        `$1.${"0".repeat(digits)}}`,
      ),
    text,
  );
}

/** The minus of the other numbers of the page. A date keeps its hyphens. */
export const withMinus = (text: string): string => text.replace(/(^|[\s(])-(?=\d)/g, "$1−");
