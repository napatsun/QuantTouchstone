import { globSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import english from "../messages/en.json";
import thai from "../messages/th.json";

/** Every text with its place, such as `login.short`. */
const texts = (part: object, prefix = ""): [string, string][] =>
  Object.entries(part).flatMap(([name, value]) =>
    typeof value === "string"
      ? [[prefix + name, value] as [string, string]]
      : texts(value as object, `${prefix}${name}.`),
  );
/** The names of the values. Braces inside a value hold the texts of its choices, not names. */
function slots(text: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (const [mark, name] of text.matchAll(/\{\s*(\w*)|\}/g)) {
    depth += mark === "}" ? -1 : 1;
    if (mark !== "}" && depth % 2 === 1) {
      names.add(name ?? "");
    }
  }
  return [...names].sort();
}

it("has every text in both languages, and none is empty", () => {
  const names = (all: object) => texts(all).map(([name]) => name);
  expect(names(english).sort()).toEqual(names(thai).sort());
  for (const [name, text] of [...texts(english), ...texts(thai)]) {
    expect(text.trim(), name).not.toBe("");
  }
});

it("fills the same values into the texts of both languages", () => {
  // Per group: one language may say a unit in the first sentence and leave it out of the next.
  const groups = (all: object) => {
    const found: Record<string, string[]> = {};
    for (const [name, text] of texts(all)) {
      const group = name.slice(0, name.lastIndexOf("."));
      found[group] = [...new Set([...(found[group] ?? []), ...slots(text)])].sort();
    }
    return found;
  };
  expect(groups(english)).toEqual(groups(thai));
});

it("names a verdict in English in both languages, and explains it in each", () => {
  const verdicts = Object.entries(thai.verdicts.audit);
  expect(Object.fromEntries(verdicts.map(([name, { headline }]) => [name, headline]))).toEqual({
    INVALID: "Result not valid",
    INCONCLUSIVE: "Not enough data",
    NO_EVIDENCE: "Could be luck.",
    FRAGILE: "Fragile edge",
    EVIDENCE_FOUND: "Looks like a real edge.",
  });
  expect(Object.fromEntries(verdicts.map(([name, { meaning }]) => [name, meaning]))).toEqual({
    INVALID: "ผลใช้ไม่ได้ มีการใช้ข้อมูลอนาคต",
    INCONCLUSIVE: "ข้อมูลยังไม่พอ",
    NO_EVIDENCE: "อาจเป็นแค่โชค",
    FRAGILE: "มีสัญญาณแต่เปราะบาง",
    EVIDENCE_FOUND: "น่าจะเป็นฝีมือจริง",
  });
  for (const [name, { headline, meaning }] of verdicts) {
    const other = english.verdicts.audit[name as keyof typeof english.verdicts.audit];
    expect(other.headline).toBe(headline);
    expect(meaning).toMatch(/[ก-๙]/);
    expect(other.meaning).not.toMatch(/[ก-๙]/);
  }
  expect(thai.verdicts.audit).toMatchObject(thai.tradecheck.verdicts);
  expect(english.verdicts.audit).toMatchObject(english.tradecheck.verdicts);
});

it("keeps the sentences that spec 07 asks for", () => {
  const spec = readFileSync(
    new URL("../../../docs/specs/07-backtest-validation.md", import.meta.url),
    "utf8",
  );
  expect(spec).toContain(thai.verdicts.notes.not_advice);
  expect(spec).toContain(thai.verdicts.notes.no_evidence);
  expect(thai.shell.disclaimer).toBe(thai.verdicts.notes.not_advice);
});

it("has no sign that is special in a text: no tag and no straight quote", () => {
  // The same rule as test_texts_promise_nothing of the core, which only CI and `make test` run.
  for (const [name, text] of [...texts(english), ...texts(thai)]) {
    expect(text, name).not.toMatch(/[<']/);
  }
});

it("never promises a gain and never says what to buy or sell, in the texts and in the code", () => {
  const web = path.resolve(import.meta.dirname, "..");
  const names = globSync("{app,components,lib,i18n,messages,data,public}/**/*.{ts,tsx,json,csv}", { cwd: web });
  expect(names).toEqual(expect.arrayContaining(["messages/th.json", "components/privacy.tsx"]));
  for (const name of names) {
    expect(readFileSync(path.join(web, name), "utf8"), name).not.toMatch(/การันตี|ควรซื้อ|ควรขาย/);
  }
});
