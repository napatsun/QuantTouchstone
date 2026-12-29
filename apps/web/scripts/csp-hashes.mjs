/** Runs after `next build`. Fails the build when it cannot account for every inline script. */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const hash = (script) => `sha256-${createHash("sha256").update(script).digest("base64")}`;

/** What tells the scripts that are the same on every page from the content of a page. */
const SHARED = { theme: "prefers-color-scheme", colors: "dataset.colors" };

/** The contents of the inline scripts of a page. */
export function inlineScripts(html, page) {
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  if (tags.length === 0 || tags.length !== (html.match(/<script\b/gi) ?? []).length) {
    throw new Error(`${page}: cannot read its scripts`);
  }
  if (/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script\b[\s\S]*?<\/script>/gi, ""))) {
    throw new Error(`${page}: has a script in an attribute, which no hash allows`);
  }
  return tags.filter(([, attributes]) => !/\ssrc=/.test(attributes)).map(([, , script]) => script);
}

export function findHashes(folder) {
  const read = (name) => readFileSync(path.join(folder, name), "utf8");
  const { routes, dynamicRoutes } = JSON.parse(read("prerender-manifest.json"));
  const later = Object.entries(dynamicRoutes).filter(([, { fallback }]) => fallback !== false);
  if (later.length > 0) {
    const names = later.map(([route]) => route).join(", ");
    throw new Error(`${names}: would keep pages with an old nonce. Make it dynamic or fully static`);
  }
  const pages = {};
  const shared = Object.fromEntries(Object.keys(SHARED).map((name) => [name, new Set()]));
  for (const [page, { initialRevalidateSeconds }] of Object.entries(routes)) {
    const file = `server/app${page === "/" ? "/index" : page}.html`;
    if (!existsSync(path.join(folder, file))) {
      throw new Error(`${page}: has no file ${file}`);
    }
    if (initialRevalidateSeconds !== false) {
      throw new Error(`${page}: is built again later, so its hashes would become wrong`);
    }
    const scripts = inlineScripts(read(file), page);
    pages[page] = [...new Set(scripts.map(hash))];
    if (/^\/(th|en)(\/|$)/.test(page)) {
      // The others are the content of the page as data, which Next.js pushes to `__next_f`.
      const own = scripts.filter((script) => !script.includes("__next_f"));
      for (const [name, mark] of Object.entries(SHARED)) {
        const found = own.filter((script) => script.includes(mark));
        if (found.length !== 1) {
          throw new Error(`${page}: has ${found.length} scripts of the ${name} instead of 1`);
        }
        shared[name].add(hash(found[0]));
      }
    }
  }
  if (pages["/th"] === undefined || pages["/en"] === undefined) {
    throw new Error("the first page is not static");
  }
  for (const [name, found] of Object.entries(shared)) {
    if (found.size !== 1) {
      throw new Error(`the script of the ${name} is not always the same`);
    }
  }
  return { shared: Object.values(shared).flatMap((found) => [...found]), pages };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = path.resolve(".next");
  const hashes = findHashes(folder);
  writeFileSync(path.join(folder, "csp-hashes.json"), JSON.stringify(hashes));
  console.log(`CSP: hashes for ${Object.keys(hashes.pages).length} static pages`);
}
