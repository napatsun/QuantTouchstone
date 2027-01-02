"use client";

import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { formatChange, formatMarketCap, formatPlain, formatPrice } from "../../lib/format";
import { fit, guess, type Line, type Measure, measureIn } from "../../lib/markets/fit";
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
import { tallest, type Told } from "../../lib/markets/room";
import { type Box, nearest, neighbour, treemap } from "../../lib/markets/treemap";
import { Change, Parts, useDay, useSectorName, useStockName, useWhy } from "./texts";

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

/** What there is to say about a stock: its name, its group, its change, and the rest. */
function useTold(map: Heatmap): (stock: Stock) => Told & { sector: string; change: string } {
  const t = useTranslations("markets.reading");
  const language = useLocale();
  const [sectorOf, nameOf, why, dayOf] = [useSectorName(), useStockName(), useWhy(), useDay()];
  return (stock) => {
    const { price, change, class_market_cap: cap, as_of: day, market_cap_as_of: capDay } = stock;
    // Only the days that are not the day of the whole page, and one text when both are the same.
    const isOther = (one: string | null): one is string => one !== null && one !== map.reference_day;
    const days =
      isOther(day) && day === capDay
        ? [t("both_day", { day: dayOf(day) })]
        : [
            ...(isOther(day) ? [t("price_day", { day: dayOf(day) })] : []),
            ...(isOther(capDay) ? [t("cap_day", { day: dayOf(capDay) })] : []),
          ];
    return {
      name: nameOf(stock),
      sector: sectorOf(stock.sector),
      change: change === null ? why(stock, "change") : formatChange(change),
      parts: [
        ...(price === null ? [] : [t("price", { price: formatPrice(price) })]),
        cap === null ? why(stock, "class_market_cap") : t("cap", { cap: formatMarketCap(cap, language) }),
        ...days,
      ],
    };
  };
}

export function MarketMap({ map, isPhone }: { map: Heatmap; isPhone: boolean }) {
  const t = useTranslations("markets.map");
  const legend = useTranslations("markets.legend");
  const sectorOf = useSectorName();
  const toldOf = useTold(map);
  const { place, width, measure } = usePlace();
  const [chosen, setChosen] = useState<number | null>(null);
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
    // Everything about one stock in one sentence, for a screen reader. It starts with what the cell
    // shows, in the same order: somebody who says what they see must reach the cell (WCAG 2.5.3).
    () =>
      cells.map(({ stock }) => {
        const { name, sector, change, parts } = toldOf(stock);
        return stock.change === null
          ? [stock.symbol, name, sector, change, ...parts].join(", ")
          : [`${stock.symbol} ${change}`, name, sector, ...parts].join(", ");
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cells],
  );
  const at = cells.findIndex(({ stock }) => stock.instrument_id === chosen);
  const cell = cells[at];
  const reading = cell && (
    // A screen reader gets the same from the chosen option.
    <div aria-hidden data-reading>
      <Reading stock={cell.stock} told={toldOf(cell.stock)} />
    </div>
  );
  const tall = useMemo(() => {
    const told = (stock: Stock) => {
      const { name, sector, change, parts } = toldOf(stock);
      return { name: `${stock.symbol} ${name} ${sector}`, parts: [change, ...parts] };
    };
    // The map goes to the edges of the screen, and the text does not.
    const sizes = { width: width - 40, name: 16, part: 14, between: 11 };
    const onMap = map.items.filter(({ class_market_cap: cap }) => cap !== null);
    return isPhone ? tallest(onMap, told, sizes, measure ?? guess) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, width, measure, isPhone]);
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
        {isPhone ? (
          // All of them are in one place, so it is as tall as the tallest, and the map never moves.
          <div className="grid *:col-start-1 *:row-start-1 *:min-w-0">
            <div className={cell ? "invisible" : ""} data-idle>
              <Summary map={map} />
              <div className={`text-sm leading-snug text-muted ${kindsLeftOut(map).length < 2 ? "mt-2" : "mt-0.5"}`}>
                <Scale period={map.period} />
                <p>{legend("tap")}</p>
              </div>
            </div>
            {tall.map((stock) => (
              <div key={stock.instrument_id} className="invisible" aria-hidden data-room>
                <Reading stock={stock} told={toldOf(stock)} />
              </div>
            ))}
            {cell && reading}
          </div>
        ) : (
          <div className="min-h-13">{reading ?? <Summary map={map} />}</div>
        )}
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

/** Why some are not counted as up or down, or are not on the map, and how many. */
function kindsLeftOut(map: Heatmap) {
  const { noChange, otherDay } = countsOf(map);
  const all = [["no_change", noChange], ["other_day", otherDay], ["no_cap", map.counts.without_market_cap]] as const;
  return all.filter(([, count]) => count > 0);
}

/** How many went up. Those that cannot be compared are counted on their own. */
export function Summary({ map }: { map: Heatmap }) {
  const t = useTranslations("markets.summary");
  const { up, rest } = countsOf(map);
  const others = kindsLeftOut(map).map(([kind, count]) => t(kind, { count }));
  return (
    <div className="max-md:leading-snug" data-summary>
      <p>
        <strong>{t("up", { count: up })}</strong> <span className="text-muted">{t("rest", { count: rest })}</span>
      </p>
      {others.length > 0 && <Parts className="text-muted">{others}</Parts>}
    </div>
  );
}

function Reading({ stock, told }: { stock: Stock; told: ReturnType<ReturnType<typeof useTold>> }) {
  return (
    <>
      <p className="leading-snug">
        <strong>{stock.symbol}</strong> {told.name} <span className="text-muted">{told.sector}</span>
      </p>
      <Parts>
        {[
          stock.change === null ? told.change : <Change key="change" value={stock.change} className="font-bold" />,
          ...told.parts.map((part) => (
            <span key={part} className="text-muted">
              {part}
            </span>
          )),
        ]}
      </Parts>
    </>
  );
}

/** The colors in their order, with the numbers at both ends. */
function Scale({ period }: { period: Heatmap["period"] }) {
  const limit = formatPlain(LIMITS[period] * 100);
  return (
    <span className="flex items-center gap-2" data-scale>
      <span>−{limit}%</span>
      <svg viewBox="0 0 180 12" preserveAspectRatio="none" className="h-3 w-36 md:w-45" aria-hidden>
        {STEPS.map((step, at) => (
          <rect key={step} x={at * 20} width={20} height={12} fill={`var(--heat-${step})`} />
        ))}
      </svg>
      <span>+{limit}%</span>
    </span>
  );
}

/** How to read the map. On a phone the scale is above the map. */
function Legend({ map, isPhone }: { map: Heatmap; isPhone: boolean }) {
  const t = useTranslations("markets.legend");
  const { period, items } = map;
  const onMap = items.filter(({ class_market_cap: cap }) => cap !== null);
  const hasStripes = onMap.some(({ change }) => change === null);
  const hasDashes = onMap.some((stock) => leftOut(stock, map.reference_day) === "other_day");
  const [first, second, last] = edgesOf(period).map((edge) => formatPlain(Number((edge * 100).toFixed(2))));
  return (
    <div className="mt-3 grid gap-1.5 text-sm text-muted">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 empty:hidden">
        {!isPhone && <Scale period={period} />}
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
        {t("edges", { first: first!, second: second!, last: last! })} {t("size")} {!isPhone && t("point")}
      </p>
    </div>
  );
}
