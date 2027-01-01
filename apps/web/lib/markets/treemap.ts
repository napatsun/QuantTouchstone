/**
 * Divides a map into groups and cells. Every cell has an area of `scale` times its value, in the whole
 * map and not only inside of its group: the room for the names of the groups is taken out first.
 */

export type Box = { x: number; y: number; width: number; height: number };
type Sized<T> = { item: T; value: number };
export type Drawn<T> = Box & { item: T };
export type DrawnGroup<G, T> = Box & { group: G; /** Of its name. */ head: number; cells: Drawn<T>[] };

/** Where the next strip lies, and how deep it is. A strip lies along the shorter side. */
type Strip = { isColumn: boolean; from: number; to: number; depth: number };

const sum = (values: number[]) => values.reduce((all, one) => all + one, 0);

/** How deep a strip must be, so that each part has its area and, over it, room for a name. */
function depthOf(parts: number[], room: { width: number; height: number }, head: number) {
  const isColumn = room.width >= room.height;
  const along = isColumn ? room.height - head * parts.length : room.width;
  const total = sum(parts);
  return { isColumn, depth: along <= 0 ? Infinity : total / along + (isColumn ? 0 : head) };
}

/** The worst shape in a strip: 1 is a square. */
function worst(parts: number[], room: { width: number; height: number }, head: number): number {
  const { isColumn, depth } = depthOf(parts, room, head);
  const deep = isColumn ? depth : depth - head;
  return depth === Infinity || deep <= 0
    ? Infinity
    : Math.max(...parts.map((part) => Math.max(part / deep / deep, (deep * deep) / part)));
}

/** "Squarified": a strip takes the next part as long as its shapes do not get worse. */
function strips(areas: number[], room: { width: number; height: number }, head: number): Strip[] {
  const found: Strip[] = [];
  const left = { ...room };
  for (let from = 0; from < areas.length; ) {
    let to = from + 1;
    let shape = worst(areas.slice(from, to), left, head);
    while (to < areas.length) {
      const next = worst(areas.slice(from, to + 1), left, head);
      if (next > shape) {
        break;
      }
      shape = next;
      to += 1;
    }
    const { isColumn, depth } = depthOf(areas.slice(from, to), left, head);
    found.push({ isColumn, from, to, depth });
    left[isColumn ? "width" : "height"] -= depth;
    from = to;
  }
  return found;
}

/** How much room is left behind the last strip when the same strips have other areas. */
function rest(plan: Strip[], areas: number[], room: { width: number; height: number }, head: number) {
  const left = { ...room };
  let unused = Infinity;
  for (const { isColumn, from, to } of plan) {
    const along = isColumn ? left.height - head * (to - from) : left.width;
    if (along <= 0) {
      return -Infinity;
    }
    const side = isColumn ? "width" : "height";
    left[side] -= sum(areas.slice(from, to)) / along + (isColumn ? 0 : head);
    unused = left[side];
    if (unused < 0) {
      return unused;
    }
  }
  return unused;
}

/** The largest number between the two for which `fits` is true. */
function largest(from: number, to: number, fits: (scale: number) => boolean): number {
  let [low, high] = [from, to];
  for (let turn = 0; turn < 60; turn += 1) {
    const middle = (low + high) / 2;
    if (fits(middle)) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return low;
}

function place(plan: Strip[], areas: number[], room: Box, head: number): Box[] {
  const boxes: Box[] = [];
  const left = { ...room };
  for (const { isColumn, from, to } of plan) {
    const parts = areas.slice(from, to);
    const along = Math.max(0, isColumn ? left.height - head * parts.length : left.width);
    // The last one takes what is there: next to a giant, a very small part is lost in the rounding.
    const room = isColumn ? left.width : left.height;
    const depth = to === areas.length ? room : Math.min(room, sum(parts) / along + (isColumn ? 0 : head));
    let [x, y] = [left.x, left.y];
    for (const part of parts) {
      const length = (part / sum(parts)) * along + (isColumn ? head : 0);
      boxes.push(isColumn ? { x, y, width: depth, height: length } : { x, y, width: length, height: depth });
      if (isColumn) {
        y += length;
      } else {
        x += length;
      }
    }
    if (isColumn) {
      left.x += depth;
      left.width -= depth;
    } else {
      left.y += depth;
      left.height -= depth;
    }
  }
  return boxes;
}

/** The share of the map that the cells keep at least. Otherwise the names take too much of it. */
const LEAST = 0.6;

/** The boxes of these values in a room, and how much area one unit of value has. */
function divide(values: number[], room: Box, head: number): { boxes: Box[]; scale: number } | null {
  const most = (room.width * room.height) / sum(values);
  const areas = (scale: number) => values.map((value) => value * scale);
  if (head === 0) {
    return { boxes: place(strips(areas(most), room, 0), areas(most), room, 0), scale: most };
  }
  const fits = (plan: Strip[], scale: number) => rest(plan, areas(scale), room, head) >= 0;
  const guess = largest(0, most, (scale) => scale > 0 && fits(strips(areas(scale), room, head), scale));
  if (guess < most * LEAST) {
    return null;
  }
  // The same strips, a little larger, until nothing is left behind the last one.
  const plan = strips(areas(guess), room, head);
  const scale = largest(guess, most, (one) => fits(plan, one));
  return { boxes: place(plan, areas(scale), room, head), scale };
}

const inOrder = <T>(items: Sized<T>[]) =>
  items.filter(({ value }) => value > 0 && Number.isFinite(value)).sort((one, other) => other.value - one.value);

export function treemap<G, T>(
  groups: { group: G; items: Sized<T>[] }[],
  size: { width: number; height: number },
  /** How much room a name needs over its group. In a map that is too small there are no names. */
  head: number,
): DrawnGroup<G, T>[] {
  const all = inOrder(
    groups.map(({ group, items }) => {
      const own = inOrder(items);
      return { item: { group, own }, value: sum(own.map(({ value }) => value)) };
    }),
  );
  const room = { x: 0, y: 0, ...size };
  if (all.length === 0 || size.width <= 0 || size.height <= 0) {
    return [];
  }
  const values = all.map(({ value }) => value);
  const named = divide(values, room, head);
  const { boxes } = named ?? divide(values, room, 0)!;
  const own = named === null ? 0 : head;
  return all.map(({ item: { group, own: items } }, at) => {
    const box = boxes[at]!;
    const inside = { ...box, y: box.y + own, height: box.height - own };
    const cells = divide(items.map(({ value }) => value), inside, 0)!.boxes;
    return { ...box, group, head: own, cells: cells.map((cell, one) => ({ ...cell, item: items[one]!.item })) };
  });
}

/** How far a point is from a box. 0 inside of it. */
function distance(box: Box, x: number, y: number): number {
  const outside = (at: number, from: number, length: number) => Math.max(from - at, at - from - length, 0);
  return Math.hypot(outside(x, box.x, box.width), outside(y, box.y, box.height));
}

/** The cell at a point or, next to a cell that is hard to hit, the nearest one. */
export function nearest(cells: Box[], x: number, y: number): number {
  let [found, least] = [-1, Infinity];
  cells.forEach((cell, at) => {
    const far = distance(cell, x, y);
    if (far < least) {
      [found, least] = [at, far];
    }
  });
  return found;
}

/** The next cell for an arrow key: near in its direction, and not far to the side. */
export function neighbour(cells: Box[], from: number, key: string): number {
  const own = cells[from];
  if (own === undefined) {
    return from;
  }
  const isAcross = key === "ArrowLeft" || key === "ArrowRight";
  const isForward = key === "ArrowRight" || key === "ArrowDown";
  const spans = ({ x, y, width, height }: Box) =>
    isAcross ? { at: x, length: width, side: y, breadth: height } : { at: y, length: height, side: x, breadth: width };
  const start = spans(own);
  const middle = start.side + start.breadth / 2;
  let [found, least] = [from, Infinity];
  cells.forEach((cell, at) => {
    const { at: near, length, side, breadth } = spans(cell);
    const gap = isForward ? near - start.at - start.length : start.at - near - length;
    if (at === from || gap < -0.01) {
      return;
    }
    const aside = Math.max(side - middle, middle - side - breadth, 0);
    const far = Math.max(gap, 0) + 2 * aside;
    if (far < least) {
      [found, least] = [at, far];
    }
  });
  return found;
}
