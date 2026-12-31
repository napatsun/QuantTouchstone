"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { apart, ticks } from "../../lib/audit/charts";
import {
  alongLine,
  alongMiddle,
  areaPath,
  barScale,
  barsOf,
  barsPath,
  type Chart,
  chartOf,
  labelBoxes,
  linePath,
  middlePath,
  perBar,
} from "../../lib/check/chart";
import { circled, fallText, kindOf, type Show, showOf, symbolText, unitOf } from "../../lib/check/result";
import type { Result } from "../../lib/check/store";
import { formatDate, formatNumber } from "../../lib/format";
import { LINK } from "../backtest/parts";
import { shortName } from "./pick";

const LINES = 6;
const FEW_LINES = 3; // on a phone
/** Of the height of the chart: two labels of two lines each do not touch. */
const LABEL_GAP = 18;
const LETTER = 8.5; // px, a little more than a digit
const PAGE = 100; // rows of the table

type Size = { width: number; height: number };
/** The size on the screen, for what cannot be in percent. */
function useSize(element: RefObject<HTMLElement | null>, start: Size): Size {
  const [size, setSize] = useState(start);
  useEffect(() => {
    const found = element.current;
    if (found === null || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (found.clientWidth > 0) {
        setSize({ width: found.clientWidth, height: found.clientHeight });
      }
    });
    observer.observe(found);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

/** The values on the axis: as short as they are exact, and 1.5M for a long one. */
function tickTexts(values: number[], isPercent: boolean): string[] {
  const shown = values.map((value) => Number((isPercent ? value * 100 : value).toFixed(8)));
  const isLong = shown.some((value) => Math.abs(value) >= 100_000);
  const digits = Math.max(0, ...shown.map((value) => String(value).split(".")[1]?.length ?? 0));
  return shown.map((value, at) =>
    isLong
      ? formatNumber(value, 0, {
          signDisplay: "exceptZero",
          notation: "compact",
          maximumSignificantDigits: 4,
          minimumFractionDigits: undefined,
          maximumFractionDigits: undefined,
        }) + (isPercent ? "%" : "")
      : formatNumber(isPercent ? values[at]! : value, digits, {
          signDisplay: "exceptZero",
          style: isPercent ? "percent" : "decimal",
        }),
  );
}

const left = (at: number, count: number) => `${(100 * at) / Math.max(1, count)}%`;

/** Everything that stays while one points at the chart. */
const Drawing = memo(function Drawing(props: {
  chart: Chart;
  circles: number[];
  profit: number[];
  show: Show;
  isPercent: boolean;
  size: Size;
}) {
  const { chart, circles, profit, show, isPercent, size } = props;
  const { scale, count, line, band, worst } = chart;
  const grid = (most: number, className: string) => {
    const values = ticks(scale.low, scale.high, most);
    const texts = tickTexts(values, isPercent);
    return values.map((value, at) => (
      <span
        key={value}
        className={`absolute inset-x-0 border-t ${value === 0 ? "border-line" : "border-line-soft"} ${className}`}
        style={{ top: `${scale.of(value)}%` }}
      >
        <span className="absolute right-full mr-2 -translate-y-1/2 text-sm whitespace-nowrap text-muted">
          {texts[at]}
        </span>
      </span>
    ));
  };
  const points = circles.map((number) => ({
    number,
    x: (size.width * number) / count,
    y: (size.height * scale.of(line[number]!)) / 100,
    text: show.signed(profit[number - 1]!),
  }));
  const boxes = labelBoxes(points, alongLine(chart, size), alongMiddle(chart, size), size);
  return (
    <>
      {grid(LINES, "phone:hidden")}
      {grid(FEW_LINES, "wide:hidden")}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
        fill="none"
        strokeLinejoin="round"
      >
        {band.length > 1 && (
          <>
            <path data-band="90" d={areaPath(chart, "p5", "p95")} className="fill-random-90" />
            <path data-band="50" d={areaPath(chart, "p25", "p75")} className="fill-random-50" />
            <path
              d={middlePath(chart)}
              className="stroke-random"
              strokeWidth={1.4}
              strokeOpacity={0.6}
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {worst !== null && (
        <span
          data-worst={`${worst.from}-${worst.to}`}
          className="absolute inset-y-0 min-w-0.5 bg-text opacity-10"
          style={{ left: left(worst.from, count), width: left(worst.to - worst.from, count) }}
        />
      )}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
        fill="none"
        strokeLinejoin="round"
      >
        <path
          data-line
          d={linePath(chart)}
          className="stroke-strategy"
          strokeWidth={2.4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {points.map(({ number, text }, at) => (
        <span key={number}>
          <span
            data-circle={number}
            className="absolute size-2.5 -translate-1/2 rounded-full border-2 border-strategy bg-bg"
            style={{ left: left(number, count), top: `${scale.of(line[number]!)}%` }}
          />
          <span
            data-label={number}
            className="absolute text-center text-sm leading-5 font-bold whitespace-nowrap phone:hidden"
            style={boxes[at]}
          >
            {text}
          </span>
        </span>
      ))}
    </>
  );
});

/** Profits up and losses down. The best trades are darker, as long as each trade has its bar. */
const Bars = memo(function Bars({ profit, circles, per }: { profit: number[]; circles: number[]; per: number }) {
  const bars = barsOf(profit, per);
  const scale = barScale(bars);
  const count = profit.length;
  const best = per === 1 ? bars.filter((_, at) => circles.includes(at + 1)) : [];
  return (
    <>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
        <path d={barsPath(bars, "gain", count, scale)} className="fill-gain" opacity={best.length > 0 ? 0.6 : 1} />
        <path d={barsPath(best, "gain", count, scale)} className="fill-gain" />
        <path d={barsPath(bars, "loss", count, scale)} className="fill-loss" />
      </svg>
      <span className="absolute inset-x-0 border-t border-muted" style={{ top: `${scale.of(0)}%` }}>
        <span className="absolute right-full mr-2 -translate-y-1/2 text-sm text-muted">0</span>
      </span>
    </>
  );
});

function RowsTable({ result, chart, show }: { result: Result; chart: Chart; show: Show }) {
  const t = useTranslations("check.result.chart");
  const language = useLocale();
  const [page, setPage] = useState(0);
  const { trades, days } = result;
  const { count } = chart;
  const bands = useMemo(() => new Map(chart.band.map((point) => [point.at, point])), [chart]);
  const from = page * PAGE;
  const to = Math.min(count, from + PAGE);
  const heads = trades === null ? (["date", "sum", "band"] as const) : (["number", "symbol", "closed", "profit", "sum", "band"] as const);
  const used = heads.filter((head) => head !== "band" || bands.size > 0);
  const cell = (head: (typeof used)[number], at: number): string => {
    const point = bands.get(at);
    switch (head) {
      case "number":
        return formatNumber(at, 0);
      case "symbol":
        return symbolText(trades!.symbol[at - 1]!);
      case "closed":
        return formatDate(trades!.closed_on[at - 1]!, language);
      case "date":
        return formatDate(days.date[at - 1]!, language);
      case "profit":
        return show.signed(trades!.profit[at - 1]!);
      case "sum":
        return show.signed(chart.line[at]!);
      case "band":
        return point === undefined ? "" : t("table.range", { low: show.signed(point.p5), high: show.signed(point.p95) });
    }
  };
  const isText = (head: string) => ["number", "symbol", "closed", "date"].includes(head);
  const turn = (text: string, by: number, isOff: boolean) => (
    <button type="button" aria-disabled={isOff || undefined} className={`${LINK} aria-disabled:text-muted aria-disabled:no-underline`} onClick={() => isOff || setPage(page + by)}>
      {text}
    </button>
  );
  return (
    <>
      <div
        tabIndex={0}
        role="region"
        aria-label={t("to_table")}
        className="max-h-100 overflow-auto rounded-field border border-line px-3"
      >
        <table className="w-full">
          <thead className="sticky top-0 bg-bg phone:bg-surface">
            <tr className="text-sm text-muted">
              {used.map((head) => (
                <th key={head} scope="col" className={`py-1.5 pr-3 font-normal whitespace-nowrap last:pr-0 ${isText(head) ? "text-left" : "text-right"}`}>
                  {t(`table.${head}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: to - from }, (_, row) => from + row + 1).map((at) => (
              <tr key={at} className="border-t border-line-soft">
                {used.map((head) => (
                  <td
                    key={head}
                    className={`py-1 pr-3 last:pr-0 ${head === "symbol" ? "min-w-20 wrap-anywhere" : "whitespace-nowrap"} ${isText(head) ? "" : "text-right font-figures"}`}
                  >
                    {cell(head, at)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {count > PAGE && (
        <div className="mt-2 flex items-center justify-between gap-4">
          {turn(t("table.before"), -1, page === 0)}
          <span role="status" className="text-sm text-muted">
            {t("table.rows", { from: from + 1, to, count })}
          </span>
          {turn(t("table.next"), 1, to === count)}
        </div>
      )}
    </>
  );
}

/** The total after each trade or day over the band of luck. One can point at it or use the keys. */
export function ResultChart({ result, name }: { result: Result; name: string }) {
  const t = useTranslations("check.result.chart");
  const language = useLocale();
  const [point, setPoint] = useState<number | null>(null);
  const [isTable, setIsTable] = useState(false);
  const all = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box, { width: 640, height: 290 });
  const chart = useMemo(() => chartOf(result), [result]);
  const show = useMemo(() => showOf(result), [result]);
  const circles = useMemo(() => circled(result), [result]);
  const bands = useMemo(() => new Map(chart.band.map((one) => [one.at, one])), [chart]);
  const { trades, days, drawdown, concentration } = result;
  const unit = unitOf(result);
  const isPercent = trades === null;
  const { count, line, scale, worst } = chart;

  // A finger leaves the value there until it is somewhere else.
  const isHeld = point !== null;
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const leave = ({ target }: Event) => all.current?.contains(target as Node) || setPoint(null);
    document.addEventListener("pointerdown", leave);
    return () => document.removeEventListener("pointerdown", leave);
  }, [isHeld]);

  const within = (at: number) => Math.min(count, Math.max(1, at));
  const share = (event: PointerEvent<HTMLElement>) => {
    const { left: start, width } = event.currentTarget.getBoundingClientRect();
    return (count * (event.clientX - start)) / Math.max(1, width);
  };
  const leave = {
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        setPoint(null);
      }
    },
    onPointerCancel: () => setPoint(null), // the finger scrolls the page
  };
  const onLine = (event: PointerEvent<HTMLElement>) => setPoint(within(Math.round(share(event))));
  const onBars = (event: PointerEvent<HTMLElement>) => setPoint(within(Math.floor(share(event)) + 1));
  function move(event: KeyboardEvent) {
    const from = point ?? count;
    if (event.key === "Escape") {
      setPoint(null);
      return;
    }
    const next = {
      ...{ ArrowRight: from + 1, ArrowUp: from + 1, ArrowLeft: from - 1, ArrowDown: from - 1 },
      ...{ PageUp: from + 20, PageDown: from - 20, Home: 1, End: count },
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setPoint(within(next));
    }
  }

  /** The parts of what one points at, in the order in which they are read. */
  const partsAt = (at: number): string[] => {
    const luck = bands.get(at);
    const sum = t("sum", { value: show.signed(line[at]!) });
    const range =
      luck === undefined ? [] : [t("band", { low: show.signed(luck.p5), high: show.signed(luck.p95) })];
    return trades === null
      ? [formatDate(days.date[at - 1]!, language), sum, ...range]
      : [
          t("trade", { number: at }),
          symbolText(trades.symbol[at - 1]!),
          t("closed", { date: formatDate(trades.closed_on[at - 1]!, language) }),
          t("own", { value: show.signed(trades.profit[at - 1]!) }),
          sum,
          ...range,
        ];
  };

  const total = show.signed(concentration.total);
  const middle = chart.band.at(-1);
  const [totalAt, middleAt] =
    middle === undefined
      ? [scale.of(line[count]!), 0]
      : apart(scale.of(line[count]!), scale.of(middle.p50), LABEL_GAP);
  const axis = Math.max(
    ...[LINES, FEW_LINES].flatMap((most) =>
      tickTexts(ticks(scale.low, scale.high, most), isPercent).map((text) => text.length),
    ),
  );
  const margins = {
    "--axis": `${Math.ceil(axis * LETTER + 10)}px`,
    "--ends": `${Math.max(112, Math.ceil(total.length * 11 + 16))}px`,
  } as React.CSSProperties;
  const inner = "ml-(--axis) wide:mr-(--ends)";

  const profit = trades?.profit ?? [];
  const per = perBar(profit.length, size.width);
  const even = profit.filter((one) => one === 0).length;
  const toggle = (
    <button
      type="button"
      aria-pressed={isTable}
      className={`${LINK} shrink-0`}
      onClick={() => setIsTable(!isTable)}
    >
      {t(isTable ? "to_chart" : "to_table")}
    </button>
  );
  const legend = (className: string) =>
    middle !== undefined && (
      <p className={`flex flex-wrap items-center gap-x-3 text-sm text-muted ${className}`}>
        {t("luck")}
        <span className="flex items-center gap-1.5">
          <span className="size-3 bg-random-50" /> 50%
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-3 bg-random-90" /> 90%
        </span>
      </p>
    );
  const shownParts = point === null ? null : partsAt(point);
  const ends = (first: string, last: string) => (
    <div aria-hidden className={`mt-1.5 flex justify-between gap-4 text-sm text-muted ${inner}`}>
      <span>{first}</span>
      {count > 1 && <span>{last}</span>}
    </div>
  );
  return (
    <div style={margins}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="min-w-0">
          <span className="font-bold wrap-anywhere">
            {t(isPercent ? "percent" : "money")} {shortName(name)}
          </span>{" "}
          {circles.length > 0 && (
            <span className="text-muted phone:block phone:text-sm">{t("circles", { count: circles.length })}</span>
          )}
        </h2>
        {toggle}
      </div>
      {isTable ? (
        <div className="mt-3">
          <RowsTable result={result} chart={chart} show={show} />
        </div>
      ) : (
        <div ref={all}>
          <div className="mt-1 flex min-h-[2lh] flex-wrap items-start justify-between gap-x-6 text-sm text-muted">
            <p data-readout className="flex min-w-0 flex-wrap gap-x-2">
              {shownParts === null
                ? t("hint", { unit })
                : shownParts.map((part, at) => (
                    <span key={at} className={trades !== null && at === 1 ? "max-w-40 truncate" : "whitespace-nowrap"}>
                      {part}
                    </span>
                  ))}
            </p>
            {legend("phone:hidden")}
          </div>
          <div className={`relative mt-3 h-60 wide:h-72 ${inner}`}>
            <div
              ref={box}
              role="slider"
              tabIndex={0}
              aria-label={t("about", { unit })}
              aria-valuemin={1}
              aria-valuemax={count}
              aria-valuenow={point ?? count}
              aria-valuetext={partsAt(point ?? count).join(" ")}
              onPointerDown={onLine}
              onPointerMove={onLine}
              {...leave}
              onFocus={() => setPoint(point ?? count)}
              onBlur={() => setPoint(null)}
              onKeyDown={move}
              className="relative h-full touch-pan-y"
            >
              <span aria-hidden className="absolute inset-0">
                <Drawing {...{ chart, circles, profit, show, isPercent, size }} />
                {point !== null && (
                  <>
                    <span
                      className="absolute inset-y-0 border-l border-muted"
                      style={{ left: left(point, count) }}
                    />
                    <span
                      className="absolute size-2.25 -translate-1/2 rounded-full bg-strategy"
                      style={{ left: left(point, count), top: `${scale.of(line[point]!)}%` }}
                    />
                  </>
                )}
              </span>
            </div>
            <div aria-hidden className="phone:hidden">
              <span
                className="absolute left-full ml-2.5 -translate-y-1/2 leading-tight whitespace-nowrap"
                style={{ top: `${totalAt}%` }}
              >
                <span className="block text-sm text-muted">{t("total", { kind: kindOf(result) })}</span>
                <span className="block text-lead font-bold">{total}</span>
              </span>
              {middle !== undefined && (
                <span
                  className="absolute left-full ml-2.5 -translate-y-1/2 text-sm leading-tight whitespace-nowrap text-random"
                  style={{ top: `${middleAt}%` }}
                >
                  <span className="block">{t("middle")}</span>
                  <span className="block font-bold">{show.signed(middle.p50)}</span>
                </span>
              )}
            </div>
          </div>
          {worst !== null && drawdown.actual !== 0 && (
            <div aria-hidden className={`relative mt-1 h-6 text-sm text-muted ${inner}`}>
              <span
                data-fall
                className="absolute -translate-x-1/2 whitespace-nowrap"
                style={{ left: `clamp(56px, ${left((worst.from + worst.to) / 2, count)}, calc(100% - 56px))` }}
              >
                {t("worst", { value: fallText(drawdown.actual) })}
              </span>
            </div>
          )}
          {isPercent && ends(formatDate(days.date[0]!, language), formatDate(days.date.at(-1)!, language))}
          {legend("mt-2 wide:hidden")}
          {!isPercent && (
            <>
              <h3 className="mt-5">
                <span className="font-bold">
                  <span className="phone:hidden">{t("single")}</span>
                  <span className="wide:hidden">{t("single_short")}</span>
                </span>{" "}
                <span className="text-muted">
                  {t("counts", {
                    wins: profit.filter((one) => one > 0).length,
                    losses: profit.filter((one) => one < 0).length,
                  })}
                  {even > 0 && ` ${t("even_trades", { count: even })}`}
                </span>
              </h3>
              {per > 1 && <p className="text-sm text-muted">{t("grouped", { count: per })}</p>}
              <div
                aria-hidden
                data-bars={per}
                onPointerDown={onBars}
                onPointerMove={onBars}
                {...leave}
                className={`relative mt-2 h-24 touch-pan-y ${inner}`}
              >
                <Bars profit={profit} circles={circles} per={per} />
                {point !== null && (
                  <span
                    className="absolute inset-y-0 border-l border-muted"
                    style={{ left: left(point - 0.5, count) }}
                  />
                )}
              </div>
              {ends(t("first", { unit }), t("last", { unit, count }))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
