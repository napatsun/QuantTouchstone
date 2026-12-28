/** The login of the owner with GitHub (spec 05, section 1; 11, section 2). Runs on the server only. */

import { Auth, type AuthConfig } from "@auth/core";
import { getToken } from "@auth/core/jwt";
import GitHub from "@auth/core/providers/github";
import { SignJWT } from "jose";

import { setting } from "../startup";

const BASE = "/api/auth";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
export const TOKEN_SECONDS = 10 * 60;
// The same as in apps/api/app/auth/token.py.
const ISSUER = "quanttouchstone-web";
const AUDIENCE = "quanttouchstone-api";

/**
 * What a browser may ask of Auth.js. Its /session is not here, because every call of it would start
 * the 7 days again.
 */
const OPEN = new Set([
  `GET ${BASE}/csrf`,
  `POST ${BASE}/signin/github`,
  `GET ${BASE}/callback/github`,
  `POST ${BASE}/signout`,
]);

const isHosted = () => setting("RUN_MODE") === "hosted";

/** Without one of these nobody can log in. The demo still works. */
export function isLoginReady(): boolean {
  const names = ["AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET", "OWNER_GITHUB_ID", "WEB_ORIGIN"];
  return names.every((name) => setting(name) !== "");
}

/** Empty matches nobody. */
function isOwner(id: unknown): boolean {
  const owner = setting("OWNER_GITHUB_ID");
  return owner !== "" && id === owner;
}

/** Only a page of this site. */
export function pageAfter(url: string, origin: string): string {
  const target = URL.parse(url, origin);
  return target?.origin === origin && !target.pathname.startsWith("//") ? target.href : origin;
}

function config(): AuthConfig {
  return {
    basePath: BASE,
    secret: setting("AUTH_SECRET"),
    trustHost: true, // the address is always WEB_ORIGIN, see `handleLogin`
    useSecureCookies: isHosted(),
    session: { strategy: "jwt", maxAge: SESSION_SECONDS },
    pages: { signIn: "/", error: "/" },
    providers: [
      GitHub({
        clientId: setting("AUTH_GITHUB_ID"),
        clientSecret: setting("AUTH_GITHUB_SECRET"),
        checks: ["pkce", "state"],
        authorization: { params: { scope: "" } },
        // Everything but the number is dropped here: no name, no email, no picture.
        userinfo: {
          async request({ tokens }: { tokens: { access_token?: string } }) {
            const answer = await fetch("https://api.github.com/user", {
              headers: { Authorization: `Bearer ${tokens.access_token}`, "User-Agent": "web" },
              cache: "no-store",
            });
            const { id } = (await answer.json()) as { id?: unknown };
            return { id: Number.isSafeInteger(id) ? String(id) : "" };
          },
        },
        profile: ({ id }) => ({ id: String(id) }),
      }),
    ],
    callbacks: {
      signIn: ({ profile }) => isOwner(profile?.id),
      // The whole content of the cookie. Auth.js adds `iat`, the time of the login.
      jwt: ({ profile }) => ({ sub: String(profile?.id) }),
      redirect: ({ url, baseUrl }) => pageAfter(url, baseUrl),
    },
    // Only the kind of an error: its text can have parts of the answer of GitHub.
    logger: {
      error: (error) => console.error(`login: ${"type" in error ? error.type : "Error"}`),
      warn: () => {},
      debug: () => {},
    },
  };
}

export async function handleLogin(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  if (!isLoginReady() || !OPEN.has(`${request.method} ${pathname}`)) {
    return Response.json(null, { status: 404 });
  }
  // `next dev` changes 127.0.0.1 to localhost in `request.url`, and GitHub compares the address.
  return Auth(new Request(setting("WEB_ORIGIN") + pathname + search, request), config());
}

/** For the API. Null: no session, one that is over, or one of somebody who is not the owner now. */
export async function ownerToken(cookie: string | null): Promise<string | null> {
  if (cookie === null) {
    return null;
  }
  const session = await getToken({
    req: { headers: new Headers({ cookie }) },
    secret: setting("AUTH_SECRET"),
    secureCookie: isHosted(),
  });
  const now = Math.floor(Date.now() / 1000);
  if (!session?.sub || !isOwner(session.sub) || !session.iat) {
    return null;
  }
  if (now >= session.iat + SESSION_SECONDS) {
    return null;
  }
  return new SignJWT({ role: "owner" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(session.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(now + TOKEN_SECONDS)
    .sign(new TextEncoder().encode(setting("API_JWT_SECRET")));
}
