/**
 * TradingView Lightweight Charts, loaded only when there is something to draw. It draws on a canvas,
 * so the colors are read from the tokens again when the theme changes. Its logo would add a <style>,
 * which the CSP does not allow: it is off, and the credit is a text below the chart (spec 11, section 4).
 */

import type { IChartApi, MouseEventParams } from "lightweight-charts";

import type { Language } from "../../i18n/languages";
import { formatMonth, formatPrice } from "../format";

export type Close = { date: string; close: number };

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
const price = (value: number) => (Number.isInteger(value) ? String(value) : formatPrice(value));

type Options = {
  rows: Close[];
  isPhone: boolean;
  language: Language;
  /** The day under the pointer or the finger. */
  onPoint: (row: Close | null) => void;
  onFail: () => void;
};

/** Returns how to take it away again. */
export function draw(box: HTMLElement, { rows, isPhone, language, onPoint, onFail }: Options): () => void {
  let isOver = false;
  let chart: IChartApi | undefined;
  let themes: MutationObserver | undefined;
  let sizes: ResizeObserver | undefined;
  let frame = 0;

  async function start(): Promise<void> {
    const library = await import("lightweight-charts");
    if (isOver) {
      return;
    }
    const { createChart, LineSeries, ColorType, CrosshairMode, TickMarkType } = library;
    const { fontFamily, fontSize } = getComputedStyle(box);
    const made = createChart(box, {
      autoSize: true,
      handleScroll: false, // a finger that moves over it moves the page
      handleScale: false,
      layout: { attributionLogo: false, fontSize: Number.parseFloat(fontSize) || undefined, fontFamily },
      grid: { vertLines: { visible: false } },
      crosshair: {
        mode: CrosshairMode.Magnet,
        horzLine: { visible: false, labelVisible: false },
        vertLine: { labelVisible: false, width: 1 },
      },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
      timeScale: {
        visible: !isPhone,
        tickMarkMaxCharacterLength: 9, // "ธ.ค. 2026": the last label must not touch the one before
        ...{ borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
        tickMarkFormatter: (time: unknown, kind: number) =>
          kind === TickMarkType.Year ? String(time).slice(0, 4) : formatMonth(String(time), language),
      },
      localization: { priceFormatter: price },
    });
    chart = made;
    const line = made.addSeries(LineSeries, {
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    line.setData(rows.map(({ date, close }) => ({ time: date, value: close })));

    // The width of the price axis is only known after a frame is drawn, and it changes with the box.
    // Before that, the last days would be cut off. A hidden time axis (on a phone) never tells its
    // size, so the box is watched too.
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => made.timeScale().fitContent());
    };
    made.timeScale().fitContent();
    fit();
    made.timeScale().subscribeSizeChange(fit);
    sizes = new ResizeObserver(fit);
    sizes.observe(box);

    const paint = () => {
      const color = token(isPhone ? "muted" : "text");
      made.applyOptions({
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: token("muted") },
        grid: { horzLines: { color: token("line-soft") } },
        crosshair: { vertLine: { color: token("control") } },
      });
      line.applyOptions({
        color,
        crosshairMarkerBackgroundColor: color,
        crosshairMarkerBorderColor: token("bg"),
      });
    };
    paint();
    themes = new MutationObserver(paint);
    themes.observe(document.documentElement, { attributeFilter: ["data-theme"] });

    const byDate = new Map(rows.map((row) => [row.date, row]));
    const rowOf = ({ time }: MouseEventParams) => byDate.get(String(time)) ?? null;
    made.subscribeCrosshairMove((event) => onPoint(rowOf(event)));
    made.subscribeClick((event) => {
      const row = rowOf(event);
      if (row !== null) {
        made.setCrosshairPosition(row.close, row.date, line); // a finger leaves no pointer behind
        onPoint(row);
      }
    });
  }

  start().catch(() => !isOver && onFail());
  return () => {
    isOver = true;
    cancelAnimationFrame(frame);
    sizes?.disconnect();
    themes?.disconnect();
    chart?.remove();
  };
}
