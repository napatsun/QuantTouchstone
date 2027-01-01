"use client";

import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { components } from "../../lib/api/schema";
import { formatDate, formatMonth, formatNumber, formatPrice } from "../../lib/format";
import {
  across,
  areaPath,
  type Close,
  FAR_LABEL,
  labelPlace,
  linePath,
  nearestLine,
  nextLine,
  outside,
  phoneScale,
  pointOf,
  priceScale,
  priceTicks,
  type Scale,
  spread,
  targetPlace,
} from "../../lib/simulation/scale";
import type { Model, Result } from "../../lib/simulation/settings";
import { HINT } from "../backtest/parts";

export type Lines = components["schemas"]["PathsShown"];
type Fan = Result["gbm"]["fan"];
type Share = keyof Fan;
const LABELS = [
  ["p95", "high90"],
  ["p75", "high50"],
  ["p50", "median"],
  ["p25", "low50"],
  ["p5", "low90"],
] as const;

/** In percent of the height: 400 px, and 160 px on a phone. */
const TICK_GAP = { wide: 8.5, phone: 15 };
const LABEL_GAP = 5.5;
const COLORS = 10;
const colorOf = (line: number) => `--path-${(line % COLORS) + 1}`;

/** As short as they are exact. */
function tickTexts(ticks: number[]): string[] {
  const digits = Math.max(0, ...ticks.map((tick) => String(tick).split(".")[1]?.length ?? 0));
  const isLong = ticks.some((tick) => tick >= 1_000_000);
  return ticks.map((tick) =>
    isLong
      ? formatNumber(tick, 0, { notation: "compact", maximumFractionDigits: 2 })
      : formatNumber(tick, digits),
  );
}

/** The lines are too many for an SVG. Those that touch the target lie over the grey ones. */
function AllLines({ lines, scale, from }: { lines: Lines; scale: Scale; from: (day: number) => number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme(); // the grey is another one in the dark
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) {
      return;
    }
    function draw() {
      if (!element || !context) {
        return;
      }
      const style = getComputedStyle(element);
      const { clientWidth: width, clientHeight: tall } = element;
      const sharpness = Math.min(2, devicePixelRatio || 1);
      element.width = width * sharpness;
      element.height = tall * sharpness;
      context.scale(sharpness, sharpness);
      const places = lines.days.map((day) => (from(day) / 100) * width);
      const one = (line: number[], color: string, opacity: number) => {
        context.globalAlpha = opacity;
        context.strokeStyle = style.getPropertyValue(color);
        context.beginPath();
        line.forEach((price, at) => context.lineTo(places[at] ?? 0, (scale.of(price) / 100) * tall));
        context.stroke();
      };
      lines.prices.forEach((line, at) => lines.touched?.[at] || one(line, "--untouched", 0.4));
      lines.prices.forEach((line, at) => lines.touched?.[at] && one(line, colorOf(at), 0.6));
    }
    const observer = new ResizeObserver(draw); // it also calls at the start
    observer.observe(element);
    return () => observer.disconnect();
  }, [lines, scale, from, resolvedTheme]);
  return <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />;
}

const Curve = (props: { d: string; className: string; width: number; opacity?: number; name?: string }) => (
  <path
    d={props.d}
    data-curve={props.name}
    fill="none"
    strokeWidth={props.width}
    strokeOpacity={props.opacity}
    strokeLinejoin="round"
    vectorEffect="non-scaling-stroke"
    className={props.className}
  />
);

/** Everything that stays while one points at the chart. */
const Drawing = memo(function Drawing(props: {
  fan: Fan;
  samples: Lines | null;
  lines: Lines | null;
  past: Close[];
  scale: Scale;
  from: (day: number) => number;
  isPhone: boolean;
}) {
  const { fan, samples, lines, past, scale, from, isPhone } = props;
  const along = (share: Share) =>
    fan[share].map((price, day): [number, number] => [from(day), scale.of(price)]);
  const middle = linePath(along("p50"));
  return (
    <>
      {lines !== null && <AllLines lines={lines} scale={scale} from={from} />}
      <svg
        aria-hidden
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-hidden"
      >
        {lines === null && (
          <>
            <path data-band="90" d={areaPath(along("p95"), along("p5"))} className="fill-random-90" />
            <path data-band="50" d={areaPath(along("p75"), along("p25"))} className="fill-random-50" />
            {!isPhone &&
              samples?.prices.map((line, at) => (
                <Curve
                  key={at}
                  name="sample"
                  d={linePath(line.map((price, point) => [from(samples.days[point] ?? 0), scale.of(price)]))}
                  className="stroke-random"
                  width={1.2}
                  opacity={0.6}
                />
              ))}
          </>
        )}
        {lines !== null && <Curve d={middle} className="stroke-bg" width={6} />}
        <Curve name="median" d={middle} className="stroke-random" width={2} />
        {past.length > 0 && (
          <Curve
            name="past"
            d={linePath(past.map(({ close }, at) => [from(at - past.length + 1), scale.of(close)]))}
            className="stroke-strategy"
            width={2.6}
          />
        )}
      </svg>
    </>
  );
});

const Dot = ({ x, y, className }: { x: number; y: number; className: string }) => (
  <span
    className={`pointer-events-none absolute size-2.5 -translate-1/2 rounded-full ${className}`}
    style={{ left: `${x}%`, top: `${y}%` }}
  />
);

/** What one day says, for the box at the pointer, for a screen reader and for the top of a phone. */
export type Reading = { title: string; rows: [name: string, value: string][] };

export function useReading(result: Result, model: Model, past: Close[]) {
  const t = useTranslations("simulation.chart");
  const language = useLocale();
  const { fan } = result[model];
  return (day: number): Reading => {
    if (day <= 0) {
      const one = past[past.length - 1 + day];
      return {
        title: formatDate(one?.date ?? result.last_day, language),
        rows: [[t("close"), formatPrice(one?.close ?? result.start_price)]],
      };
    }
    const price = (share: Share) => formatPrice(fan[share][day] ?? NaN);
    return {
      title: t("day", { day }),
      rows: [
        [t("median"), price("p50")],
        [t("share50"), t("range", { low: price("p25"), high: price("p75") })],
        [t("share90"), t("range", { low: price("p5"), high: price("p95") })],
      ],
    };
  };
}

export function Chart(props: {
  symbol: string;
  result: Result;
  model: Model;
  /** All lines instead of the bands. */
  lines: Lines | null;
  past: Close[];
  /** How many days of trading a year has, as the API counts them. */
  yearDays: number;
  isPhone: boolean;
  /** Where somebody points, or null. Days before the start are below 0. */
  point: number | null;
  setPoint: (point: number | null) => void;
}) {
  const { symbol, result, model, lines, past, yearDays, isPhone, point, setPoint } = props;
  const t = useTranslations("simulation.chart");
  const language = useLocale();
  const readingOf = useReading(result, model, past);
  const [chosen, setChosen] = useState(0);
  const { horizon_days: horizon, target_price: target } = result;
  const { fan, sample_paths: samples } = result[model];
  const before = Math.max(0, past.length - 1);
  const firstDay = 0 - before;

  const scale = useMemo(
    () => {
      const about = {
        start: result.start_price,
        volatility: result.volatility,
        years: result.horizon_days / yearDays,
        inside: [
          ...past.map(({ close }) => close),
          ...[result.gbm, result.bootstrap].flatMap(({ fan: { p5, p95 } }) => [...p5, ...p95]),
        ],
      };
      return isPhone ? phoneScale({ ...about, target: result.target_price }) : priceScale(about);
    },
    [result, past, yearDays, isPhone],
  );
  const from = useMemo(() => (day: number) => across(day, before, horizon), [before, horizon]);

  // A finger leaves the value there, and a phone does not always say that the focus is lost.
  const slider = useRef<HTMLDivElement>(null);
  const isHeld = isPhone && point !== null;
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const leave = ({ target }: Event) => slider.current?.contains(target as Node) || setPoint(null);
    document.addEventListener("pointerdown", leave);
    return () => document.removeEventListener("pointerdown", leave);
  }, [isHeld, setPoint]);

  const line = Math.min(chosen, (lines?.prices.length ?? 1) - 1);
  const ownLine = lines?.prices[line];
  const at = point ?? horizon;
  const isOnLine = lines !== null && ownLine !== undefined && at > 0;
  const linePoint = isOnLine ? pointOf(lines.days, at) : 0;
  function reading(): Reading {
    if (!isOnLine) {
      return readingOf(at);
    }
    const isTouched = lines.touched?.[line];
    return {
      title: t("line", { number: line + 1 }),
      rows: [
        [t("day", { day: lines.days[linePoint] ?? 0 }), formatPrice(ownLine[linePoint] ?? NaN)],
        [t("end"), formatPrice(ownLine.at(-1) ?? NaN)],
        ...(isTouched === undefined
          ? []
          : ([[t(isTouched ? "touched" : "not_touched"), ""]] as [string, string][])),
      ],
    };
  }

  const inside = (day: number) => Math.min(horizon, Math.max(firstDay, day));
  function follow(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const next = inside(Math.round(((event.clientX - box.left) / box.width) * (before + horizon)) - before);
    setPoint(next);
    if (lines !== null && next > 0) {
      const height = ((event.clientY - box.top) / box.height) * 100;
      setChosen(nearestLine(lines.prices, pointOf(lines.days, next), height, scale));
    }
  }
  function move(event: KeyboardEvent) {
    const isUpOrDown = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (event.key === "Escape") {
      setPoint(null);
      return;
    }
    if (isUpOrDown && lines !== null) {
      event.preventDefault();
      const day = Math.max(1, at);
      setPoint(day);
      setChosen(nextLine(lines.prices, pointOf(lines.days, day), line, event.key === "ArrowUp"));
      return;
    }
    const next = {
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      PageUp: at + 10,
      PageDown: at - 10,
      Home: firstDay,
      End: horizon,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setPoint(inside(next));
    }
  }

  const place = target === null ? null : targetPlace(scale, target);
  const label = useRef<HTMLSpanElement>(null);
  const [labelWidth, setLabelWidth] = useState(0);
  const hasPhoneLabel = isPhone && place !== null;
  useEffect(() => {
    const [box, text] = [slider.current, label.current];
    if (!hasPhoneLabel || !box || !text) {
      return;
    }
    const observer = new ResizeObserver(() => setLabelWidth(text.offsetWidth / Math.max(1, box.clientWidth)));
    observer.observe(box);
    observer.observe(text);
    return () => observer.disconnect();
  }, [hasPhoneLabel]);

  // The label of a target that is out of sight can be as wide as the chart and its numbers.
  const room = [
    place?.isOutside === "above" ? 100 * FAR_LABEL : 1,
    place?.isOutside === "below" ? 100 * (1 - FAR_LABEL) : 99,
  ] as const;
  const ticks = isPhone ? priceTicks(scale, TICK_GAP.phone, room) : priceTicks(scale, TICK_GAP.wide);
  const texts = tickTexts(ticks);
  const gutter = `${Math.max(...texts.map((text) => text.length), 2) + 1.5}ch`;
  const labels = LABELS.filter(([share]) => lines === null || share === "p50");
  const values = labels.map(([share]) => fan[share][horizon] ?? NaN);
  const places = spread(
    values.map((value) => scale.of(value)),
    LABEL_GAP,
  );
  const valueTexts = values.map(formatPrice);
  const ends = `calc(5.75rem + ${Math.max(...valueTexts.map((text) => text.length))}ch)`;
  const start = from(0);
  const labelAt =
    place !== null && isPhone
      ? labelPlace({ at: place.at, width: labelWidth, past: past.map(({ close }) => scale.of(close)), start })
      : { isBelow: place !== null && place.at < 9, isLeft: false };
  const now = reading();
  const left = from(isOnLine ? (lines.days[linePoint] ?? 0) : at);
  const targetText = target === null ? "" : formatPrice(target);

  return (
    <div style={isPhone ? { paddingRight: gutter } : { paddingLeft: gutter, paddingRight: ends }}>
      <div
        ref={slider}
        role="slider"
        tabIndex={0}
        aria-label={lines === null ? t("about", { symbol, days: horizon }) : t("about_lines", { symbol })}
        aria-valuemin={firstDay}
        aria-valuemax={horizon}
        aria-valuenow={at}
        aria-valuetext={[now.title, ...now.rows.map((row) => row.filter(Boolean).join(" "))].join(", ")}
        onPointerDown={follow}
        onPointerMove={follow}
        onPointerLeave={(event) => event.pointerType === "mouse" && setPoint(null)}
        // The finger scrolls the page and did not mean the chart.
        onPointerCancel={() => setPoint(null)}
        onFocus={() => setPoint(point ?? horizon)}
        onBlur={() => setPoint(null)}
        onKeyDown={move}
        className="relative h-40 touch-pan-y md:h-100"
      >
        {ticks.map((tick, order) => (
          <span
            key={tick}
            aria-hidden
            data-tick={tick}
            className="absolute inset-x-0 border-t border-line-soft"
            style={{ top: `${scale.of(tick)}%` }}
          >
            <span
              className={`absolute -translate-y-1/2 text-sm whitespace-nowrap text-muted ${isPhone ? "left-full ml-2" : "right-full mr-2.5"}`}
            >
              {texts[order]}
            </span>
          </span>
        ))}
        <Drawing {...{ fan, samples, lines, past, scale, from, isPhone }} />
        <Dot x={start} y={scale.of(result.start_price)} className="bg-strategy" />
        {place !== null && (
          <>
            {place.isOutside === null && (
              <span
                aria-hidden
                data-target
                className="absolute right-0 border-t-2 border-dashed border-text"
                style={{ top: `${place.at}%`, left: isPhone ? 0 : `${start}%` }}
              />
            )}
            <span
              ref={label}
              data-target-label
              className={`pointer-events-none absolute rounded-control text-sm font-bold whitespace-nowrap ${isPhone ? "bg-surface/75" : "bg-bg/75 px-1"} ${labelAt.isBelow ? "mt-1" : "-mt-1 -translate-y-full"}`}
              style={{
                top: `${place.at}%`,
                ...(labelAt.isLeft ? { left: 0 } : isPhone ? { right: 0 } : { left: `calc(${start}% + 0.25rem)` }),
              }}
            >
              {t(place.isOutside === null ? "target" : `target_${place.isOutside}`, { target: targetText })}
            </span>
          </>
        )}
        {!isPhone &&
          labels.map(([share, name], order) => (
            <span
              key={share}
              data-end={share}
              className="absolute left-full ml-2.5 flex -translate-y-1/2 justify-between text-sm whitespace-nowrap"
              style={{ top: `${places[order]}%`, width: `calc(${ends} - 0.625rem)` }}
            >
              <span className="text-muted">{t(name)}</span>
              <span className="font-bold">{valueTexts[order]}</span>
            </span>
          ))}
        {point !== null && (
          <>
            {isOnLine && (
              <svg
                aria-hidden
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 size-full overflow-hidden"
              >
                {(["edge", "line"] as const).map((part) => (
                  <path
                    key={part}
                    data-chosen={part}
                    d={linePath(ownLine.map((price, one) => [from(lines.days[one] ?? 0), scale.of(price)]))}
                    fill="none"
                    className={part === "edge" ? "stroke-bg" : ""}
                    stroke={
                      part === "edge" ? undefined : `var(${lines.touched?.[line] ? colorOf(line) : "--muted"})`
                    }
                    strokeWidth={part === "edge" ? 7 : 3.2}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
            )}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 border-l border-muted"
              style={{ left: `${left}%` }}
            />
            <Dot
              x={left}
              y={scale.of(
                isOnLine
                  ? (ownLine[linePoint] ?? NaN)
                  : at > 0
                    ? (fan.p50[at] ?? NaN)
                    : (past[past.length - 1 + at]?.close ?? result.start_price),
              )}
              className={at > 0 ? "border-2 border-bg bg-text" : "bg-strategy"}
            />
            {!isPhone && (
              <dl
                aria-hidden
                className="pointer-events-none absolute bottom-2 z-10 w-max min-w-44 rounded-control border border-line bg-raised px-3 py-2 text-sm"
                style={left > 50 ? { right: `calc(${100 - left}% + 14px)` } : { left: `calc(${left}% + 14px)` }}
              >
                <dt className="font-bold">{now.title}</dt>
                {now.rows.map(([name, value]) => (
                  <div key={name} className="flex justify-between gap-4">
                    <dt>{name}</dt>
                    <dd className="text-right font-bold whitespace-nowrap">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </div>
      <div aria-hidden className="relative mt-1 h-5 text-sm leading-5 whitespace-nowrap text-muted md:mt-3">
        {before > 0 && (
          <span className="absolute left-0">
            {isPhone
              ? formatMonth(past[0]?.date ?? "", language).split(" ")[0]
              : formatDate(past[0]?.date ?? "", language)}
          </span>
        )}
        <span
          className={`absolute ${before > 0 ? "max-md:-translate-x-1/2 xl:-translate-x-1/2" : ""}`}
          style={{ left: `${start}%` }}
        >
          {isPhone
            ? formatDate(result.last_day, language).replace(/ \d+$/, "")
            : formatDate(result.last_day, language)}
        </span>
        <span className="absolute right-0">{t("ahead", { days: horizon })}</span>
      </div>
      {lines !== null && <LinesNote lines={lines} scale={scale} target={targetText} horizon={horizon} />}
      {!isPhone && <p className={HINT}>{t("axis")}</p>}
    </div>
  );
}

function LinesNote(props: { lines: Lines; scale: Scale; target: string; horizon: number }) {
  const t = useTranslations("simulation.chart");
  const { lines, scale, target, horizon } = props;
  const { count, rounds, touched, days, prices } = lines;
  const gone = useMemo(() => outside(prices, scale), [prices, scale]);
  return (
    <p className="mt-2 text-sm text-muted">
      {touched === null ? t("lines_plain", { count, rounds }) : t("lines_target", { target, count, rounds })}
      {/* Only then a line can touch on a day that is not drawn. */}
      {touched !== null && days.length <= horizon && ` ${t("thinned")}`}
      {gone > 0 && ` ${t("outside", { count: gone })}`}
    </p>
  );
}

export function Legend() {
  const t = useTranslations("simulation.chart");
  return (
    <ul className="flex flex-wrap items-center gap-x-4 text-sm text-muted">
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-3 bg-random-50" />
        {t("short")}
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-3 bg-random-90" />
        {t("short90")}
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="w-3.5 border-t-2 border-random" />
        {t("median")}
      </li>
    </ul>
  );
}
