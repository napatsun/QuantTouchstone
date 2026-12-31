/** The places in the charts of a result. Across, 0 is the start and each trade or day is one step. */

import { gainScale, type Scale } from "../audit/charts";
import type { Result } from "./store";

export type BandPoint = { at: number; p5: number; p25: number; p50: number; p75: number; p95: number };
export type Chart = {
  /** Steps after the start. */
  count: number;
  /** After each step, and 0 at the start. */
  line: number[];
  band: BandPoint[];
  worst: { from: number; to: number } | null;
  scale: Scale;
};

const START = { at: 0, p5: 0, p25: 0, p50: 0, p75: 0, p95: 0 };

export function chartOf({ trades, days, luck, drawdown, concentration }: Result): Chart {
  const ends = days.last_trade;
  let line: number[];
  if (trades === null || ends === null) {
    line = [0, ...days.cumulative];
  } else {
    let sum = 0;
    line = [0, ...trades.profit.map((profit) => (sum += profit))];
    // At the end of a day the API has the exact sum.
    ends.forEach((number, at) => (line[number] = days.cumulative[at]!));
  }
  line[line.length - 1] = concentration.total;

  const places = new Map(days.date.map((date, at) => [date, ends?.[at] ?? at + 1]));
  const { band } = luck;
  const points: BandPoint[] =
    band == null
      ? []
      : [
          START,
          ...band.date.flatMap((date, at) => {
            const place = places.get(date);
            const [p5, p25, p50, p75, p95] = [band.p5, band.p25, band.p50, band.p75, band.p95].map(
              (one) => one[at]!,
            ) as [number, number, number, number, number];
            return place === undefined ? [] : [{ at: place, p5, p25, p50, p75, p95 }];
          }),
        ];
  const period = drawdown.worst_period;
  const placeOfDate = (date: string | null) => (date === null ? 0 : (places.get(date) ?? 0));
  return {
    count: line.length - 1,
    line,
    band: points,
    worst: period && {
      from: period.start_trade ?? placeOfDate(period.start_date),
      to: period.end_trade ?? placeOfDate(period.end_date),
    },
    scale: gainScale(
      line,
      points.map(({ p5 }) => p5),
      points.map(({ p95 }) => p95),
    ),
  };
}

const fixed = (value: number) => value.toFixed(2);
const across = (at: number, count: number) => (100 * at) / Math.max(1, count);

export const linePath = ({ line, count, scale }: Chart): string =>
  line.map((value, at) => `${at === 0 ? "M" : "L"}${fixed(across(at, count))} ${fixed(scale.of(value))}`).join("");

type Level = "p5" | "p25" | "p50" | "p75" | "p95";
const bandLine = ({ band, count, scale }: Chart, level: Level): string[] =>
  band.map((point) => `${fixed(across(point.at, count))} ${fixed(scale.of(point[level]))}`);
export const middlePath = (chart: Chart): string => `M${bandLine(chart, "p50").join("L")}`;
export const areaPath = (chart: Chart, low: Level, high: Level): string =>
  `M${[...bandLine(chart, high), ...bandLine(chart, low).reverse()].join("L")}Z`;

export const NARROWEST = 3; // px of a bar with its gap
const STEPS = [2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
/** How many trades one bar stands for, so that every bar can be seen. */
export function perBar(count: number, width: number): number {
  const room = Math.max(1, Math.floor(width / NARROWEST));
  return count <= room ? 1 : (STEPS.find((step) => Math.ceil(count / step) <= room) ?? count);
}

export type Bar = { from: number; to: number; gain: number; loss: number };
/** Profits and losses apart: a sum of both would hide how large they were. */
export function barsOf(profit: number[], per: number): Bar[] {
  return Array.from({ length: Math.ceil(profit.length / per) }, (_, at) => {
    const own = profit.slice(at * per, (at + 1) * per);
    return {
      from: at * per,
      to: at * per + own.length,
      gain: own.reduce((sum, one) => sum + Math.max(0, one), 0),
      loss: own.reduce((sum, one) => sum + Math.min(0, one), 0),
    };
  });
}

export function barScale(bars: Bar[]): Scale {
  return gainScale(
    bars.map(({ gain }) => gain),
    bars.map(({ loss }) => loss),
  );
}

/** One path for many bars. */
export const barsPath = (bars: Bar[], side: "gain" | "loss", count: number, { of }: Scale): string =>
  bars
    .filter((bar) => bar[side] !== 0)
    .map(({ from, to, [side]: value }) => {
      const [left, right] = [across(from, count), across(to, count)];
      const gap = (right - left) * 0.1;
      return `M${(left + gap).toFixed(3)} ${fixed(of(0))}V${of(value).toFixed(3)}H${(right - gap).toFixed(3)}V${fixed(of(0))}Z`;
    })
    .join("");

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };
const HEIGHT = 20;
const LETTER = 8.5;

/**
 * Labels next to their points, in px: inside of the box, never over each other, and where they cover
 * the least of the circles, then of the line, and then of the middle of luck.
 */
export function labelBoxes(
  labels: (Point & { text: string })[],
  line: Point[],
  middle: Point[],
  size: Size,
): Box[] {
  const placed: Box[] = [];
  for (const { x, y, text } of labels) {
    const width = text.length * LETTER + 4;
    const tries = [10, 26, 42, 62, 84].flatMap((far) =>
      [
        [x - width / 2, y - far - HEIGHT],
        [x - width - 8, y - far - HEIGHT / 2],
        [x + 8, y + far - HEIGHT / 2],
        [x - width / 2, y + far],
        [x + 8, y - far - HEIGHT / 2],
        [x - width - 8, y + far - HEIGHT / 2],
      ].map(([left, top]) => ({
        left: Math.min(size.width - width, Math.max(0, left!)),
        top: Math.min(size.height - HEIGHT, Math.max(0, top!)),
        width,
        height: HEIGHT,
        far,
      })),
    );
    const inside = (box: Box, point: Point, room: number) =>
      point.x > box.left - room &&
      point.x < box.left + box.width + room &&
      point.y > box.top - room &&
      point.y < box.top + box.height + room;
    const cost = (box: Box & { far: number }) =>
      placed.filter(
        (one) =>
          box.left < one.left + one.width + 4 &&
          one.left < box.left + box.width + 4 &&
          box.top < one.top + one.height &&
          one.top < box.top + box.height,
      ).length *
        1e10 +
      labels.filter((label) => inside(box, label, 7)).length * 1e8 +
      line.filter((point) => inside(box, point, 1)).length * 1e4 +
      middle.filter((point) => inside(box, point, 1)).length * 20 +
      box.far;
    const { left, top, height } = tries.reduce((least, one) => (cost(one) < cost(least) ? one : least));
    placed.push({ left, top, width, height });
  }
  return placed;
}

/** Points at most 4 px apart, so that a long step is not taken for free room. */
function along(places: { at: number; value: number }[], { count, scale }: Chart, size: Size): Point[] {
  const points = places.map(({ at, value }) => ({
    x: (size.width * across(at, count)) / 100,
    y: (size.height * scale.of(value)) / 100,
  }));
  return points.flatMap((point, at) => {
    const next = points[at + 1];
    if (next === undefined) {
      return [point];
    }
    const steps = Math.max(1, Math.ceil(Math.hypot(next.x - point.x, next.y - point.y) / 4));
    return Array.from({ length: steps }, (_, step) => ({
      x: point.x + ((next.x - point.x) * step) / steps,
      y: point.y + ((next.y - point.y) * step) / steps,
    }));
  });
}

export const alongLine = (chart: Chart, size: Size): Point[] =>
  along(chart.line.map((value, at) => ({ at, value })), chart, size);
export const alongMiddle = (chart: Chart, size: Size): Point[] =>
  along(chart.band.map(({ at, p50 }) => ({ at, value: p50 })), chart, size);
