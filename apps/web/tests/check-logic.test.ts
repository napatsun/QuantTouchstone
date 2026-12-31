import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { alongLine, alongMiddle, type Box, barsOf, barsPath, barScale, chartOf, labelBoxes, NARROWEST, perBar } from "../lib/check/chart";
import { columnIssues, formatOf, kept, matched, mustUseFlow } from "../lib/check/columns";
import { readPreview } from "../lib/check/csv";
import {
  caseOf, circled, costRows, costText, dsrText, exactCostText, fallText, kindOf, placeOf, shareText, showOf, symbolText,
} from "../lib/check/result";
import { cleaned, withDigits, withShares } from "../lib/check/texts";
import { bpsOf, capitalOf, triedOf } from "../lib/check/values";
import { equity, sample, trades } from "./check-data";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const read = (text: string) => {
  const found = readPreview(bytes(text));
  if (typeof found === "string") {
    throw new Error(found);
  }
  return found;
};
const TRADES = ["symbol", "side", "entry_time", "exit_time", "quantity", "entry_price", "exit_price", "fees"];

describe("the header and the first row", () => {
  it("reads quotation marks, commas in them, a BOM and every end of a line", () => {
    const shown = read('\uFEFF symbol ,"entry, price","say ""x"""\r\n\r\n"A,B","1\n2",\r\nC,3,4\r\n\r\n');
    expect(shown).toEqual({ header: ["symbol", "entry, price", 'say "x"'], first: ["A,B", "1\n2", ""], rows: 2 });
    expect(read("a,b\r1,2").rows).toBe(1);
    expect(read("a,b").rows).toBe(0);
    expect(read('a,b\n"",""').rows).toBe(1);
  });

  it("knows a file that is empty or not UTF-8", () => {
    expect(readPreview(bytes(" \n "))).toBe("FILE_EMPTY");
    expect(readPreview(new Uint8Array([0x73, 0xff, 0xfe]).buffer)).toBe("NOT_UTF8");
  });

  it.each([["trades", 60], ["equity", 251]] as const)("reads the sample %s.csv", (format, rows) => {
    const shown = read(readFileSync(new URL(`../public/samples/${format}.csv`, import.meta.url), "utf8"));
    expect(shown.rows).toBe(rows);
    expect(formatOf(shown.header)).toBe(format);
    expect(columnIssues(shown.header, format, matched(shown.header, format))).toEqual({});
  });
});

describe("the columns", () => {
  it("finds names whatever their case, spaces and underscores are", () => {
    const header = ["Symbol", "SIDE", "Entry Time", "exittime", "quantity", "Entry_Price", "exit price", "Fees"];
    expect(Object.values(matched(header, "trades"))).toEqual(header);
    expect(formatOf(header)).toBe("trades");
  });

  it("asks for the format when none or both fit", () => {
    expect(formatOf(["Ticker", ...TRADES.slice(1)])).toBeNull();
    expect(formatOf([...TRADES, "date", "equity"])).toBeNull();
    expect(formatOf(["Date", "Equity"])).toBe("equity");
  });

  it("names what is missing, chosen twice, or twice in the file", () => {
    const header = ["symbol", ...TRADES];
    expect(columnIssues(header, "trades", matched(header, "trades"))).toEqual({ symbol: "repeated" });
    const own = matched(TRADES, "trades");
    expect(columnIssues(TRADES, "trades", { ...own, fees: "side", side: "" })).toEqual({ side: "missing" });
    expect(columnIssues(TRADES, "trades", { ...own, fees: "side" })).toEqual({ side: "same", fees: "same" });
  });

  it("does not guess between two that are alike", () => {
    expect(matched(["Date", "date ", "DATE", "equity"], "equity").date).toBe("");
    expect(matched(["Date", "date", "equity"], "equity").date).toBe("date");
  });

  it("needs no net_flow, but cannot leave out a column with exactly this name", () => {
    expect(columnIssues(["date", "equity"], "equity", { date: "date", equity: "equity" })).toEqual({});
    expect([mustUseFlow(["net_flow"]), mustUseFlow(["Net Flow"])]).toEqual([true, false]);
  });

  it("keeps what was chosen for the next file, as far as it is there", () => {
    const before = { ...matched(TRADES, "trades"), symbol: "Ticker" };
    expect(kept(["Ticker", ...TRADES.slice(1)], "trades", before).symbol).toBe("Ticker");
    expect(kept(["Name", ...TRADES.slice(1)], "trades", before).symbol).toBe("");
  });
});

describe("what is typed", () => {
  it.each([
    ["0.05", "5"], ["0.1", "10"], ["0.07", "7"], ["0.29", "29"], ["1.15", "115"], ["0.0001", "0.01"],
    ["5", "500"], ["5.00", "500"], [".5", "50"], ["2.", "200"], ["0", "0"], ["", "0"], ["0.123456", "12.3456"],
    ["5.0001", null], ["5.01", null], ["-1", null], ["1e2", null], ["0,05", null], ["x", null], [".", null],
  ])("sends %s%% as %s bps", (text, bps) => expect(bpsOf(text)).toBe(bps));

  it("is exact for every hundredth of a percent", () => {
    for (let bps = 0; bps <= 500; bps++) {
      expect(bpsOf(`${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}`)).toBe(String(bps));
    }
  });

  it("takes a capital above 0 and a whole number of tries", () => {
    expect(["10,000", "2500.50", " 7 ", "0", "", "-5", "1,00", "x"].map(capitalOf)).toEqual(
      ["10000", "2500.50", "7", null, null, null, null, null],
    );
    expect(["5", "1,200", "007", "0", "1.5", "", "99999999999999999999"].map(triedOf)).toEqual(
      ["5", "1200", "7", null, null, null, null],
    );
  });
});

describe("the numbers", () => {
  it("shows a share without decimals, and never 0% or 100%", () => {
    expect([0.0685, 0.0099, 0.01, 0.99, 0.995].map(shareText)).toEqual([
      { key: "about", share: "7%" }, { key: "less" }, { key: "about", share: "1%" }, { key: "about", share: "99%" }, { key: "more" },
    ]);
  });

  it("shows costs in percent, and a DSR that is too low never as enough", () => {
    expect([42.27, 5, 0.3].map(costText)).toEqual(["0.42%", "0.05%", "0.003%"]);
    expect([10, 0.5].map(exactCostText)).toEqual(["0.10%", "0.005%"]);
    expect([0.7267, 0.9499, 0.95].map(dsrText)).toEqual(["0.73", "0.9499", "0.95"]);
  });

  it("puts the break-even in its place", () => {
    expect(costRows(trades()).map(({ cost }) => cost)).toEqual([5, 10, 12.34, 20]);
    expect(costRows(trades({ profit: [-1, -2] })).every(({ profit }) => profit !== null)).toBe(true);
  });

  it("shows a small fall with the digits that it needs, and no more", () => {
    expect([-0.020634, -0.0004, -0.000049, -0.12].map(fallText)).toEqual(["−2.1%", "−0.04%", "−0.005%", "−12.0%"]);
  });

  it("has no minus before a 0, and no 0 for what is not 0", () => {
    const show = showOf(trades());
    expect([show.signed(0), show.signed(-0), show.signed(-0.2), show.signed(1021.17)]).toEqual(["0", "0", "−0.2", "+1,021"]);
    expect(cleaned("-0.0% -0 -0.5 2026-01-02")).toBe("0.0% 0 −0.5 2026-01-02");
    expect(withDigits("{low, number, ::percent .00}", { low: 0.000004 })).toBe("{low, number, ::percent .0000}");
    expect(withDigits("{dsr, number, ::percent .0}", { dsr: 0.94999, dsr_required: 0.95 })).toBe("{dsr, number, ::percent .000}");
  });

  it("turns the costs of the API into shares, and shows what was typed as it is", () => {
    expect(withShares({ break_even_bps: 42, extra_cost_bps: 0, unit: "days", dsr: 0.7 })).toEqual({
      ...{ break_even_bps: 0.0042, extra_cost_bps: 0, unit: "days", dsr: 0.7 },
    });
    expect(withDigits("{extra_cost_bps, number, ::percent .00}", { extra_cost_bps: 0.0012 })).toBe(
      "{extra_cost_bps, number, ::percent .00####}",
    );
  });

  it("knows a total of exactly 0 and one next to it", () => {
    expect(kindOf(trades({ profit: [5, -5] }))).toBe("zero");
    expect(kindOf(trades({ profit: [5, -5.00000001] }))).toBe("almost");
    expect(kindOf(equity({ cumulative: [0.1, 1e-10] }))).toBe("almost");
  });

  it("cuts a name that is too long", () => {
    expect(symbolText("AAPL")).toBe("AAPL");
    expect(symbolText("x".repeat(9000))).toHaveLength(81);
  });
});

describe("the case of a result", () => {
  it.each([
    ["in", {}], ["above", { band: [-100, 200] }], ["below", { band: [300, 400] }],
    ["loss", { profit: [5, -50] }], ["even", { profit: [5, -5] }],
    ["found", { verdict: "EVIDENCE_FOUND", band: [300, 400] }], ["unknown", { verdict: "INCONCLUSIVE" }],
  ] as const)("%s", (name, options) => expect(caseOf(trades(options as never))).toBe(name));

  it("counts the ends of the band as in it", () => {
    expect(placeOf(trades({ band: [220, 400] }))).toBe("in");
    expect(placeOf(trades({ band: [0, 220] }))).toBe("in");
  });

  it("circles at most three of the best, by profit, and never a loss", () => {
    expect(circled(trades({ profit: [10, 50, 20, 40, 30, 5], best: [1, 2, 3, 4, 5] }))).toEqual([2, 4, 5]);
    expect(circled(trades({ profit: [-1, 4, -2], best: [2, 1, 3] }))).toEqual([2]);
    expect(circled(equity())).toEqual([]);
  });
});

describe("the charts", () => {
  it("ends at the total, and puts a day at its last trade", () => {
    const chart = chartOf(trades());
    expect(chart.line).toEqual([0, 100, 60, 140, 200, 170, 220]);
    expect(chart.band.map(({ at }) => at)).toEqual([0, 2, 4, 6]);
    expect(chart.worst).toEqual({ from: 2, to: 4 });
  });

  it("starts the worst period at the start, or has none", () => {
    const worst = { start_date: null, start_trade: null, end_date: "2026-01-02", end_trade: 4 };
    expect(chartOf(trades({ worst })).worst).toEqual({ from: 0, to: 4 });
    expect(chartOf(trades({ worst: null })).worst).toBeNull();
    expect(chartOf(equity()).worst).toEqual({ from: 1, to: 2 });
  });

  it.each([1, 60, 5000])("draws %i trades with bars that can be seen", (count) => {
    const profit = Array.from({ length: count }, (_, at) => (at % 3 === 0 ? -2 : 1.5));
    const chart = chartOf(trades({ profit }));
    expect(chart.line).toHaveLength(count + 1);
    for (const width of [230, 670]) {
      const per = perBar(count, width);
      const bars = barsOf(profit, per);
      expect(width / (count / per)).toBeGreaterThanOrEqual(count === 1 ? 0 : NARROWEST - 0.01);
      const all = bars.reduce((sum, { gain, loss }) => sum + gain + loss, 0);
      expect(all).toBeCloseTo(profit.reduce((sum, one) => sum + one, 0));
      expect(barsPath(bars, "gain", count, barScale(bars))).not.toMatch(/NaN|Infinity/);
    }
  });

  it("puts labels inside of the chart and never over each other", () => {
    const size = { width: 300, height: 200 };
    const line = alongLine(chartOf(trades()), size);
    for (const points of [[0, 2, 4], [150, 151, 152], [296, 298, 300]]) {
      const boxes = labelBoxes(points.map((x) => ({ x, y: 100, text: "+1,234" })), line, [], size);
      boxes.forEach((box, at) => {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width).toBeLessThanOrEqual(300);
        boxes.slice(at + 1).forEach((other) =>
          expect(
            box.left + box.width <= other.left || other.left + other.width <= box.left ||
              box.top + box.height <= other.top || other.top + other.height <= box.top,
          ).toBe(true),
        );
      });
    }
  });

  describe("the labels of the sample file", () => {
    const chart = chartOf(sample);
    const apart = (one: Box, other: Box) =>
      one.left + one.width <= other.left || other.left + other.width <= one.left ||
      one.top + one.height <= other.top || other.top + other.height <= one.top;
    const holds = (box: Box) => (point: { x: number; y: number }) =>
      point.x > box.left && point.x < box.left + box.width && point.y > box.top && point.y < box.top + box.height;

    it("is the answer to the file that a visitor can download", () => {
      const rows = readFileSync(new URL("../public/samples/trades.csv", import.meta.url), "utf8").trim().split("\n").slice(1);
      const profit = rows.map((row) => {
        const [, side, , , quantity, entry, exit, fees] = row.split(",") as string[];
        const way = side === "long" || side === "buy" ? 1 : -1;
        return way * (Number(exit) - Number(entry)) * Number(quantity) - Number(fees);
      });
      const sorted = (values: number[]) => values.map((one) => one.toFixed(4)).sort();
      expect(sorted(sample.trades!.profit)).toEqual(sorted(profit));
      expect(circled(sample).map((number) => showOf(sample).signed(sample.trades!.profit[number - 1]!))).toEqual(
        ["+130", "+117", "+124"],
      );
    });

    // The widths of the chart from a window of 768 px to one of 1920 px.
    it.each([560, 640, 674, 720, 834, 900])("cover neither the profit nor the middle of luck, %i px wide", (width) => {
      const size = { width, height: 288 };
      const points = circled(sample).map((number) => ({
        x: (width * number) / chart.count,
        y: (size.height * chart.scale.of(chart.line[number]!)) / 100,
        text: showOf(sample).signed(sample.trades!.profit[number - 1]!),
      }));
      const [line, middle] = [alongLine(chart, size), alongMiddle(chart, size)];
      const boxes = labelBoxes(points, line, middle, size);
      boxes.forEach((box, at) => {
        expect(line.filter(holds(box))).toEqual([]);
        expect(middle.filter(holds(box))).toEqual([]);
        expect(points.filter(holds(box))).toEqual([]);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width).toBeLessThanOrEqual(width);
        expect(box.top + box.height).toBeLessThanOrEqual(size.height);
        boxes.slice(at + 1).forEach((other) => expect(apart(box, other)).toBe(true));
      });
    });

    it("rather cover the middle of luck than the profit", () => {
      const size = { width: 300, height: 100 };
      const across = (y: number) => Array.from({ length: 76 }, (_, at) => ({ x: at * 4, y }));
      const line = [5, 15, 25, 35, 45, 55].flatMap(across);
      const middle = [75, 85, 95].flatMap(across);
      const [box] = labelBoxes([{ x: 150, y: 50, text: "+130" }], line, middle, size);
      expect(line.filter(holds(box!))).toEqual([]);
      expect(middle.filter(holds(box!))).not.toEqual([]);
    });
  });
});
