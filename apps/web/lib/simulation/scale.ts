/** The places in the chart. All are in percent of its box, from the top left. */

import { ticks as evenTicks } from "../audit/charts";

/** The past has this share of the width, and every day is as wide as any other. */
const PAST_SHARE = 27 / 100;
const LEAST_PAST = 21;
const WIDTHS = 4; // of the range that is usual after so many days

export const pastDays = (horizon: number): number =>
  Math.max(LEAST_PAST, Math.round((horizon * PAST_SHARE) / (1 - PAST_SHARE)));

/** Before the first day that the past needs, whatever weekends and holidays are between. */
export function pastStart(lastDay: string, days: number): string {
  const day = new Date(`${lastDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - Math.ceil(days * 1.6) - 12);
  return day.toISOString().slice(0, 10);
}

export type Close = { date: string; close: number };

/** The closes up to the first day of the simulation. Null: they do not end where it starts. */
export function pastOf(rows: Close[], lastDay: string, start: number, days: number): Close[] | null {
  const until = rows.filter(({ date }) => date <= lastDay).slice(-(days + 1));
  const last = until.at(-1);
  const isSame = last?.date === lastDay && Math.abs(last.close - start) <= 1e-9 * start;
  return isSame ? until : null;
}

export type Scale = { low: number; high: number; of: (price: number) => number };

/**
 * A logarithmic one: the same change in percent is always as high. It has 4 times the usual range to
 * both sides, and more if the past or the 90% of a model need it. Both models and both drawings share it.
 */
export function priceScale(about: {
  start: number;
  volatility: number;
  years: number;
  /** All of these have to be inside. */
  inside: number[];
}): Scale {
  const middle = Math.log(about.start);
  const half = Math.max(0.005, WIDTHS * about.volatility * Math.sqrt(about.years));
  let [low, high] = [middle - half, middle + half];
  for (const price of about.inside) {
    const place = Math.log(price);
    low = Math.min(low, place - half * 0.03);
    high = Math.max(high, place + half * 0.03);
  }
  return {
    low: Math.exp(low),
    high: Math.exp(high),
    of: (price) => (100 * (high - Math.log(price))) / (high - low),
  };
}

// Shares of the height of a phone: above and below what it shows, and for the label of a target out of sight.
const EDGE = 0.03;
export const FAR_LABEL = 0.19;

/**
 * The one of a phone. It has no lines that need the room, so it is only as high as the past, the 90% of
 * both models and the target. A target that is further away than the other scale goes only gets the room
 * for its label.
 */
export function phoneScale(about: Parameters<typeof priceScale>[0] & { target: number | null }): Scale {
  const middle = Math.log(about.start);
  const half = Math.max(0.005, WIDTHS * about.volatility * Math.sqrt(about.years));
  const shown = [middle, ...about.inside.map(Math.log)];
  const ends = (places: number[]) => {
    const [least, most] = [Math.min(...places), Math.max(...places)];
    const edge = Math.max(0.0025, ((most - least) * EDGE) / (1 - 2 * EDGE));
    return [least - edge, most + edge] as const;
  };
  let [low, high] = ends(shown);
  const wanted = about.target === null ? middle : Math.log(about.target);
  if (Math.abs(wanted - middle) <= half) {
    const [lower, higher] = ends([...shown, wanted]);
    // The edge of a target does not go further than the target may.
    low = Math.min(low, Math.max(lower, middle - half));
    high = Math.max(high, Math.min(higher, middle + half));
  } else if (wanted > high) {
    high += ((high - low) * FAR_LABEL) / (1 - FAR_LABEL);
  } else if (wanted < low) {
    low -= ((high - low) * FAR_LABEL) / (1 - FAR_LABEL);
  }
  return {
    low: Math.exp(low),
    high: Math.exp(high),
    of: (price) => (100 * (high - Math.log(price))) / (high - low),
  };
}

const ROUND = [[1], [1, 3], [1, 2, 5], [1, 1.5, 2, 3, 5, 7]];

/** Round prices, as many as there is room for with `gap` between two of them, and none outside of `room`. */
export function priceTicks({ low, high, of }: Scale, gap: number, room: readonly [number, number] = [1, 99]): number[] {
  const powers: number[] = [];
  for (let power = Math.floor(Math.log10(low)); power <= Math.log10(high); power++) {
    powers.push(power);
  }
  const sets = [
    // With as many, even steps are easier to read.
    ...[2, 3, 4, 5, 6, 8, 10, 12].map((most) => evenTicks(low, high, most)),
    ...ROUND.map((ones) => powers.flatMap((power) => ones.map((one) => Number((one * 10 ** power).toPrecision(6))))),
  ];
  let best: number[] = [];
  for (const set of sets) {
    const inside = set.filter((price) => price > 0 && of(price) >= room[0] && of(price) <= room[1]);
    const hasRoom = inside.every((price, at) => at === 0 || of(inside[at - 1]!) - of(price) >= gap);
    if (hasRoom && inside.length > best.length) {
      best = inside;
    }
  }
  return best;
}

/** Labels from the top down, moved so far that there is `gap` between them and all are in the box. */
export function spread(places: number[], gap: number): number[] {
  const order = places.map((_, at) => at).sort((a, b) => places[a]! - places[b]!);
  const found = [...places];
  let least = 0;
  for (const at of order) {
    found[at] = Math.max(found[at]!, least);
    least = found[at] + gap;
  }
  let most = 100;
  for (const at of order.reverse()) {
    found[at] = Math.min(found[at]!, most);
    most = found[at] - gap;
  }
  return found;
}

/** Where a target is drawn. One that is far away is at the edge, and its label says which way. */
export function targetPlace({ of }: Scale, target: number): { at: number; isOutside: "above" | "below" | null } {
  const at = of(target);
  return at < 0 ? { at: 0, isOutside: "above" } : at > 100 ? { at: 100, isOutside: "below" } : { at, isOutside: null };
}

/** In percent of the height of the chart on a phone: the label of the target, and the gap to its line. */
const LABEL = { height: 15.5, gap: 2.5 };

/**
 * Where the label of the target is on a phone: not on the past and not over an edge. `width` is its share
 * of the width, `past` has the heights of the closes, and the simulation starts at `start` percent.
 */
export function labelPlace(about: {
  at: number;
  width: number;
  past: number[];
  start: number;
}): { isBelow: boolean; isLeft: boolean } {
  const { at, width, past, start } = about;
  const choices = [true, false].flatMap((isLeft) =>
    [false, true].map((isBelow) => {
      const top = isBelow ? at + LABEL.gap : at - LABEL.gap - LABEL.height;
      const bottom = top + LABEL.height;
      const under = past.filter((_, day) => {
        const x = (start * day) / Math.max(1, past.length - 1);
        return isLeft ? x <= 100 * width : x >= 100 * (1 - width);
      });
      // How far the nearest close is, or how deep it is in the label.
      const away = Math.min(...under.map((y) => Math.max(top - y, y - bottom)), Infinity);
      const isCut = top < 0 || bottom > 100;
      return { isBelow, isLeft, worth: isCut ? -Infinity : Math.min(away, 1) };
    }),
  );
  return choices.reduce((best, one) => (one.worth > best.worth ? one : best));
}

/** From `-past` to `horizon`. The simulation starts at 0. */
export const across = (day: number, past: number, horizon: number): number =>
  (100 * (day + past)) / (past + horizon);

export const linePath = (points: [x: number, y: number][]): string =>
  points.map(([x, y], at) => `${at === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`).join("");

export const areaPath = (above: [number, number][], below: [number, number][]): string =>
  `${linePath([...above, ...below.toReversed()])}Z`;

/** How many lines leave the box at any of their points. */
export const outside = (lines: number[][], { low, high }: Scale): number =>
  lines.filter((line) => line.some((price) => price < low || price > high)).length;

/** The line that is nearest to a height at one point. */
export function nearestLine(lines: number[][], point: number, wanted: number, { of }: Scale): number {
  let [found, distance] = [0, Infinity];
  lines.forEach((line, index) => {
    const away = Math.abs(of(line[point]!) - wanted);
    if (away < distance) {
      [found, distance] = [index, away];
    }
  });
  return found;
}

/** The next line above or below at one point, or the same one at the end. */
export function nextLine(lines: number[][], point: number, from: number, isUp: boolean): number {
  const order = lines.map((_, index) => index).sort((a, b) => lines[a]![point]! - lines[b]![point]! || a - b);
  return order[order.indexOf(from) + (isUp ? 1 : -1)] ?? from;
}

/** The point of a line that is nearest to a day, because the lines do not have every day. */
export function pointOf(days: number[], day: number): number {
  let found = 0;
  days.forEach((one, at) => {
    if (Math.abs(one - day) < Math.abs(days[found]! - day)) {
      found = at;
    }
  });
  return found;
}
