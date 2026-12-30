/** Whether an audit that was made again is the same, and only the causes that are known (spec 07, section 11). */

import type { Gate, Report } from "./report";

export type Comparison = {
  parts: ("verdict" | "gates" | "chart")[];
  gates: Gate["id"][];
  /** One of the reports is older than the numbers of the chart. */
  isChartMissing: boolean;
  causes: ("n" | "data" | "code")[];
};

const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

/** Null: it is not the same question, because the run, the seed or the number of rounds is another. */
export function compare(before: Report, after: Report, hasOtherData: boolean): Comparison | null {
  const isRepeated =
    before.id !== after.id &&
    before.run_id === after.run_id &&
    before.seed === after.seed &&
    before.config.rounds === after.config.rounds;
  if (!isRepeated) {
    return null;
  }
  const valueOf = (report: Report, id: string) => {
    const gate = report.gates.find((one) => one.id === id);
    return [gate?.status, gate?.value, gate?.reason_key];
  };
  const gates = after.gates.map(({ id }) => id).filter((id) => !same(valueOf(before, id), valueOf(after, id)));
  const isOld = [before, after].some(({ notes }) => notes.permutation?.empty === "NOT_RECORDED");
  const chart = ({ dsr, permutation }: Report) => [
    [dsr?.sharpe, dsr?.sharpe_required],
    permutation && [
      ...[permutation.sharpe, permutation.as_good, permutation.rounds, permutation.rounds_without_sharpe],
      ...[permutation.edges, permutation.counts],
    ],
  ];
  return {
    parts: [
      ...(before.verdict === after.verdict ? [] : (["verdict"] as const)),
      ...(gates.length === 0 ? [] : (["gates"] as const)),
      ...(isOld || same(chart(before), chart(after)) ? [] : (["chart"] as const)),
    ],
    gates,
    isChartMissing: isOld,
    causes: [
      ...(before.n_trials === after.n_trials ? [] : (["n"] as const)),
      ...(hasOtherData ? (["data"] as const) : []),
      ...(before.code_version === after.code_version ? [] : (["code"] as const)),
    ],
  };
}
