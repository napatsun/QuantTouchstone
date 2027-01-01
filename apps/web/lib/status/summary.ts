/**
 * The one sentence on top of /status (spec 09, section 6). It is made of two parts: what the stock
 * prices are, and the worst that is true of everything else. Every set of states has exactly one.
 */

import { daysLate, daysSince, isLate, lackOf, lastRun, type Row, type Sorted } from "./sources";

/** About the stock prices. `none`: this server has no job for them. */
export type Head =
  | { kind: "none" | "never" | "incomplete" | "current" }
  | { kind: "behind"; through: string }
  | { kind: "late"; days: number; through: string }
  | { kind: "late_ago"; days: number };

/** About everything else, or about the last run of any source. */
export type Tail =
  | { kind: "late"; row: Row; days: number }
  | { kind: "late_ago"; row: Row; days: number }
  | { kind: "never" | "incomplete" | "failed"; row: Row }
  | { kind: "partial"; row: Row; counts: { received: number; expected: number } | null }
  | { kind: "late_many" | "lacking_many" | "failed_many" | "partial_many"; count: number }
  | { kind: "late_and_lacking"; late: number; lacking: number }
  | { kind: "failed_and_partial"; failed: number; partial: number }
  | { kind: "running" | "nothing_late" };

export type Summary = { kind: "nothing_yet" } | { kind: "said"; head: Head; tail: Tail | null };

/** The numbers of a run that read a part. Those of the check of the list mean something else. */
export const countsOf = ({ source, name }: Row): { received: number; expected: number } | null =>
  name !== "index_check" && source.received !== null && source.expected !== null
    ? { received: source.received, expected: source.expected }
    : null;

function headOf(prices: Row | undefined, now: number): Head {
  if (prices === undefined) {
    return { kind: "none" };
  }
  const { source } = prices;
  const lack = lackOf(source);
  if (lack !== null) {
    return { kind: lack };
  }
  const { data_through: through, expected_through: expected } = source;
  if (source.is_late) {
    const days = daysLate(source);
    return days !== null && through !== null
      ? { kind: "late", days, through }
      : { kind: "late_ago", days: daysSince(source.succeeded_at!, now) };
  }
  return through !== null && expected !== null && through < expected
    ? { kind: "behind", through }
    : { kind: "current" };
}

function tailOf(head: Head, rows: Row[], now: number): Tail | null {
  const others = rows.filter(({ name }) => name !== "prices");
  const late = others.filter(({ source }) => isLate(source));
  const lacking = others.filter(({ source }) => lackOf(source) !== null);
  if (late.length > 0 && lacking.length > 0) {
    return { kind: "late_and_lacking", late: late.length, lacking: lacking.length };
  }
  const [firstLate] = late;
  if (firstLate) {
    const days = daysLate(firstLate.source);
    return late.length > 1
      ? { kind: "late_many", count: late.length }
      : days !== null
        ? { kind: "late", row: firstLate, days }
        : { kind: "late_ago", row: firstLate, days: daysSince(firstLate.source.succeeded_at!, now) };
  }
  const [firstLacking] = lacking;
  if (firstLacking) {
    return lacking.length > 1
      ? { kind: "lacking_many", count: lacking.length }
      : { kind: lackOf(firstLacking.source)!, row: firstLacking };
  }
  if (head.kind !== "none" && head.kind !== "current" && head.kind !== "behind") {
    return null; // the prices are the news, and the notices below say what their last run did
  }
  const failed = rows.filter(({ source }) => lastRun(source) === "failed");
  const partial = rows.filter(({ source }) => lastRun(source) === "partial");
  if (failed.length > 0 && partial.length > 0) {
    return { kind: "failed_and_partial", failed: failed.length, partial: partial.length };
  }
  if (failed[0]) {
    return failed.length > 1 ? { kind: "failed_many", count: failed.length } : { kind: "failed", row: failed[0] };
  }
  if (partial[0]) {
    return partial.length > 1
      ? { kind: "partial_many", count: partial.length }
      : { kind: "partial", row: partial[0], counts: countsOf(partial[0]) };
  }
  if (rows.some(({ source }) => lastRun(source) === "running")) {
    return { kind: "running" };
  }
  return head.kind === "behind" ? null : { kind: "nothing_late" };
}

export function summarize({ rows }: Sorted, now: number): Summary {
  if (rows.every(({ source }) => lackOf(source) === "never")) {
    return { kind: "nothing_yet" };
  }
  const head = headOf(rows.find(({ name }) => name === "prices"), now);
  return { kind: "said", head, tail: tailOf(head, rows, now) };
}
