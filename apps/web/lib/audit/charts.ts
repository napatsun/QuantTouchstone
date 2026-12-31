/** The places in the two charts of the report. Everything is in percent of the box, from the top left. */

import type { Chance } from "./report";

/** Round values inside of the range, at most `most` of them but at least one. */
export function ticks(low: number, high: number, most: number): number[] {
  const rough = (high - low) / most;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((one) => one * size).find((one) => one >= rough) ?? 10 * size;
  const first = Math.ceil(low / step - 1e-9);
  const last = Math.floor(high / step + 1e-9);
  const found = Array.from({ length: last - first + 1 }, (_, at) => Number(((first + at) * step).toFixed(10)));
  return found.length > 0 ? found : [Number(low.toFixed(10))];
}

export type Scale = { low: number; high: number; of: (value: number) => number };

/** From the top. It always has 0, and some room above and below the lines. */
export function gainScale(...lines: number[][]): Scale {
  const all = [0, ...lines.flat()];
  const [least, most] = [Math.min(...all), Math.max(...all)];
  const room = Math.max(most - least, 0.01) * 0.04;
  const [low, high] = [least - room, most + room];
  return { low, high, of: (value) => (100 * (high - value)) / (high - low) };
}

export const path = (values: number[], { of }: Scale): string =>
  values
    .map((value, at) => {
      const x = (100 * at) / Math.max(1, values.length - 1);
      return `${at === 0 ? "M" : "L"}${x.toFixed(2)} ${of(value).toFixed(2)}`;
    })
    .join("");

/** Two labels at the ends of the lines, moved so far that there is `gap` between them. */
export function apart(one: number, other: number, gap: number): [number, number] {
  const missing = Math.max(0, gap - Math.abs(one - other)) / 2;
  let [upper, lower] = [Math.min(one, other) - missing, Math.max(one, other) + missing];
  const into = Math.max(0, gap / 2 - upper) - Math.max(0, lower - (100 - gap / 2));
  [upper, lower] = [upper + into, lower + into];
  return one <= other ? [upper, lower] : [lower, upper];
}

/** Where a year starts, without labels that would touch each other. */
export function yearTicks(dates: string[], most = 6): { year: string; at: number }[] {
  const starts = dates
    .map((date, place) => ({ year: date.slice(0, 4), place }))
    .filter(({ year }, place) => place === 0 || dates[place - 1]?.slice(0, 4) !== year)
    .map(({ year, place }) => ({ year, at: (100 * place) / Math.max(1, dates.length - 1) }));
  const [first, second] = starts;
  // Some data starts in the last weeks of a year.
  const kept = first && second && second.at - first.at < 8 ? starts.slice(1) : starts;
  const each = Math.ceil(kept.length / most);
  return kept.filter(({ at }, place) => place % each === 0 && at < 97);
}

export type Bars = { edges: number[]; counts: number[]; line: number };

export const barsOf = ({ edges, counts, sharpe }: Chance): Bars => ({
  edges,
  counts,
  line: edges.indexOf(sharpe),
});

/**
 * For a phone: two bins become one, counted from the line to both sides, so that the line stays at an
 * edge and the bars from there on have the same rounds. A bin that has no other gets an empty one.
 */
export function merged({ edges, counts, line }: Bars, most: number): Bars {
  if (counts.length <= most) {
    return { edges, counts, line };
  }
  const width = (edges[1] ?? 0) - (edges[0] ?? 0);
  const [isOddLeft, isOddRight] = [line % 2 === 1, (counts.length - line) % 2 === 1];
  const all = [...(isOddLeft ? [0] : []), ...counts, ...(isOddRight ? [0] : [])];
  const places = [
    ...(isOddLeft ? [(edges[0] ?? 0) - width] : []),
    ...edges,
    ...(isOddRight ? [(edges.at(-1) ?? 0) + width] : []),
  ];
  return {
    edges: places.filter((_, at) => at % 2 === 0),
    counts: all.filter((_, at) => at % 2 === 0).map((number, at) => number + (all[2 * at + 1] ?? 0)),
    line: Math.ceil(line / 2),
  };
}
