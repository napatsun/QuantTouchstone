import { globSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

const WEB = path.resolve(import.meta.dirname, "..");
const css = readFileSync(path.join(WEB, "app/globals.css"), "utf8");

/** The colors of the rule with exactly this selector. */
function colors(selector: string): Record<string, string> {
  const rule = css.split(`${selector} {`)[1]?.split("}")[0] ?? "";
  return Object.fromEntries(
    [...rule.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name = "", value = ""]) => [name, value]),
  );
}

function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5]
    .map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
function contrast(one = "", other = ""): number {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

const light = colors(":root");
const dark = { ...light, ...colors(':root[data-theme="dark"]') };
const blue = colors(':root[data-colors="blue-orange"]');
const darkBlue = colors(':root[data-theme="dark"][data-colors="blue-orange"]');
const THEMES = {
  light,
  dark,
  "light, blue and orange": { ...light, ...blue },
  "dark, blue and orange": { ...dark, ...darkBlue },
};

it.each(Object.entries(THEMES))("has text that can be read: %s", (_, theme) => {
  for (const text of ["text", "muted", "brand", "link", "gain", "loss", "warn", "random"]) {
    for (const behind of ["bg", "surface", "raised", "strip"]) {
      const value = contrast(theme[text], theme[behind]);
      expect(value, `${text} on ${behind}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(contrast(theme["on-primary"], theme.primary)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(theme["pick-ink"], theme.pick)).toBeGreaterThanOrEqual(4.5);
  for (const mark of ["mark-luck", "mark-real"]) {
    expect(contrast(theme.text, theme[mark]), mark).toBeGreaterThanOrEqual(4.5);
  }
  // The border of a button or a field is not text.
  expect(contrast(theme.control, theme.bg)).toBeGreaterThanOrEqual(3);
});

it("gives every color a value in both themes", () => {
  expect(Object.keys(colors(':root[data-theme="dark"]')).sort()).toEqual(Object.keys(light).sort());
  expect(Object.keys(blue)).toEqual(["gain", "loss"]);
  expect(Object.keys(darkBlue)).toEqual(["gain", "loss"]);
});

it("has no text smaller than 14 px, and no size outside globals.css", () => {
  const sizes = [...css.matchAll(/--text-[a-z-]+: (?:clamp\()?(\d+)px/g)].map(([, size]) => Number(size));
  expect(sizes).toHaveLength(21);
  expect(Math.min(...sizes)).toBe(14);
  const files = globSync("{app,components}/**/*.tsx", { cwd: WEB });
  const text = files.map((file) => readFileSync(path.join(WEB, file), "utf8")).join("\n");
  expect(text).not.toMatch(/\btext-\[|fontSize|font-size/);
});

it("has no value of a color outside globals.css", () => {
  const files = globSync("{app,components,lib,i18n}/**/*.{ts,tsx,css}", { cwd: WEB });
  expect(files.length).toBeGreaterThan(20);
  const raw = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/i;
  const wrong = files
    .filter((file) => file !== path.join("app", "globals.css"))
    .filter((file) => raw.test(readFileSync(path.join(WEB, file), "utf8")));
  expect(wrong).toEqual([]);
});

it("keeps the edge of the paper light when the page is dark", () => {
  // The dark theme sets color-scheme on the element itself, so only !important wins.
  const print = css.split("\n@media print {")[1]?.split("\n}")[0] ?? "";
  expect(print).toContain("color-scheme: light !important;");
});
