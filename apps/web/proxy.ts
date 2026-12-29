import { type NextRequest, NextResponse } from "next/server";

import { COOKIE, firstLanguage, inLanguage, isLanguage } from "./i18n/languages";
import { contentSecurityPolicy, readHashes } from "./lib/csp";
import { setting } from "./lib/startup";

const isRead = ({ method }: NextRequest) => method === "GET" || method === "HEAD";

/**
 * A cookie belongs to one address. Somebody who opens localhost instead of 127.0.0.1 would come back
 * from GitHub to an address without the cookie, so they are sent to WEB_ORIGIN first.
 */
function toOwnAddress(request: NextRequest): NextResponse | null {
  const origin = setting("WEB_ORIGIN");
  if (setting("RUN_MODE") === "hosted" || origin === "" || !isRead(request)) {
    return null;
  }
  if (request.headers.get("host") === new URL(origin).host) {
    return null;
  }
  const address = origin + request.nextUrl.pathname + request.nextUrl.search;
  // Not a redirect: Next.js takes localhost and 127.0.0.1 for the same and cuts the address off, so
  // the browser would come here again without an end.
  return new NextResponse(`This site is at ${address}\n`, {
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store", Refresh: `0; url=${address}` },
  });
}

/** Written into the build by next.config.ts, because a host may keep `public` away from this code. */
const isFile = (address: string) =>
  (JSON.parse(process.env.PUBLIC_FILES ?? "[]") as string[]).includes(address);

/** Pages only. The API routes and the files in `public` have no language. */
function toLanguage(request: NextRequest): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  const [, first] = pathname.split("/");
  if (!isRead(request) || first === "api" || isLanguage(first) || isFile(pathname)) {
    return null;
  }
  const language = firstLanguage(
    request.cookies.get(COOKIE)?.value,
    request.headers.get("accept-language"),
  );
  return NextResponse.redirect(new URL(inLanguage(language, pathname) + search, request.url), {
    headers: { "Cache-Control": "no-store" },
  });
}

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const hashes = process.env.NODE_ENV === "production" ? readHashes() : null;
  const policy = contentSecurityPolicy({ path: request.nextUrl.pathname, nonce }, hashes);
  // Next.js reads the nonce out of the policy and writes it into the scripts of a dynamic page.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.set("X-Nonce", nonce);
  const answer =
    toOwnAddress(request) ?? toLanguage(request) ?? NextResponse.next({ request: { headers } });
  answer.headers.set("Content-Security-Policy", policy);
  return answer;
}

export const config = { matcher: "/((?!_next/).*)" };
