/** Runs after `next build`. Fails the build when it cannot account for every inline script. */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const hash = (script) => `sha256-${createHash("sha256").update(script).digest("base64")}`;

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
  const themes = new Set();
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
      const theme = scripts.filter(
        (script) => script.includes("prefers-color-scheme") && !script.includes("__next_f"),
      );
      if (theme.length !== 1) {
        throw new Error(`${page}: has ${theme.length} scripts of the theme instead of 1`);
      }
      themes.add(hash(theme[0]));
    }
  }
  if (pages["/th"] === undefined || pages["/en"] === undefined || themes.size !== 1) {
    throw new Error("the first page is not static, or the script of the theme is not always the same");
  }
  return { shared: [...themes], pages };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = path.resolve(".next");
  const hashes = findHashes(folder);
  writeFileSync(path.join(folder, "csp-hashes.json"), JSON.stringify(hashes));
  console.log(`CSP: hashes for ${Object.keys(hashes.pages).length} static pages`);
}
