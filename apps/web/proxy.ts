import { type NextRequest, NextResponse } from "next/server";

import { setting } from "./lib/startup";

/**
 * A cookie belongs to one address. Somebody who opens localhost instead of 127.0.0.1 would come back
 * from GitHub to an address without the cookie, so they are sent to WEB_ORIGIN first.
 */
export function proxy(request: NextRequest): NextResponse {
  const origin = setting("WEB_ORIGIN");
  const isPage = request.method === "GET" || request.method === "HEAD";
  if (setting("RUN_MODE") === "hosted" || origin === "" || !isPage) {
    return NextResponse.next();
  }
  if (request.headers.get("host") === new URL(origin).host) {
    return NextResponse.next();
  }
  const address = origin + request.nextUrl.pathname + request.nextUrl.search;
  // Not a redirect: Next.js takes localhost and 127.0.0.1 for the same and cuts the address off, so
  // the browser would come here again without an end.
  return new NextResponse(`This site is at ${address}\n`, {
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store", Refresh: `0; url=${address}` },
  });
}

export const config = { matcher: "/((?!_next/).*)" };
