import localFont from "next/font/local";

/**
 * The files and their licenses are in ../fonts. Only those of the first page are loaded early.
 * No fallback with other metrics: it would stand before the Thai font and take its letters.
 */
const display = localFont({
  src: "../fonts/qt-display.woff2",
  weight: "400",
  variable: "--font-qt-display",
  adjustFontFallback: false,
});

const latin = localFont({
  src: [
    { path: "../fonts/seed-latin-400.woff2", weight: "400" },
    { path: "../fonts/seed-latin-700.woff2", weight: "700" },
  ],
  variable: "--font-seed-latin",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+20-7E, U+A0-FF, U+2013-2026, U+2212" }],
});

const thai = localFont({
  src: [
    { path: "../fonts/seed-thai-400.woff2", weight: "400" },
    { path: "../fonts/seed-thai-700.woff2", weight: "700" },
  ],
  variable: "--font-seed-thai",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+E01-E3A, U+E3F-E5B, U+200B-200D" }],
});

/** Digits of one width, for tables: LINE Seed has none. */
const figures = localFont({
  src: [
    { path: "../fonts/qt-figures-400.woff2", weight: "400" },
    { path: "../fonts/qt-figures-700.woff2", weight: "700" },
  ],
  variable: "--font-qt-figures",
  adjustFontFallback: false,
  preload: false,
  declarations: [{ prop: "unicode-range", value: "U+30-39" }],
});

export const fonts = [display, latin, thai, figures].map(({ variable }) => variable).join(" ");
