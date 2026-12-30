/** The table of what was tried in a family: its order, and what tells its rows apart. */

import type { Run } from "./form";

export const COLUMNS = ["sharpe", "cagr", "volatility", "max_drawdown", "entries", "held_share"] as const;
export const PHONE_COLUMNS = ["sharpe", "cagr", "max_drawdown"] as const;
export type Column = (typeof COLUMNS)[number];
export type Sort = { by: Column | "name"; isUp: boolean };
export const BEST_FIRST: Sort = { by: "sharpe", isUp: false };
export const LATEST = 5; // rows on a phone before one asks for all

/** An empty value is always at the end. Rows with the same value stay newest first. */
export function sorted(runs: readonly Run[], { by, isUp }: Sort, nameOf: (run: Run) => string): Run[] {
  const sign = isUp ? 1 : -1;
  if (by === "name") {
    const names = new Intl.Collator("en", { numeric: true });
    return runs.toSorted((a, b) => sign * names.compare(nameOf(a), nameOf(b)));
  }
  return runs.toSorted((a, b) => {
    const [one, other] = [a.metrics[by], b.metrics[by]];
    if (one === null || other === null) {
      return Number(one === null) - Number(other === null);
    }
    return sign * (one - other);
  });
}

/** Where the bars of Sharpe have their zero, and how long one is, in percent of the column. */
export function barsOf(runs: readonly Run[]) {
  const values = runs.map(({ metrics }) => metrics.sharpe ?? 0);
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const width = high - low || 1;
  const zero = low === 0 && high === 0 ? 50 : ((0 - low) / width) * 100;
  return {
    zero,
    of: (sharpe: number) => ({
      left: sharpe < 0 ? zero - (-sharpe / width) * 100 : zero,
      width: (Math.abs(sharpe) / width) * 100,
    }),
  };
}

export type Difference = "asset" | "days" | "costs" | "rf";
const VALUES: Record<Difference, (run: Run) => string> = {
  asset: ({ instrument_id }) => String(instrument_id),
  days: ({ start, end }) => `${start} ${end}`,
  costs: ({ costs }) => `${costs.commission_bps} ${costs.slippage_bps}`,
  rf: ({ rf }) => JSON.stringify(rf),
};

/** What is not the same in every run, and so has to be said in each row. */
export const differences = (runs: readonly Run[]): Difference[] =>
  (Object.keys(VALUES) as Difference[]).filter((one) => new Set(runs.map(VALUES[one])).size > 1);

/** The runs that were made more than once with exactly the same values: only the time differs. */
export function repeated(runs: readonly Run[], nameOf: (run: Run) => string): Set<string> {
  const groups = Map.groupBy(runs, (run) =>
    [nameOf(run), ...Object.values(VALUES).map((value) => value(run))].join("|"),
  );
  return new Set(
    [...groups.values()].filter((group) => group.length > 1).flatMap((group) => group.map(({ id }) => id)),
  );
}

/** The bars of what was counted. With too many of them, each stands for more than one. */
export function countBars(now: number, more: number, most = 40) {
  const each = Math.max(1, Math.ceil((now + more) / most));
  return {
    each,
    now: now === 0 ? 0 : Math.max(1, Math.round(now / each)),
    more: more === 0 ? 0 : Math.max(1, Math.round(more / each)),
  };
}
