import { describe, expect, it } from "vitest";

import { formatChange, formatMarketCap } from "../lib/format";
import { fit, measureIn } from "../lib/markets/fit";
import { readQuery, writeQuery } from "../lib/markets/query";
import { tallest, type Told } from "../lib/markets/room";
import {
  capDayOf,
  COLUMNS,
  countsOf,
  directionOf,
  groupsInOrder,
  moversOf,
  type Row,
  sortRows,
  stepOf,
} from "../lib/markets/stocks";
import { type Box, type DrawnGroup, nearest, neighbour, treemap } from "../lib/markets/treemap";
import { DAY, heatmap, large, stock } from "./markets-data";

const HEAD = 24;
type Values = number[][];
const draw = (values: Values, size: { width: number; height: number }, head = HEAD) =>
  treemap(
    values.map((items, group) => ({ group, items: items.map((value) => ({ item: value, value })) })),
    size,
    head,
  );

function check(drawn: DrawnGroup<number, number>[], size: { width: number; height: number }, isExact = true) {
  const cells = drawn.flatMap((group) => group.cells);
  const near = 1e-6;
  const isIn = (box: Box, x: number, y: number, width: number, height: number) =>
    box.x >= x - near &&
    box.y >= y - near &&
    box.x + box.width <= x + width + near &&
    box.y + box.height <= y + height + near;
  for (const group of drawn) {
    expect(isIn(group, 0, 0, size.width, size.height)).toBe(true);
    for (const cell of group.cells) {
      expect(isIn(cell, group.x, group.y + group.head, group.width, group.height - group.head)).toBe(true);
    }
  }
  // One scale for the whole map, so that cells of two groups can be compared.
  const scales = cells.map((cell) => (cell.width * cell.height) / cell.item);
  if (isExact) {
    expect(Math.max(...scales) / Math.min(...scales) - 1).toBeLessThan(1e-6);
  }
  const overlaps = (boxes: Box[]) =>
    boxes.some((one, at) =>
      boxes.slice(at + 1).some(
        (other) =>
          Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x) > near &&
          Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y) > near,
      ),
    );
  expect(overlaps(cells)).toBe(false);
  expect(overlaps(drawn)).toBe(false);
  // Nothing is left empty but the room of the names.
  const used = drawn.reduce((all, { width, height }) => all + width * height, 0);
  expect(used / (size.width * size.height)).toBeCloseTo(1, 6);
  return cells;
}

describe("the map", () => {
  const SIZES = [
    { width: 932, height: 540 },
    { width: 389, height: 900 },
    { width: 316, height: 620 },
  ];
  const big = large();
  const real: Values = [...new Set(big.items.map(({ sector }) => sector))].map((sector) =>
    big.items.flatMap((one) => (one.sector === sector && one.class_market_cap ? [one.class_market_cap] : [])),
  );

  it.each(SIZES)("has cells of the right size: $width x $height", (size) => {
    expect(check(draw([[5]], size), size)).toHaveLength(1);
    expect(check(draw([[5], [1]], size), size)).toHaveLength(2);
    expect(check(draw(real, size), size)).toHaveLength(501); // two have no market cap
    expect(check(draw([[4e12, 1e9], [5e9, 2e8], [1e8]], size), size)).toHaveLength(5);
    // So small that nobody can see them, but still inside and not over each other.
    expect(check(draw([[1e13, 3, 1], [1e9, 1e7, 1e5], [1]], size), size, false)).toHaveLength(7);
    const many = Array.from({ length: 11 }, (_, group) => Array.from({ length: 46 }, (_, at) => 1.3 ** (group + at)));
    expect(check(draw(many, size), size)).toHaveLength(506);
    expect(draw(real, size).every(({ head }) => head === HEAD)).toBe(true);
  });

  it("does without names when they have no room, and without values when there are none", () => {
    const size = { width: 40, height: 30 };
    const drawn = draw(Array.from({ length: 8 }, () => [1]), size);
    expect(check(drawn, size)).toHaveLength(8);
    expect(drawn[0]?.head).toBe(0);
    expect(draw([], size)).toEqual([]);
    expect(draw([[0, NaN]], size)).toEqual([]);
    expect(draw([[1]], { width: 0, height: 9 })).toEqual([]);
  });

  it("finds the cell of a finger, and the nearest one beside all of them", () => {
    const cells = [
      { x: 0, y: 0, width: 50, height: 50 },
      { x: 50, y: 0, width: 2, height: 2 },
      { x: 50, y: 2, width: 50, height: 48 },
    ];
    expect([nearest(cells, 20, 20), nearest(cells, 51, 1), nearest(cells, 80, 20)]).toEqual([0, 1, 2]);
    expect(nearest(cells, 54, -5)).toBe(1);
    expect(nearest(cells, 20, 90)).toBe(0);
    expect(nearest([], 1, 1)).toBe(-1);
  });

  it("goes with the arrow keys to what one sees there", () => {
    const cells = draw(real, SIZES[0]!).flatMap((group) => group.cells);
    const grid = [0, 1, 2, 3].map((at) => ({ x: (at % 2) * 10, y: Math.floor(at / 2) * 10, width: 10, height: 10 }));
    expect(neighbour(grid, 0, "ArrowRight")).toBe(1);
    expect(neighbour(grid, 1, "ArrowDown")).toBe(3);
    expect(neighbour(grid, 3, "ArrowLeft")).toBe(2);
    expect(neighbour(grid, 2, "ArrowUp")).toBe(0);
    expect(neighbour(grid, 0, "ArrowLeft")).toBe(0);
    for (const at of cells.keys()) {
      const right = neighbour(cells, at, "ArrowRight");
      expect(right === at || cells[right]!.x > cells[at]!.x).toBe(true);
    }
  });

  it("has no text that is wider or taller than its cell, and none below 14 px", () => {
    const measure = measureIn("sans-serif");
    const pixels = { sm: 14, base: 16, lg: 20, xl: 24 };
    for (let width = 2; width < 200; width += 3) {
      for (let height = 2; height < 90; height += 3) {
        for (const { text, size, isBold, y } of fit("ZX123", "+12.34%", { width, height }, measure)) {
          expect(measure(text, isBold) * pixels[size]).toBeLessThanOrEqual(width);
          expect(Math.abs(y) + pixels[size] / 2).toBeLessThanOrEqual(height / 2);
        }
      }
    }
    expect(fit("ZX123", "+1.00%", { width: 300, height: 200 }, measure).map(({ size }) => size)).toEqual(["xl", "base"]);
    expect(fit("ZX123", "+1.00%", { width: 70, height: 26 }, measure)).toHaveLength(1);
    expect(fit("ZX123", "+1.00%", { width: 30, height: 26 }, measure)).toEqual([]);
  });
});

describe("up or down", () => {
  it("is the same for the color, the number and the lists", () => {
    for (const change of [0.00004999, -0.00004999, 0.00005, -0.00005, 0, -0, 0.0001, -0.0001, 0.2]) {
      const text = formatChange(change);
      const sign = text.startsWith("+") ? 1 : text.startsWith("−") ? -1 : 0;
      expect(directionOf(change), text).toBe(sign);
      expect(stepOf(change, "1d") === "0").toBe(sign === 0);
    }
    const map = heatmap([stock(1, { change: 0.00004 }), stock(2, { change: -0.00004 }), stock(3, { change: 0.00006 })]);
    expect(countsOf(map)).toEqual({ up: 1, rest: 2, noChange: 0, otherDay: 0 });
    expect(moversOf(map, 1).map(({ symbol }) => symbol)).toEqual(["ZX003"]);
    expect(moversOf(map, -1)).toEqual([]);
  });

  it("takes the step of the exact value", () => {
    const steps = (period: "1d" | "ytd", ...changes: number[]) => changes.map((one) => stepOf(one, period));
    expect(steps("1d", 0.0099999, 0.01, 0.02, 0.0299999, 0.03, 5)).toEqual([
      ...["up-1", "up-2", "up-3", "up-3", "up-4", "up-4"],
    ]);
    expect(steps("1d", -0.0099999, -0.01, -0.02, -0.03)).toEqual(["down-1", "down-2", "down-3", "down-4"]);
    expect(steps("ytd", 0.1, 0.14, -0.3, -0.41)).toEqual(["up-1", "up-2", "down-3", "down-4"]);
  });

  it("counts every member once", () => {
    const map = large();
    const { up, rest, noChange, otherDay } = countsOf(map);
    expect(up + rest + noChange + otherDay).toBe(503);
    expect({ noChange, otherDay }).toEqual({
      noChange: map.counts.without_change,
      otherDay: map.counts.other_day,
    });
    expect({ noChange, otherDay }).toEqual({ noChange: 3, otherDay: 2 });
    // Only 5 have the newest day, so the day of the others is the one to compare.
    const few = heatmap(map.items.map((one, at) => (at < 5 ? { ...one, as_of: "2026-12-21" } : one)));
    expect(countsOf(few).otherDay).toBe(7);
    expect(countsOf(few).up + countsOf(few).rest).toBe(493);
  });

  it("lists only what really went up or down, at most 5, and equal ones by symbol", () => {
    const names = (map: ReturnType<typeof heatmap>, way: 1 | -1) => moversOf(map, way).map(({ symbol }) => symbol);
    const same = heatmap([6, 3, 1, 5, 2, 4].map((at) => stock(at)));
    expect(names(same, 1)).toEqual(["ZX001", "ZX002", "ZX003", "ZX004", "ZX005"]);
    expect(names(same, -1)).toEqual([]);
    const down = heatmap([stock(1, { change: -0.01 }), stock(2, { change: -0.03 }), stock(3, { change: -0.03 })]);
    expect(names(down, -1)).toEqual(["ZX002", "ZX003", "ZX001"]);
    expect(names(down, 1)).toEqual([]);
    const other = heatmap([stock(1, { change: 0.5, as_of: "2026-12-17" }), stock(2)]);
    expect(names(other, 1)).toEqual(["ZX002"]);
  });

  it("puts the best group first and an empty one last", () => {
    const map = heatmap([
      stock(1, { sector: "A", change: -0.1 }),
      stock(2, { sector: "B", change: null }),
      stock(3, { sector: "C", change: 0.1 }),
    ]);
    expect(groupsInOrder(map.groups).map(({ sector }) => sector)).toEqual(["C", "A", "B"]);
  });

  it("knows the day of most market caps", () => {
    const old = [1, 2, 3].map((at) => stock(at, { market_cap_as_of: "2026-12-17" }));
    expect(capDayOf([...old, stock(4)])).toBe("2026-12-17");
    expect(capDayOf([old[0]!, stock(4)])).toBe(DAY);
    expect(capDayOf([])).toBeNull();
  });
});

describe("the table", () => {
  const rows: Row[] = large().items.map((one) => ({ stock: one, name: one.name_en, sector: one.sector }));
  const value = (row: Row, by: (typeof COLUMNS)[number]) =>
    by === "name" ? row.name : by === "sector" ? row.sector : row.stock[by];

  it.each(COLUMNS)("sorts by %s, with the empty ones at the end both ways", (by) => {
    for (const isDown of [true, false]) {
      const sorted = sortRows(rows, { by, isDown }, "th");
      expect(sorted).toHaveLength(503);
      const values = sorted.map((row) => value(row, by));
      const empty = values.filter((one) => one === null).length;
      expect(values.slice(503 - empty).every((one) => one === null)).toBe(true);
      const numbers = values.filter((one) => typeof one === "number");
      expect(numbers).toEqual([...numbers].sort((a, b) => (isDown ? b - a : a - b)));
    }
  });

  it("has equal values in the order of the symbols both ways", () => {
    const same = [3, 1, 2].map((at) => ({ stock: stock(at), name: "", sector: null }));
    for (const isDown of [true, false]) {
      const sorted = sortRows(same, { by: "change", isDown }, "en");
      expect(sorted.map((row) => row.stock.symbol)).toEqual(["ZX001", "ZX002", "ZX003"]);
    }
  });
});

it("reads and writes the address", () => {
  expect(readQuery("")).toEqual({ period: "1d", view: "map" });
  expect(readQuery("?period=ytd&view=table")).toEqual({ period: "ytd", view: "table" });
  expect(readQuery("?period=5y&view=constructor")).toEqual({ period: "1d", view: "map" });
  expect(writeQuery("?period=1w", { view: "table" })).toBe("?period=1w&view=table");
  expect(writeQuery("?period=1w&other=1", { period: "1d" })).toBe("?other=1");
  expect(writeQuery("?period=bad", {})).toBe("");
});

it("writes a market cap with its unit", () => {
  expect(formatMarketCap(3.512e12, "th")).toBe("3.51 ล้านล้านดอลลาร์");
  expect(formatMarketCap(2.435e11, "th")).toBe("243.5 พันล้านดอลลาร์");
  expect([formatMarketCap(2.435e11, "en"), formatMarketCap(8.5e8, "en")]).toEqual(["$243.5B", "$850.0M"]);
});

describe("the room above the map", () => {
  const letters = (text: string) => text.length;
  const sizes = { width: 20, name: 1, part: 1, between: 1 };
  const of = (...all: Told[]) => tallest(all, (one) => one, sizes, letters, 1)[0];

  it("finds what needs the most lines, not what has the most letters", () => {
    const wide = { name: "aaaaaaaaaaaaaaaaaaaa", parts: ["bbbbbbbbbbbbbbbbbbb"] }; // 39 letters in 2 lines
    const tall = { name: "aaaaaaaaaaa aaaaaaaaaaa", parts: ["bb"] }; // 25 letters in 3
    expect(of(wide, tall)).toBe(tall);
  });

  it("does not break a part, and breaks Thai between its words", () => {
    const parts = { name: "a", parts: ["bbbbbbbbbbbb", "bbbbbbbbbbbb"] };
    expect(of({ name: "a", parts: ["bbbbbbbbb", "bbbbbbbbb"] }, parts)).toBe(parts);
    const thai = { name: "บริษัทสมมติเพื่อการทดสอบ", parts: ["b"] };
    expect(of({ name: "aaaaaaaaaa", parts: ["b"] }, thai)).toBe(thai);
  });

  it("takes only a few", () => {
    const all = Array.from({ length: 50 }, (_, at) => ({ name: "a".repeat(at + 1), parts: [] }));
    expect(tallest(all, (one) => one, { ...sizes, width: 99 }, letters, 3).map(({ name }) => name.length)).toEqual([50, 49, 48]);
  });
});
