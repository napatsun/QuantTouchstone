/** The numbers of the first page. scripts/landing_data.py in the root of the repo writes them. */

import data from "../data/landing.json";

export const LANDING = data;
/** One value per point of the chart, or per row of the table. In the files 3659 is 365.9. */
export type Line = ArrayLike<number>;

/** Money at the start is 100, so 365.9 is a gain of 265.9%. */
export const money = (value = 0): number => value / data.scale;
export const gain = (value = 0): number => money(value) / data.start - 1;

export const LAST = data.line.length - 1;
export const dayOf = (point: number): number => point * data.step;

const { min, max } = data.axis;
/** How far below the top of the chart, in percent. The axis is logarithmic and never changes. */
export const height = (amount: number): number =>
  100 * (1 - Math.log(amount / min) / Math.log(max / min));
export const heightOf = (value = 0): number => height(money(value));

const corners = (line: Line, isBackwards = false): string[] => {
  const all = Array.from(line, (value, point) => `${point} ${heightOf(value).toFixed(2)}`);
  return isBackwards ? all.reverse() : all;
};
/** For a drawing that is LAST wide and 100 high. */
export const linePath = (line: Line): string => `M${corners(line).join("L")}`;
export const areaPath = (low: Line, high: Line): string =>
  `M${[...corners(high), ...corners(low, true)].join("L")}Z`;

export const LINES_ADDRESS = "/landing/lines.json";
const MAX_WAIT_MS = 20_000;

/** All lines, from a file and not from the API. Throws when it is not there or not complete. */
export async function loadLines(signal: AbortSignal): Promise<Int16Array[]> {
  const answer = await fetch(LINES_ADDRESS, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(MAX_WAIT_MS)]),
  });
  const { changes } = (await answer.json()) as { changes: number[][] };
  if (!answer.ok || changes.length !== data.strategies || changes.some((one) => one.length !== LAST)) {
    throw new Error("not all lines");
  }
  return changes.map((steps) => {
    let value = data.start * data.scale;
    return Int16Array.from([value, ...steps.map((step) => (value += step))]);
  });
}

/** The line that is nearest to a height at one point. */
export function nearest(lines: Line[], point: number, wanted: number): number {
  let [found, distance] = [0, Infinity];
  lines.forEach((line, index) => {
    const away = Math.abs(heightOf(line[point]) - wanted);
    if (away < distance) {
      [found, distance] = [index, away];
    }
  });
  return found;
}

/** The next line above or below at one point, or the same one at the end. */
export function neighbor(lines: Line[], point: number, from: number, up: boolean): number {
  const order = lines.map((_, index) => index);
  order.sort((a, b) => (lines[a]?.[point] ?? 0) - (lines[b]?.[point] ?? 0) || a - b);
  return order[order.indexOf(from) + (up ? 1 : -1)] ?? from;
}
