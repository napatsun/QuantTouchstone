import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contentSecurityPolicy, readHashes } from "../lib/csp";
import { findHashes } from "../scripts/csp-hashes.mjs";

const sha = (text: string) => `sha256-${createHash("sha256").update(text).digest("base64")}`;
const THEME = 'matchMedia("(prefers-color-scheme: dark)")';
const COLORS = "document.documentElement.dataset.colors=1";
const html = (...scripts: string[]) =>
  `<html><script src="/a.js" async=""></script>${scripts.map((one) => `<script>${one}</script>`).join("")}`;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "csp-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.unstubAllEnvs();
});

function build(
  pages: Record<string, string>,
  { revalidate = false as number | false, dynamicRoutes = {} } = {},
) {
  const routes: Record<string, object> = {};
  for (const [page, content] of Object.entries(pages)) {
    const file = path.join(folder, `server/app${page}.html`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    routes[page] = { initialRevalidateSeconds: revalidate };
  }
  writeFileSync(path.join(folder, "prerender-manifest.json"), JSON.stringify({ routes, dynamicRoutes }));
}
const GOOD = { "/th": html(COLORS, THEME, "one"), "/en": html(COLORS, THEME, "two") };

describe("the hashes of a build", () => {
  it("has every inline script of every page", () => {
    build({ ...GOOD, "/th/check": html(COLORS, THEME, `__next_f.push("${THEME}")`) });
    expect(findHashes(folder)).toEqual({
      shared: [sha(THEME), sha(COLORS)],
      pages: {
        "/th": [sha(COLORS), sha(THEME), sha("one")],
        "/en": [sha(COLORS), sha(THEME), sha("two")],
        "/th/check": [sha(COLORS), sha(THEME), sha(`__next_f.push("${THEME}")`)],
      },
    });
  });

  it.each([
    ["no script of the theme", { ...GOOD, "/th": html(COLORS, "one") }, {}, "0 scripts of the theme"],
    ["two of them", { ...GOOD, "/th": html(COLORS, THEME, `${THEME};`) }, {}, "2 scripts of the theme"],
    ["another one on one page", { ...GOOD, "/th": html(COLORS, `${THEME};`) }, {}, "not always the same"],
    ["no script of the colors", { ...GOOD, "/th": html(THEME) }, {}, "0 scripts of the colors"],
    ["no static first page", { "/th": html(COLORS, THEME) }, {}, "first page is not static"],
    ["a script without an end", { ...GOOD, "/th": "<script>x" }, {}, "cannot read"],
    ["no script at all", { ...GOOD, "/th": "<html>" }, {}, "cannot read"],
    ["an attribute with a script", { ...GOOD, "/th": `${html(COLORS, THEME)}<a onclick="x()">` }, {}, "attribute"],
    ["a page that is built again", GOOD, { revalidate: 60 }, "built again later"],
    ["pages kept later", GOOD, { dynamicRoutes: { "/[x]": { fallback: null } } }, "old nonce"],
  ])("fails with %s", (_, pages, options, message) => {
    build(pages, options);
    expect(() => findHashes(folder)).toThrow(message);
  });

  it("fails when a page has no file", () => {
    build(GOOD);
    rmSync(path.join(folder, "server/app/en.html"));
    expect(() => findHashes(folder)).toThrow("has no file");
  });
});

describe("the policy", () => {
  const hashes = { shared: ["sha256-theme"], pages: { "/th": ["sha256-theme", "sha256-one"] } };
  const scripts = (policy: string) => policy.split("; ").find((part) => part.startsWith("script-src "));

  it("allows no unsafe script in production", () => {
    for (const page of ["/th", "/th/nothing", "/api/token"]) {
      const policy = contentSecurityPolicy({ path: page, nonce: "once" }, hashes);
      expect(policy).not.toContain("unsafe-eval");
      expect(scripts(policy)).not.toContain("unsafe-inline");
      expect(policy.replace("style-src-attr 'unsafe-inline'", "")).not.toContain("unsafe-inline");
    }
  });

  it("has the hashes of a static page, and a nonce for a dynamic one", () => {
    const policy = (page: string) => scripts(contentSecurityPolicy({ path: page, nonce: "once" }, hashes));
    expect(policy("/th")).toBe("script-src 'self' 'sha256-theme' 'sha256-one'");
    expect(policy("/th/x")).toBe("script-src 'self' 'nonce-once' 'sha256-theme'");
  });

  it("closes everything else, and lets the page ask only the API", () => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test/some/path");
    expect(contentSecurityPolicy({ path: "/th", nonce: "" }, hashes).split("; ")).toEqual([
      "default-src 'self'",
      "script-src 'self' 'sha256-theme' 'sha256-one'",
      "style-src 'self'",
      "style-src-attr 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self' https://api.example.test",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ]);
  });

  it("does not start without the hashes", () => {
    expect(() => readHashes(folder)).toThrow("ENOENT");
    mkdirSync(path.join(folder, ".next"));
    writeFileSync(path.join(folder, ".next/csp-hashes.json"), JSON.stringify(hashes));
    expect(readHashes(folder)).toEqual(hashes);
  });
});
