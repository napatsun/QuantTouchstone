"use client";

import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { formatGain, formatMoney } from "../lib/format";
import {
  areaPath,
  dayOf,
  gain,
  height,
  heightOf,
  LANDING,
  LAST,
  type Line,
  linePath,
  money,
  nearest,
  neighbor,
} from "../lib/landing";

/** Such as 120.5 (+20.5%). */
export const both = (value?: number): string =>
  `${formatMoney(money(value))} (${formatGain(gain(value))})`;

const COLORS = 10;
const pathColor = (line: number) => `var(--path-${(line % COLORS) + 1})`;
const STRATEGY = linePath(LANDING.line);

/** 1,000 lines are too many for an SVG. Their colors are the same in both themes. */
function AllLines({ lines }: { lines: Line[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) {
      return;
    }
    const style = getComputedStyle(element);
    const colors = Array.from({ length: COLORS }, (_, at) => style.getPropertyValue(`--path-${at + 1}`));
    function draw() {
      if (!element || !context) {
        return;
      }
      const { clientWidth: width, clientHeight: tall } = element;
      const sharpness = Math.min(2, devicePixelRatio || 1);
      element.width = width * sharpness;
      element.height = tall * sharpness;
      context.scale(sharpness, sharpness);
      context.globalAlpha = 0.5;
      lines.forEach((line, index) => {
        context.beginPath();
        for (let point = 0; point <= LAST; point += 1) {
          context.lineTo((point / LAST) * width, (heightOf(line[point]) / 100) * tall);
        }
        context.strokeStyle = colors[index % COLORS] ?? "";
        context.stroke();
      });
    }
    const observer = new ResizeObserver(draw); // it also calls at the start
    observer.observe(element);
    return () => observer.disconnect();
  }, [lines]);
  return <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />;
}

function Curve(props: {
  d: string;
  color?: string;
  width: number;
  opacity?: number;
  className?: string;
}) {
  return (
    <path
      d={props.d}
      fill="none"
      stroke={props.color}
      strokeWidth={props.width}
      strokeOpacity={props.opacity}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
      className={props.className}
    />
  );
}

/** With an edge in the color behind the chart, so that it can be told from the others. Thinner on a phone. */
const Outlined = (props: { d: string; color: string; width: number }) => (
  <>
    <Curve
      {...props}
      width={props.width + 4}
      className="stroke-bg max-md:stroke-surface max-md:stroke-[6px]"
    />
    <Curve {...props} className="max-md:stroke-[2.6px]" />
  </>
);

const Dot = (props: { point: number; value?: number; color: string; className?: string }) => (
  <span
    className={`absolute size-[9px] -translate-1/2 rounded-full md:size-3 md:border-2 md:border-bg ${props.className ?? ""}`}
    style={{
      left: `${(100 * props.point) / LAST}%`,
      top: `${heightOf(props.value)}%`,
      background: props.color,
    }}
  />
);

/** What is random in the chart. Null before anything was compared. */
export type Random = {
  count: number;
  bands: Line[];
  isDone: boolean;
  /** All lines instead of the bands. */
  lines: Line[] | null;
} | null;

/**
 * The strategy, and after the answer the random ones too. The axis is always the same. One can point
 * at it, or move along it with the keys of a slider. Before the answer it says nothing about chance.
 * On a phone luck.tsx shows the value above the chart, so nothing covers the lines.
 */
export function LuckChart(props: {
  random: Random;
  /** Where somebody points, or null. */
  point: number | null;
  setPoint: (point: number | null) => void;
  isPhone: boolean;
}) {
  const { random, point, setPoint, isPhone } = props;
  const t = useTranslations("luck.chart");
  const language = useLocale();
  const [chosen, setChosen] = useState(LANDING.best);
  const lines = random?.lines ?? null;
  const bands = random?.bands;
  const areas = useMemo(
    () =>
      bands &&
      ([99, 90, 50] as const).map((share, at) => ({
        share,
        d: areaPath(bands[at] ?? [], bands[6 - at] ?? []),
      })),
    [bands],
  );
  const chosenLine = lines?.[chosen];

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

  function readout(at: number): [string, string][] {
    const day = t("day", { day: dayOf(at), days: LANDING.days });
    if (lines !== null && chosen !== LANDING.best) {
      return [
        [t("random", { number: chosen + 1 }), ""],
        [day, both(chosenLine?.[at])],
        [t("end"), both(chosenLine?.[LAST])],
      ];
    }
    const own: [string, string][] = [
      [day, ""],
      [t("strategy"), both(LANDING.line[at])],
    ];
    if (!random?.isDone || lines !== null) {
      return own;
    }
    const range = (low: number) =>
      t("range", {
        from: formatGain(gain(random.bands[low]?.[at])),
        to: formatGain(gain(random.bands[6 - low]?.[at])),
      });
    return [
      ...own,
      [t("median"), both(random.bands[3]?.[at])],
      ["50%", range(2)],
      ["90%", range(1)],
      ["99%", range(0)],
    ];
  }

  function follow(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.round(((event.clientX - box.left) / box.width) * LAST);
    const next = Math.min(LAST, Math.max(0, at));
    setPoint(next);
    if (lines !== null) {
      setChosen(nearest(lines, next, ((event.clientY - box.top) / box.height) * 100));
    }
  }

  function move(event: KeyboardEvent) {
    const from = point ?? LAST;
    const isUpOrDown = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (event.key === "Escape") {
      setPoint(null);
      return;
    }
    if (isUpOrDown && lines !== null) {
      event.preventDefault();
      setPoint(from);
      setChosen(neighbor(lines, from, chosen, event.key === "ArrowUp"));
      return;
    }
    const next = {
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      PageUp: from + 10,
      PageDown: from - 10,
      Home: 0,
      End: LAST,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setPoint(Math.min(LAST, Math.max(0, next)));
    }
  }

  const at = point ?? LAST;
  const rows = readout(at);
  const left = (100 * at) / LAST;
  const isOther = lines !== null && point !== null && chosen !== LANDING.best;
  return (
    <div className="relative h-[160px] pr-[54px] max-md:order-3 max-md:mx-6 max-md:mt-1.5 md:h-[430px] md:pr-19">
      <div
        ref={slider}
        role="slider"
        tabIndex={0}
        aria-label={random?.isDone ? t("compared", { strategies: LANDING.strategies }) : t("label")}
        aria-valuemin={0}
        aria-valuemax={LANDING.days}
        aria-valuenow={dayOf(at)}
        aria-valuetext={rows.map((row) => row.filter(Boolean).join(" ")).join(", ")}
        onPointerDown={follow}
        onPointerMove={follow}
        onPointerLeave={(event) => event.pointerType === "mouse" && setPoint(null)}
        // The finger scrolls the page and did not mean the chart.
        onPointerCancel={() => setPoint(null)}
        onFocus={() => setPoint(point ?? LAST)}
        onBlur={() => setPoint(null)}
        onKeyDown={move}
        className="relative h-full touch-pan-y"
      >
        {LANDING.axis.ticks.map((tick, order, { length }) => (
          <span
            key={tick}
            // The highest one has no room on a phone.
            className={`absolute inset-x-0 border-t border-line-soft ${order === length - 1 ? "max-md:hidden" : ""}`}
            style={{ top: `${height(tick)}%` }}
          >
            <span className="absolute left-full w-[54px] -translate-y-1/2 text-right text-sm text-muted md:ml-3 md:w-auto">
              {formatGain(tick / LANDING.start - 1).replace(".0", "")}
            </span>
          </span>
        ))}
        {lines !== null && <AllLines lines={lines} />}
        <svg
          aria-hidden
          viewBox={`0 0 ${LAST} 100`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {random !== null && lines === null && (
            <>
              {areas?.map(({ share, d }) => (
                <path key={share} d={d} fill={`var(--random-${share})`} />
              ))}
              {LANDING.samples
                .filter(({ strategy }) => strategy < random.count)
                .map(({ strategy, line }) => (
                  <Curve key={strategy} d={linePath(line)} color="var(--random)" width={1.2} opacity={0.5} />
                ))}
              <Curve d={linePath(random.bands[3] ?? [])} color="var(--random)" width={2} />
            </>
          )}
          <Outlined d={STRATEGY} color="var(--strategy)" width={3.5} />
          {isOther && chosenLine && (
            <Outlined d={linePath(chosenLine)} color={pathColor(chosen)} width={3.5} />
          )}
        </svg>
        <Dot
          point={LAST}
          value={LANDING.line[LAST]}
          color="var(--strategy)"
          className={point === null ? "" : "max-md:hidden"}
        />
        {point !== null && (
          <>
            <span className="absolute inset-y-0 border-l border-muted" style={{ left: `${left}%` }} />
            <Dot
              point={point}
              value={(isOther ? chosenLine : LANDING.line)?.[point]}
              color={isOther ? pathColor(chosen) : "var(--strategy)"}
            />
            {!isPhone && (
              <dl
                lang={language}
                className="pointer-events-none absolute bottom-2 z-10 w-70 max-w-full rounded-control border border-line bg-raised px-3 py-2 text-sm"
                style={{
                  left:
                    left > 50
                      ? `max(0px, calc(${left}% - 17.5rem - 14px))`
                      : `min(calc(${left}% + 14px), max(0px, calc(100% - 17.5rem)))`,
                }}
              >
                {rows.map(([name, value]) => (
                  <div key={name} className="flex justify-between gap-3 first:font-bold">
                    <dt>{name}</dt>
                    <dd className="text-right font-bold whitespace-nowrap">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </div>
    </div>
  );
}
