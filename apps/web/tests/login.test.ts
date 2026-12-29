import { spawnSync } from "node:child_process";
import path from "node:path";

import { decode, encode } from "@auth/core/jwt";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as tokenRoute from "../app/api/token/route";
import { isLoginReady, pageAfter } from "../lib/login/server";
import { Browser, GitHub, ORIGIN, OWNER, PRIVATE, SETTINGS, setUp } from "./browser";

const COOKIE = "authjs.session-token";
const DAY = 24 * 60 * 60 * 1000;
let logged: string[];

beforeEach(() => {
  setUp();
  logged = [];
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, name).mockImplementation((...parts) => void logged.push(parts.join(" ")));
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function loggedIn(): Promise<Browser> {
  const browser = new Browser();
  await browser.logIn(new GitHub());
  expect(browser.session).toBeDefined();
  return browser;
}

describe("the login", () => {
  it("lets the owner in and keeps only the number and the time", async () => {
    const github = new GitHub();
    const browser = new Browser();
    const start = new URL(await browser.submit("signin/github"));
    expect(start.searchParams.get("scope")).toBe("");
    expect(start.searchParams.get("code_challenge_method")).toBe("S256");
    expect(start.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback/github`);
    expect(await browser.comeBack(github.authorize(start.href))).toBe(`${ORIGIN}/`);

    const secret = SETTINGS.AUTH_SECRET;
    const content = await decode({ token: browser.session, secret, salt: COOKIE });
    expect(Object.keys(content ?? {}).sort()).toEqual(["exp", "iat", "jti", "sub"]);
    expect(content?.sub).toBe(OWNER);
    // The addresses of the email are never asked for.
    expect(github.asked).toEqual([
      "https://github.com/login/oauth/access_token",
      "https://api.github.com/user",
    ]);
  });

  it.each([
    ["local", COOKIE, false],
    ["hosted", `__Secure-${COOKIE}`, true],
  ] as const)("writes cookies for %s", async (mode, name, isSecure) => {
    setUp({ RUN_MODE: mode, WEB_ORIGIN: isSecure ? "https://web.example.test" : ORIGIN });
    const browser = await loggedIn();
    expect(browser.cookies.has(name)).toBe(true);
    for (const line of browser.written) {
      expect(line).toContain("HttpOnly");
      expect(line).toContain("SameSite=Lax");
      expect(line.includes("; Secure")).toBe(isSecure);
    }
    expect((await browser.token()).status).toBe(200);
  });

  it.each([
    ["somebody else", 4243, OWNER],
    ["nobody is the owner", 4242, ""],
    ["no number", null, OWNER],
    ["a text", OWNER, OWNER],
    ["an empty text and no owner", "", ""],
  ])("refuses: %s", async (_, id, owner) => {
    const github = new GitHub(id);
    const browser = new Browser();
    const back = github.authorize(await browser.submit("signin/github"));
    setUp({ OWNER_GITHUB_ID: owner });
    const page = await browser.comeBack(back);
    expect(page).toBe(owner === "" ? "" : `${ORIGIN}/?error=AccessDenied`);
    expect(browser.session).toBeUndefined();
    expect((await browser.token()).status).toBe(401);
  });

  it.each(["state", "pkce.code_verifier"])("needs the cookie of its own %s", async (name) => {
    const github = new GitHub();
    const [browser, other] = [new Browser(), new Browser()];
    const back = github.authorize(await browser.submit("signin/github"));
    await other.submit("signin/github");
    const cookie = `authjs.${name}`;
    const own = browser.cookies.get(cookie) ?? "";
    for (const wrong of [undefined, "x", other.cookies.get(cookie)]) {
      browser.cookies.delete(cookie);
      if (wrong !== undefined) {
        browser.cookies.set(cookie, wrong);
      }
      expect(await browser.comeBack(back)).toMatch(/\?error=/);
      expect(browser.session).toBeUndefined();
    }
    browser.cookies.set(cookie, own);
    expect(await browser.comeBack(back)).toBe(`${ORIGIN}/`);
  });

  it("refuses a changed state and an answer that nobody asked for", async () => {
    const github = new GitHub();
    const browser = new Browser();
    const back = github.authorize(await browser.submit("signin/github"));
    back.searchParams.set("state", "x");
    expect(await browser.comeBack(back)).toMatch(/\?error=/);
    expect(await new Browser().comeBack(back)).toMatch(/\?error=/);
    expect(github.asked).toEqual([]);
  });

  it("says when the user cancelled at GitHub", async () => {
    const browser = new Browser();
    const back = new GitHub().authorize(await browser.submit("signin/github"));
    back.searchParams.delete("code");
    back.searchParams.set("error", "access_denied");
    expect(await browser.comeBack(back)).toBe(`${ORIGIN}/?error=OAuthCallbackError`);
  });

  it("starts and ends only with the CSRF token of the page", async () => {
    const browser = await loggedIn();
    const { session } = browser;
    for (const form of [{}, { csrfToken: "x" }] as Record<string, string>[]) {
      for (const action of ["signin/github", "signout"]) {
        const to = (await browser.auth(action, form)).headers.get("location");
        expect(to).toBe(`${ORIGIN}/?error=MissingCSRF`);
      }
      expect(browser.session).toBe(session);
    }
    expect(await browser.submit("signout")).toBe(`${ORIGIN}/`);
    expect(browser.session).toBeUndefined();
    expect((await browser.token()).status).toBe(401);
  });

  it("goes only to a page of this site", async () => {
    expect(pageAfter("/x?y=1", ORIGIN)).toBe(`${ORIGIN}/x?y=1`);
    expect(pageAfter(`${ORIGIN}/x`, ORIGIN)).toBe(`${ORIGIN}/x`);
    const elsewhere = [
      ...["https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil.example"],
      ...["javascript:alert(1)", "http://127.0.0.1:3000.evil.example", "http://127.0.0.1:3001/"],
      ...["http://a@evil.example", "http://", `${ORIGIN}//evil.example`, "/.//evil.example"],
    ];
    for (const url of elsewhere) {
      expect(pageAfter(url, ORIGIN), url).toBe(ORIGIN);
    }
    expect(await new Browser().logIn(new GitHub(), "https://evil.example/x")).toBe(`${ORIGIN}/`);
  });

  it("has no other route", async () => {
    const browser = await loggedIn();
    for (const one of ["session", "providers", "error", "signin", "signout", "signin/github", "x"]) {
      expect((await browser.auth(one)).status, one).toBe(404);
    }
    for (const one of ["session", "callback/github", "signin", "csrf", "callback/credentials"]) {
      expect((await browser.auth(one, {})).status, one).toBe(404);
    }
  });

  it.each(["AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET", "OWNER_GITHUB_ID", "WEB_ORIGIN"] as const)(
    "is closed without %s",
    async (name) => {
      expect(isLoginReady()).toBe(true);
      setUp({ [name]: " " });
      expect(isLoginReady()).toBe(false);
      expect((await new Browser().auth("csrf")).status).toBe(404);
      expect((await new Browser().token()).status).toBe(401);
    },
  );

  it("writes nothing private into the log", async () => {
    const browser = await loggedIn();
    const token = ((await (await browser.token()).json()) as { token: string }).token;
    await new Browser().logIn(new GitHub(4243));
    await browser.auth("signout", {});
    await browser.comeBack(new URL(`${ORIGIN}/?code=made-up-code-0&state=x`));
    expect(logged).toContain("login: AccessDenied");
    const all = logged.join("\n");
    const secrets = [SETTINGS.API_JWT_SECRET, SETTINGS.AUTH_SECRET, SETTINGS.AUTH_GITHUB_SECRET];
    for (const one of [...PRIVATE, ...secrets, token, "made-up-code", "4242", "4243"]) {
      expect(all).not.toContain(one);
    }
  });
});

describe("/api/token", () => {
  it("makes a token of ten minutes with only the agreed claims", async () => {
    const answer = await (await loggedIn()).token();
    const { token, seconds } = (await answer.json()) as { token: string; seconds: number };
    expect(seconds).toBe(600);
    expect(decodeProtectedHeader(token)).toEqual({ alg: "HS256" });
    const { exp = 0, ...claims } = decodeJwt(token);
    expect(claims).toEqual({
      ...{ sub: OWNER, role: "owner" },
      ...{ iss: "quanttouchstone-web", aud: "quanttouchstone-api" },
    });
    expect(Math.abs(exp - Date.now() / 1000 - 600)).toBeLessThan(5);
  });

  it("cannot be kept or read by another site", async () => {
    expect(Object.keys(tokenRoute)).toEqual(["GET"]);
    const browser = await loggedIn();
    for (const one of [browser, new Browser()]) {
      const { headers } = await one.token({ origin: "https://evil.example" });
      expect(headers.get("cache-control")).toBe("no-store");
      expect([...headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual([]);
    }
  });

  it("ends 7 days after the login, however often it is asked", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-28T00:00:00Z"), toFake: ["Date"] });
    const browser = await loggedIn();
    const { session } = browser;
    const written = browser.written.length;
    for (let day = 1; day < 7; day += 1) {
      vi.setSystemTime(Date.now() + DAY);
      for (let i = 0; i < 5; i += 1) {
        expect((await browser.token()).status).toBe(200);
        expect((await browser.auth("session")).status).toBe(404);
      }
    }
    expect(browser.written.length).toBe(written); // no new cookie
    expect(browser.session).toBe(session);
    vi.setSystemTime(Date.now() + DAY - 1000);
    expect((await browser.token()).status).toBe(200);
    vi.setSystemTime(Date.now() + 1000);
    expect((await browser.token()).status).toBe(401);
  });

  it("looks at the number each time", async () => {
    const browser = await loggedIn();
    for (const owner of ["4243", "", " "]) {
      setUp({ OWNER_GITHUB_ID: owner });
      expect((await browser.token()).status).toBe(401);
    }
    setUp();
    expect((await browser.token()).status).toBe(200);
  });

  it("needs more than a session that can be read", async () => {
    const secret = SETTINGS.AUTH_SECRET;
    const contents = [{ error: "x" }, {}, { sub: "" }, { sub: "undefined" }, { email: OWNER }];
    for (const token of contents) {
      const browser = new Browser();
      browser.cookies.set(COOKIE, await encode({ token, secret, salt: COOKIE }));
      expect((await browser.token()).status, JSON.stringify(token)).toBe(401);
    }
    const others = [
      "x",
      await encode({ token: { sub: OWNER }, secret: "y".repeat(40), salt: COOKIE }),
      await encode({ token: { sub: OWNER }, secret, salt: "another-cookie" }),
    ];
    for (const value of others) {
      const browser = new Browser();
      browser.cookies.set(COOKIE, value);
      expect((await browser.token()).status).toBe(401);
    }
    const { session } = await loggedIn();
    const headers = { authorization: `Bearer ${session}` };
    expect((await new Browser().token(headers)).status).toBe(401);
  });

  it("gives the same 401 for every cause, so that nobody learns which one it was", async () => {
    const secret = SETTINGS.AUTH_SECRET;
    const withCookie = (value: string) => {
      const browser = new Browser();
      browser.cookies.set(COOKIE, value);
      return browser.token();
    };
    const old = await loggedIn();
    const answers = [
      await new Browser().token(),
      await withCookie("x"),
      await withCookie(await encode({ token: { sub: "4243" }, secret, salt: COOKIE })),
      await withCookie(await encode({ token: { sub: OWNER }, secret, salt: COOKIE, maxAge: -60 })),
    ];
    vi.setSystemTime(Date.now() + 31 * DAY);
    answers.push(await old.token());
    for (const answer of answers) {
      expect(answer.status).toBe(401);
      expect(await answer.text()).toBe('{"login":true}');
      expect(Object.fromEntries(answer.headers)).toEqual(Object.fromEntries(answers[0]?.headers ?? []));
    }
    setUp({ AUTH_GITHUB_ID: "" });
    expect(await (await new Browser().token()).json()).toEqual({ login: false });
  });

  it("ends when AUTH_SECRET is changed", async () => {
    const browser = await loggedIn();
    setUp({ AUTH_SECRET: "z".repeat(40) });
    expect((await browser.token()).status).toBe(401);
  });
});

/** Runs the check of the API itself, so that the two sides cannot drift apart. */
function askTheApi(token: string, env: Record<string, string>): string {
  const code = [
    "import sys",
    "from app.auth.token import need_owner",
    "from app.errors import ApiError",
    "try:",
    "    need_owner(['Bearer ' + sys.stdin.read()])",
    "    print('accepted')",
    "except ApiError as error:",
    "    print(error.code)",
  ].join("\n");
  const { stdout, stderr, status } = spawnSync("uv", ["run", "--no-sync", "python", "-c", code], {
    cwd: path.resolve(import.meta.dirname, "../../.."),
    env: { ...process.env, ...env },
    input: token,
    encoding: "utf8",
  });
  expect(stderr).toBe("");
  expect(status).toBe(0);
  return stdout.trim();
}

it("the API accepts the token of the web", { timeout: 60_000 }, async () => {
  const { API_JWT_SECRET } = SETTINGS;
  // Both sides cut the spaces around a value.
  setUp({ API_JWT_SECRET: `  ${API_JWT_SECRET}\t`, OWNER_GITHUB_ID: ` ${OWNER} ` });
  const { token } = (await (await (await loggedIn()).token()).json()) as { token: string };
  const api = { API_JWT_SECRET: `\t${API_JWT_SECRET} `, OWNER_GITHUB_ID: `${OWNER}  ` };
  expect(askTheApi(token, api)).toBe("accepted");
  expect(askTheApi(token, { ...api, OWNER_GITHUB_ID: "4243" })).toBe("OWNER_ONLY");
  expect(askTheApi(token, { ...api, API_JWT_SECRET: "z".repeat(40) })).toBe("UNAUTHENTICATED");
});
