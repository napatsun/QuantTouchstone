"use client";

import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { formatChange, formatDate, formatMarketCap, formatPlain, formatPrice } from "../../lib/format";
import { fit, type Line, type Measure, measureIn } from "../../lib/markets/fit";
import {
  countsOf,
  edgesOf,
  type Heatmap,
  leftOut,
  LIMITS,
  type Step,
  stepOf,
  STEPS,
  type Stock,
} from "../../lib/markets/stocks";
import { type Box, nearest, neighbour, treemap } from "../../lib/markets/treemap";
import { Change, useSectorName, useStockName, useWhy } from "./texts";

const HEAD = 24;
const TEXT = { xl: "text-xl", lg: "text-lg", base: "text-base", sm: "text-sm" };
/** A large index needs more room, so that its small cells can still be seen. */
const heightOf = (stocks: number, isPhone: boolean) =>
  stocks > 150 ? (isPhone ? 900 : 640) : isPhone ? 620 : 540;

type Cell = Box & {
  stock: Stock;
  /** What is painted: a little smaller, so that a line of the ground is between two cells. */
  paint: Box;
  step: Step | null;
  isOtherDay: boolean;
  lines: Line[];
};
type Name = { text: string; x: number; y: number };

/** At least 1 px stays of the smallest cell. */
function painted(cell: Box, group: Box): Box {
  const edge = (isEdge: boolean) => (isEdge ? 1.5 : 0.5);
  const near = (one: number, other: number) => Math.abs(one - other) < 0.01;
  const cut = (from: number, length: number, start: number, end: number) => {
    const [before, after] = [edge(near(from, start)), edge(near(from + length, end))];
    const left = length - before - after;
    return left >= 1 ? [from + before, left] : [from + Math.max(0, (length - 1) / 2), Math.min(1, length)];
  };
  const [x = 0, width = 0] = cut(cell.x, cell.width, group.x, group.x + group.width);
  const [y = 0, height = 0] = cut(cell.y, cell.height, group.y, group.y + group.height);
  return { x, y, width, height };
}

function arrange(
  map: Heatmap,
  size: { width: number; height: number },
  measure: Measure,
  nameOf: (sector: string | null) => string,
): { cells: Cell[]; names: Name[] } {
  const groups = new Map<string | null, { item: Stock; value: number }[]>();
  for (const item of map.items) {
    const own = groups.get(item.sector) ?? [];
    own.push({ item, value: item.class_market_cap ?? 0 });
    groups.set(item.sector, own);
  }
  const drawn = treemap([...groups].map(([group, items]) => ({ group, items })), size, HEAD);
  const cells = drawn.flatMap((group) => {
    const inside = { ...group, y: group.y + group.head, height: group.height - group.head };
    return group.cells.map(({ item: stock, ...box }): Cell => {
      const { change, symbol } = stock;
      const lines = fit(symbol, change === null ? "" : formatChange(change), box, measure);
      return {
        ...box,
        stock,
        paint: painted(box, inside),
        step: change === null ? null : stepOf(change, map.period),
        isOtherDay: leftOut(stock, map.reference_day) === "other_day",
        // The stripes say that there is no change, so the name is alone.
        lines: change === null ? lines.slice(0, 1).map((line) => ({ ...line, y: 0 })) : lines,
      };
    });
  });
  const names = drawn.flatMap(({ group, x, y, width, head }) => {
    const text = nameOf(group);
    const fits = head > 0 && measure(text, true) * 14 <= width - 8;
    return fits ? [{ text, x: x + 4, y: y + head / 2 + 1 }] : [];
  });
  return { cells, names };
}

/** The width of the place, and the fonts once they are there. */
function usePlace() {
  const place = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [measure, setMeasure] = useState<Measure | null>(null);
  useEffect(() => {
    const element = place.current;
    if (!element) {
      return;
    }
    let isHere = true;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth)); // it also calls at the start
    observer.observe(element);
    const family = getComputedStyle(element).fontFamily;
    const fonts = (document as Partial<Document>).fonts;
    const ready = fonts && Promise.all([700, 400].map((weight) => fonts.load(`${weight} 14px ${family}`, "Aก+1%")));
    void Promise.resolve(ready)
      .catch(() => undefined)
      .then(() => isHere && setMeasure(() => measureIn(family)));
    return () => {
      isHere = false;
      observer.disconnect();
    };
  }, []);
  return { place, width, measure };
}

/** Everything about one stock in one sentence, for a screen reader. */
function useStockText(map: Heatmap): (stock: Stock) => string {
  const t = useTranslations("markets.reading");
  const language = useLocale();
  const [sectorOf, nameOf, why] = [useSectorName(), useStockName(), useWhy()];
  return (stock) =>
    [
      `${stock.symbol} ${nameOf(stock)}`,
      sectorOf(stock.sector),
      stock.change === null ? why(stock, "change") : formatChange(stock.change),
      stock.price !== null && t("price", { price: formatPrice(stock.price) }),
      stock.class_market_cap !== null && t("cap", { cap: formatMarketCap(stock.class_market_cap, language) }),
      ...daysOf(stock, map, language, t),
    ]
      .filter(Boolean)
      .join(", ");
}

type ReadingTexts = (key: "price_day" | "cap_day" | "both_day", values: { day: string }) => string;
/** Only the days that are not the day of the whole page, and one text when both are the same. */
function daysOf(stock: Stock, map: Heatmap, language: "th" | "en", t: ReadingTexts): string[] {
  const { as_of: day, market_cap_as_of: capDay } = stock;
  const isOther = (one: string | null): one is string => one !== null && one !== map.reference_day;
  if (isOther(day) && day === capDay) {
    return [t("both_day", { day: formatDate(day, language) })];
  }
  return [
    ...(isOther(day) ? [t("price_day", { day: formatDate(day, language) })] : []),
    ...(isOther(capDay) ? [t("cap_day", { day: formatDate(capDay, language) })] : []),
  ];
}

export function MarketMap({ map, isPhone }: { map: Heatmap; isPhone: boolean }) {
  const t = useTranslations("markets.map");
  const sectorOf = useSectorName();
  const textOf = useStockText(map);
  const { place, width, measure } = usePlace();
  const [chosen, setChosen] = useState<number | null>(null);
  // Room for the longest text, so that the map does not move when a cell is chosen.
  const hasDays = map.items.some((stock) => daysOf(stock, map, "en", String).length > 0);
  const height = heightOf(map.items.length, isPhone);
  const { cells, names } = useMemo(
    () =>
      width === 0 || measure === null
        ? { cells: [], names: [] }
        : arrange(map, { width, height }, measure, sectorOf),
    // The names depend on the language only, and with another one the page is a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map, width, height, measure],
  );
  const texts = useMemo(
    () => cells.map(({ stock }) => textOf(stock)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cells],
  );
  const at = cells.findIndex(({ stock }) => stock.instrument_id === chosen);
  const cell = cells[at];
  const choose = (next: number) => setChosen(cells[next]?.stock.instrument_id ?? null);

  useEffect(() => {
    const option = at < 0 ? null : document.getElementById(idOf(cells[at]!.stock));
    option?.setAttribute("aria-selected", "true");
    return () => option?.removeAttribute("aria-selected");
  }, [cells, at]);

  const pick = (event: { clientX: number; clientY: number; currentTarget: HTMLElement }) => {
    const box = event.currentTarget.getBoundingClientRect();
    return nearest(cells, event.clientX - box.left, event.clientY - box.top);
  };
  function move(event: KeyboardEvent) {
    const now = Math.max(0, at);
    const next =
      event.key === "Escape"
        ? -1
        : event.key.startsWith("Arrow")
          ? at < 0
            ? 0
            : neighbour(cells, now, event.key)
          : { Home: 0, End: cells.length - 1, PageDown: Math.min(cells.length - 1, now + 1), PageUp: Math.max(0, now - 1) }[
              event.key
            ];
    if (next !== undefined) {
      event.preventDefault();
      choose(next);
    }
  }

  return (
    <section aria-label={t("label")}>
      {/* It stays in sight while one looks at the lower part of a long map. */}
      <div className={`z-10 bg-bg pb-1.5 ${cell ? "sticky top-0" : ""}`}>
        <div className={`md:min-h-13 ${hasDays ? "min-h-30 max-[359px]:min-h-34" : "min-h-24 max-[359px]:min-h-28"}`}>
          {cell ? <Reading stock={cell.stock} map={map} /> : <Summary map={map} />}
        </div>
      </div>
      <div className="max-md:-mx-5">
        <div
          ref={place}
          role="listbox"
          tabIndex={0}
          aria-label={t("about")}
          aria-describedby="map-keys"
          aria-activedescendant={cell && idOf(cell.stock)}
          onPointerMove={(event: PointerEvent<HTMLDivElement>) =>
            event.pointerType === "mouse" && choose(pick(event))
          }
          onPointerLeave={(event) =>
            event.pointerType === "mouse" && document.activeElement !== event.currentTarget && setChosen(null)
          }
          // A finger that scrolls the page makes no click.
          onClick={(event) => {
            const next = pick(event);
            const isTouch = (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch";
            choose(isTouch && next === at ? -1 : next); // a second tap takes the choice back
          }}
          onFocus={(event) => at < 0 && event.currentTarget.matches(":focus-visible") && choose(0)}
          onKeyDown={move}
          className="touch-manipulation outline-none focus-visible:outline-2"
          style={{ height }}
        >
          <svg width={width} height={height} className="block overflow-visible" role="presentation">
            <Stripes id="stripes" />
            <Cells cells={cells} names={names} texts={texts} />
            {cell && <Mark box={cell.paint} />}
          </svg>
        </div>
      </div>
      <p id="map-keys" className="sr-only">
        {t("keys")}
      </p>
      <Legend map={map} isPhone={isPhone} />
    </section>
  );
}

const idOf = (stock: Stock) => `stock-${stock.instrument_id}`;

const Stripes = ({ id }: { id: string }) => (
  <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="6" height="6" className="fill-surface" />
    <rect width="2" height="6" className="fill-control" />
  </pattern>
);

/** A dashed line inside of the cell, in the color of its text. */
function Dashes({ box, step }: { box: Box; step: Step | "none" }) {
  const wide = Math.min(2, box.width / 3, box.height / 3);
  return (
    <rect
      x={box.x + wide / 2}
      y={box.y + wide / 2}
      width={Math.max(0, box.width - wide)}
      height={Math.max(0, box.height - wide)}
      fill="none"
      stroke={step === "none" ? "var(--text)" : `var(--heat-ink-${step})`}
      strokeWidth={wide}
      strokeDasharray="4 2.5"
    />
  );
}

/** Around the chosen cell, in two colors, so that it is seen on every ground. */
const Mark = ({ box: { x, y, width, height } }: { box: Box }) => (
  <g fill="none" data-mark>
    <rect x={x - 0.5} y={y - 0.5} width={width + 1} height={height + 1} className="stroke-bg" strokeWidth={5} />
    <rect x={x - 0.5} y={y - 0.5} width={width + 1} height={height + 1} className="stroke-text" strokeWidth={2.5} />
  </g>
);

/** Everything that stays while one points at the map. */
const Cells = memo(function Cells({ cells, names, texts }: { cells: Cell[]; names: Name[]; texts: string[] }) {
  return (
    <>
      {names.map(({ text, x, y }) => (
        <text key={text} x={x} y={y} dominantBaseline="central" className="fill-text text-sm font-bold" aria-hidden data-group>
          {text}
        </text>
      ))}
      {cells.map(({ stock, x, y, width, height, paint, step, isOtherDay, lines }, at) => (
        <g key={stock.instrument_id} id={idOf(stock)} role="option" aria-label={texts[at]} data-step={step ?? "none"}>
          <rect {...paint} fill={step === null ? "url(#stripes)" : `var(--heat-${step})`} />
          {step === null && (
            <rect
              x={paint.x + 0.5}
              y={paint.y + 0.5}
              width={Math.max(0, paint.width - 1)}
              height={Math.max(0, paint.height - 1)}
              fill="none"
              className="stroke-control"
            />
          )}
          {isOtherDay && <Dashes box={paint} step={step ?? "none"} />}
          {/* Over the stripes a text needs a ground of its own. */}
          {step === null &&
            lines.map(({ size, width: wide }) => {
              const tall = size === "sm" || size === "base" ? 22 : 30;
              const [left, top] = [x + width / 2 - wide / 2 - 3, y + height / 2 - tall / 2];
              return <rect key={size} x={left} y={top} width={wide + 6} height={tall} className="fill-surface" />;
            })}
          {lines.map(({ text, size, isBold, y: from }) => (
            <text
              key={text}
              x={x + width / 2}
              y={y + height / 2 + from}
              textAnchor="middle"
              dominantBaseline="central"
              fill={step === null ? "var(--text)" : `var(--heat-ink-${step})`}
              className={`${TEXT[size]} ${isBold ? "font-bold" : ""} pointer-events-none`}
              aria-hidden
            >
              {text}
            </text>
          ))}
        </g>
      ))}
    </>
  );
});

/** How many went up. Those that cannot be compared are counted on their own. */
export function Summary({ map }: { map: Heatmap }) {
  const t = useTranslations("markets.summary");
  const { up, rest, noChange, otherDay } = countsOf(map);
  const without = map.counts.without_market_cap;
  const others = [
    noChange > 0 && t("no_change", { count: noChange }),
    otherDay > 0 && t("other_day", { count: otherDay }),
    without > 0 && t("no_cap", { count: without }),
  ].filter((text) => text !== false);
  return (
    <div data-summary>
      <p>
        <strong>{t("up", { count: up })}</strong> <span className="text-muted">{t("rest", { count: rest })}</span>
      </p>
      {others.length > 0 && (
        <p className="text-sm text-muted">
          {others.map((text, at) => (
            <span key={text}>
              {at > 0 && " · "}
              <span className="inline-block">{text}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function Reading({ stock, map }: { stock: Stock; map: Heatmap }) {
  const t = useTranslations("markets.reading");
  const language = useLocale();
  const [sectorOf, nameOf, why] = [useSectorName(), useStockName(), useWhy()];
  const { price, change, class_market_cap: cap } = stock;
  const parts = [
    price === null ? null : t("price", { price: formatPrice(price) }),
    cap === null ? why(stock, "class_market_cap") : t("cap", { cap: formatMarketCap(cap, language) }),
    ...daysOf(stock, map, language, t),
  ];
  return (
    // A screen reader gets the same from the chosen option.
    <div aria-hidden data-reading>
      <p className="leading-snug">
        <strong>{stock.symbol}</strong> {nameOf(stock)} <span className="text-muted">{sectorOf(stock.sector)}</span>
      </p>
      <p className="text-sm">
        {change === null ? <span>{why(stock, "change")}</span> : <Change value={change} className="font-bold" />}
        {parts.filter(Boolean).map((part) => (
          <span key={part} className="text-muted">
            {" · "}
            <span className="inline-block">{part}</span>
          </span>
        ))}
      </p>
    </div>
  );
}

function Legend({ map, isPhone }: { map: Heatmap; isPhone: boolean }) {
  const t = useTranslations("markets.legend");
  const { period, items } = map;
  const onMap = items.filter(({ class_market_cap: cap }) => cap !== null);
  const hasStripes = onMap.some(({ change }) => change === null);
  const hasDashes = onMap.some((stock) => leftOut(stock, map.reference_day) === "other_day");
  const limit = formatPlain(LIMITS[period] * 100);
  const [first, second, last] = edgesOf(period).map((edge) => formatPlain(Number((edge * 100).toFixed(2))));
  return (
    <div className="mt-3 grid gap-1.5 text-sm text-muted">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <span className="flex items-center gap-2">
          <span>−{limit}%</span>
          <svg viewBox="0 0 180 12" preserveAspectRatio="none" className="h-3 w-36 md:w-45" aria-hidden>
            {STEPS.map((step, at) => (
              <rect key={step} x={at * 20} width={20} height={12} fill={`var(--heat-${step})`} />
            ))}
          </svg>
          <span>+{limit}%</span>
        </span>
        {hasStripes && (
          <span className="flex items-center gap-2">
            <svg width={22} height={14} aria-hidden>
              <Stripes id="stripes-legend" />
              <rect x={0.5} y={0.5} width={21} height={13} fill="url(#stripes-legend)" className="stroke-control" />
            </svg>
            {t("no_change")}
          </span>
        )}
        {hasDashes && (
          <span className="flex items-center gap-2">
            <svg width={22} height={14} aria-hidden>
              <rect width={22} height={14} fill="var(--heat-0)" />
              <Dashes box={{ x: 0, y: 0, width: 22, height: 14 }} step="0" />
            </svg>
            {t("other_day")}
          </span>
        )}
      </div>
      <p>
        {t("edges", { first: first!, second: second!, last: last! })} {t("size")} {isPhone ? t("tap") : t("point")}
      </p>
    </div>
  );
}
