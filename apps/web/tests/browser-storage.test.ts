/**
 * /privacy says what this site keeps in a browser. These fail when the code keeps something else. They
 * know the names, not what is written about them, and of the libraries only Auth.js here, and next-themes in privacy.test.tsx.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ROWS, STORED } from "../lib/browser-storage";
import { COLORS_SCRIPT } from "../lib/colors";
import { Browser, GitHub, ORIGIN, setUp } from "./browser";

const WEB = path.resolve(import.meta.dirname, "..");
const CENTRE = "lib/browser-storage.ts";

/** Every way to keep something in a browser, also as a part of a text. */
const KEEPS =
  /\b(localStorage|sessionStorage|indexedDB|cookieStore|caches|Set-Cookie)\b/i;

/** The places in a file that could keep something. Comments do not count. */
function keepers(name: string, text: string): string[] {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isText = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
    const isCookie =
      (ts.isPropertyAccessExpression(node) && /\bdocument\.cookie$|\bcookies\.(set|delete)$/.test(node.getText())) ||
      (ts.isImportSpecifier(node) && node.name.text === "cookies") || // of next/headers
      (ts.isElementAccessExpression(node) && /\bcookie\b/.test(node.argumentExpression.getText())) ||
      (ts.isVariableDeclaration(node) && /\bcookie\b/.test(node.name.getText()) && node.initializer?.getText() === "document");
    if (isCookie || ((isText || ts.isIdentifier(node)) && KEEPS.test(node.text))) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${name}:${line + 1} ${text.split("\n")[line]?.trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const files = (folder: string): string[] =>
  readdirSync(path.join(WEB, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".d.ts"))
    .map((name) => path.join(folder, name));
const CODE = [
  ...["app", "components", "lib", "i18n"].flatMap(files),
  ...["proxy.ts", "instrumentation.ts", "next.config.ts"],
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("our own code", () => {
  it("opens a storage and writes a cookie only in one file", () => {
    expect(CODE).toContain(CENTRE);
    const found = CODE.filter((name) => name !== CENTRE).flatMap((name) =>
      keepers(name, readFileSync(path.join(WEB, name), "utf8")),
    );
    // It runs before the page is drawn, so it cannot import anything. It only reads.
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^lib\/colors\.ts:\d+ export const COLORS_SCRIPT = /);
    expect(COLORS_SCRIPT.match(/localStorage\.\w+\("\w+"\)/g)).toEqual(['localStorage.getItem("colors")']);
    expect(COLORS_SCRIPT.match(/localStorage/g)).toHaveLength(1);
  });

  it.each([
    'localStorage.setItem("fake", "1")',
    'window.sessionStorage["fake"] = "1"',
    'globalThis["localStorage"].fake = "1"',
    "const { sessionStorage: kept } = window",
    'document.cookie = "fake=1"',
    'document["cookie"] = "fake=1"',
    "const { cookie } = document",
    'answer.cookies.set("fake", "1")',
    'import { cookies } from "next/headers"; (await cookies()).set("fake", "1")',
    'headers.set("Set-Cookie", "fake=1")',
    'indexedDB.open("fake")',
    'caches.open("fake")',
    'eval(`localStorage.setItem("${name}", "1")`)',
  ])("would be found: %s", (line) => {
    expect(keepers("fake.ts", line)).not.toEqual([]);
  });

  it("is not found in a comment, and reading a cookie of a request is allowed", () => {
    expect(keepers("x.ts", '// localStorage\nrequest.cookies.get("x"); request.headers.get("cookie")')).toEqual([]);
  });
});

describe("the login", () => {
  const ofAuth = Object.keys(STORED).filter((name) => name.startsWith("authjs."));

  it.each(["local", "hosted"] as const)("Auth.js writes only the cookies of the list, in %s", async (mode) => {
    setUp({ RUN_MODE: mode, WEB_ORIGIN: mode === "hosted" ? "https://web.example.test" : ORIGIN });
    const browser = new Browser();
    const github = new GitHub();
    const start = await browser.submit("signin/github");
    const before = browser.written.length;
    await browser.comeBack(github.authorize(start));
    expect(browser.session).toBeDefined();
    await browser.submit("signout");

    const nameOf = (line: string) => line.split("=")[0]!.replace(/^__(Secure|Host)-/, "");
    expect([...new Set(browser.written.map(nameOf))].sort()).toEqual([...ofAuth].sort());

    // How long each is kept, as /privacy says it.
    const minutes = (line: string) => {
      const [, age] = /Max-Age=(\d+)/i.exec(line) ?? [];
      const [, until] = /Expires=([^;]+)/i.exec(line) ?? [];
      return age !== undefined ? Number(age) / 60 : until !== undefined ? (Date.parse(until) - Date.now()) / 60_000 : null;
    };
    const first = (name: string) => minutes(browser.written.find((line) => nameOf(line) === name)!);
    expect(before).toBeGreaterThan(0);
    expect(first("authjs.csrf-token")).toBeNull();
    expect(first("authjs.callback-url")).toBeNull();
    for (const name of ["authjs.state", "authjs.pkce.code_verifier"]) {
      expect(first(name)).toBeGreaterThan(14);
      expect(first(name)).toBeLessThanOrEqual(15);
    }
    expect(first("authjs.session-token")).toBeGreaterThan(7 * 24 * 60 - 1);
    expect(first("authjs.session-token")).toBeLessThanOrEqual(7 * 24 * 60);
  });
});

describe("the list", () => {
  it("is the table of spec 11, section 6", () => {
    const spec = readFileSync(path.join(WEB, "../../docs/specs/11-security-legal.md"), "utf8");
    const table = spec.split("**สิ่งที่เก็บในเบราว์เซอร์**")[1]!.split("\n\n")[1]!;
    const rows = table.split("\n").slice(2).map((row) => row.split("|").map((cell) => cell.trim()));
    const named = rows.flatMap(([, names = "", place = ""]) =>
      [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => [name!.replace(/<[^>]+>/, "<id>"), place.split(" ")[0]]),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(named.sort()).toEqual(Object.entries(STORED).map(([name, { place }]) => [name, place]).sort());
  });

  it("has a row of /privacy for every name, and no row without one", () => {
    expect([...new Set(Object.values(STORED).map(({ row }) => row))].sort()).toEqual([...ROWS].sort());
  });
});
