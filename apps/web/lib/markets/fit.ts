/** Which text a cell has room for. A text that does not fit is left out: it is never cut. */

/** The sizes of globals.css, the largest first. */
const SIZES = [
  { name: "xl", pixels: 24, below: 2 },
  { name: "lg", pixels: 20, below: 2 },
  { name: "base", pixels: 16, below: 3 },
  { name: "sm", pixels: 14, below: 3 },
] as const;
export type Size = (typeof SIZES)[number]["name"];
export type Line = { text: string; size: Size; isBold: boolean; width: number; /** From the middle of the cell. */ y: number };

/** The width of a text with a size of 1 pixel. */
export type Measure = (text: string, isBold: boolean) => number;
const ROOM = { across: 8, up: 6 };
const LINE = 1.25;

export function fit(
  symbol: string,
  value: string,
  cell: { width: number; height: number },
  measure: Measure,
): Line[] {
  const [width, height] = [cell.width - ROOM.across, cell.height - ROOM.up];
  // Most cells of a large index are smaller than any text.
  if (width < 14 || height < 14 * LINE) {
    return [];
  }
  const [wide, wideValue] = [measure(symbol, true), measure(value, false)];
  for (const { name, pixels, below } of SIZES) {
    const small = SIZES[below];
    const tall = (pixels + small.pixels) * LINE;
    if (wide * pixels <= width && wideValue * small.pixels <= width && tall <= height) {
      const y = (pixels * LINE - tall) / 2;
      return [
        { text: symbol, size: name, isBold: true, width: wide * pixels, y },
        { text: value, size: small.name, isBold: false, width: wideValue * small.pixels, y: y + tall / 2 },
      ];
    }
  }
  return wide * 14 <= width ? [{ text: symbol, size: "sm", isBold: true, width: wide * 14, y: 0 }] : [];
}

/** Without a canvas, as in a test, every letter is as wide as a wide one. */
export const guess: Measure = (text, isBold) => text.length * (isBold ? 0.72 : 0.66);

/** By the fonts of the page. They must be there already. */
export function measureIn(family: string): Measure {
  const pen = typeof CanvasRenderingContext2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!pen) {
    return guess;
  }
  const known = new Map<string, number>();
  return (text, isBold) => {
    const font = `${isBold ? 700 : 400} 100px ${family}`;
    const name = `${isBold} ${text}`;
    let width = known.get(name);
    if (width === undefined) {
      if (pen.font !== font) {
        pen.font = font;
      }
      width = pen.measureText(text).width / 100;
      known.set(name, width);
    }
    return width;
  };
}
