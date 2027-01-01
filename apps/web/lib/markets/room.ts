/** Which texts above the map may be the tallest. The page lays these out to know how much room to keep. */

import type { Measure } from "./fit";

/** `parts` are never broken inside. The words of `name` go wherever there is room. */
export type Told = { name: string; parts: string[] };
type Sizes = { width: number; name: number; part: number; between: number };

const THAI = /[\u0e00-\u0e7f]/;
const words = new Intl.Segmenter("th", { granularity: "word" });
/** Thai has no spaces between its words. */
const wordsOf = (text: string): string[] =>
  text
    .split(" ")
    .flatMap((word) => (THAI.test(word) ? [...words.segment(word)].map(({ segment }) => segment) : [word]));

function linesOf(pieces: number[], width: number, between: number): number {
  let [lines, used] = [0, Infinity];
  for (const piece of pieces) {
    used += between + piece;
    if (used > width) {
      [lines, used] = [lines + 1, piece];
    }
  }
  return lines;
}

/** The few that need the most lines, the longest first. It is a guess: the browser has the last word. */
export function tallest<T>(all: T[], toldOf: (one: T) => Told, sizes: Sizes, measure: Measure, count = 8): T[] {
  // One digit is about as wide as another, and so most texts are measured only once.
  const wide = (text: string, size: number) => measure(text.replace(/\d/g, "0"), false) * size;
  const ranked = all.map((one) => {
    const { name, parts } = toldOf(one);
    const pieces = parts.map((part) => wide(part, sizes.part));
    const lines =
      linesOf(wordsOf(name).map((word) => wide(word, sizes.name)), sizes.width, THAI.test(name) ? 0 : sizes.name / 4) +
      linesOf(pieces, sizes.width, sizes.between);
    return { one, lines, length: wide(name, sizes.name) + pieces.reduce((sum, piece) => sum + piece, 0) };
  });
  return ranked
    .sort((a, b) => b.lines - a.lines || b.length - a.length)
    .slice(0, count)
    .map(({ one }) => one);
}
