/** The Content-Security-Policy of the whole site (spec 11, section 4). Only proxy.ts sends it. */

import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The hashes of the inline scripts that `scripts/csp-hashes.mjs` found in the build. Static pages
 * cannot have a nonce, so each has its own list. `shared` are the scripts of the theme and of the
 * colors, which are on every page.
 */
export type Hashes = { shared: string[]; pages: Record<string, string[]> };

let found: Hashes | null = null;

/** Throws without the file: a build without hashes must not start with a weaker policy. */
export function readHashes(folder = process.cwd()): Hashes {
  found ??= JSON.parse(readFileSync(path.join(folder, ".next/csp-hashes.json"), "utf8")) as Hashes;
  return found;
}

export type Page = { path: string; nonce: string };

export function contentSecurityPolicy({ path: page, nonce }: Page, hashes: Hashes | null): string {
  const own = hashes?.pages[page];
  const scripts = own ?? [`nonce-${nonce}`, ...(hashes?.shared ?? [])];
  // Only `next dev`, which has no hashes, compiles in the browser and writes its styles into the page.
  const isDevelopment = hashes === null;
  const api = URL.parse(process.env.NEXT_PUBLIC_API_URL ?? "")?.origin;
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scripts.map((one) => `'${one}'`)].join(" ") +
      (isDevelopment ? " 'unsafe-eval'" : ""),
    `style-src 'self'${isDevelopment ? " 'unsafe-inline'" : ""}`,
    // Attributes cannot run anything. Menus and the hints of the charts need them.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    ["connect-src 'self'", ...(api === undefined ? [] : [api])].join(" "),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
