import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_API_URL", "http://api.example.test"));

import { createSession } from "../lib/login/session";
import { onSignOut } from "../lib/login/signed-out";

const API = "http://api.example.test/api/v1/strategies";
type Answer = () => Response | Promise<Response>;

let window: EventTarget;
let document: EventTarget & { visibilityState: string };
let places: string[];
let asked: { url: string; init: RequestInit }[];
let answers: Record<string, Answer>;
let made: number;
let stops: (() => void)[];

beforeEach(() => {
  window = new EventTarget();
  document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  places = [];
  asked = [];
  made = 0;
  stops = [];
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("location", {
    pathname: "/en/markets",
    assign: (url: string) => places.push(url),
    replace: (url: string) => places.push(url),
  });
  answers = {
    "/api/token": () => Response.json({ token: `token-${++made}`, seconds: 600 }),
    [API]: () => Response.json({}),
    "/api/auth/csrf": () => Response.json({ csrfToken: "csrf" }),
    "/api/auth/signout": () => Response.json({ url: "http://127.0.0.1:3000/" }),
    "/api/auth/signin/github": () => Response.json({ url: "https://github.com/x" }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    asked.push({ url, init });
    init.signal?.throwIfAborted();
    const answer = await answers[url]?.();
    if (answer === undefined) {
      throw new Error("no such address");
    }
    return answer;
  });
});
afterEach(() => {
  stops.forEach((stop) => stop());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open() {
  const session = createSession();
  const seen: string[] = [];
  session.subscribe(() => seen.push(session.status()));
  stops.push(session.start());
  return { session, seen };
}
const become = (session: ReturnType<typeof createSession>, status: string) =>
  vi.waitFor(() => expect(session.status()).toBe(status));
const tokensSent = () =>
  asked.filter(({ url }) => url === API).map(({ init }) => new Headers(init.headers).get("authorization"));

it("sends the token only to the API, and no cookie with it", async () => {
  const { session } = open();
  await become(session, "accepted");
  expect(tokensSent()).toEqual(["Bearer token-1"]);
  expect(asked[1]?.init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
});

it("asks for a new token a minute before the old one ends", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { session } = open();
  await become(session, "accepted");
  vi.setSystemTime(Date.now() + 539_000);
  await session.askApi("/api/v1/strategies");
  vi.setSystemTime(Date.now() + 1000);
  await session.askApi("/api/v1/strategies");
  expect(tokensSent()).toEqual(["Bearer token-1", "Bearer token-1", "Bearer token-2"]);
});

it("tries once more after a 401, and only once", async () => {
  const { session } = open();
  await become(session, "accepted");
  let refusals = 1;
  answers[API] = () => new Response(null, { status: refusals-- > 0 ? 401 : 200 });
  expect((await session.askApi("/api/v1/strategies"))?.status).toBe(200);
  expect(tokensSent()).toEqual(["Bearer token-1", "Bearer token-1", "Bearer token-2"]);

  answers[API] = () => new Response(null, { status: 401 });
  asked = [];
  await session.check();
  expect(session.status()).toBe("refused");
  expect(tokensSent()).toHaveLength(2);
});

it.each([
  ["signed_out", "/api/token", 401],
  ["unreachable", "/api/token", 500],
  ["refused", API, 403],
  ["unreachable", API, 503],
])("shows %s when %s answers %i", async (status, url, code) => {
  answers[url] = () => new Response(null, { status: code });
  const { session } = open();
  await become(session, status);
  if (url === "/api/token") {
    expect(tokensSent()).toEqual([]);
  }
});

it("knows whether the server has a login", async () => {
  for (const [body, isOpen] of [[{ login: true }, true], [{ login: false }, false], [null, false]] as const) {
    answers["/api/token"] = () => Response.json(body, { status: 401 });
    const { session } = open();
    await become(session, "signed_out");
    expect(session.isLoginOpen()).toBe(isOpen);
  }
});

it("goes to GitHub", async () => {
  const { session } = open();
  await session.signIn();
  expect(places).toEqual(["https://github.com/x"]);
  const form = asked.find(({ url }) => url === "/api/auth/signin/github")?.init.body;
  expect(new URLSearchParams(form as URLSearchParams).get("callbackUrl")).toBe("/en/markets");
  answers["/api/auth/csrf"] = () => Promise.reject(new Error("offline"));
  await session.signIn();
  expect(session.status()).toBe("unreachable");
});

it("signs out in every tab", async () => {
  const [one, two] = [open(), open()];
  await become(one.session, "accepted");
  await become(two.session, "accepted");
  answers["/api/token"] = () => new Response(null, { status: 401 });
  await one.session.signOut();
  expect(one.session.status()).toBe("checking");
  await vi.waitFor(() => expect(places).toEqual(["/en", "/en"])); // both load a new page
  expect(two.session.status()).toBe("checking");
  asked = [];
  expect(await two.session.askApi("/api/v1/strategies")).toBeNull();
  expect(tokensSent()).toEqual([]);
});

it("says when signing out did not work", async () => {
  const [one, two] = [open(), open()];
  await become(one.session, "accepted");
  await become(two.session, "accepted");
  for (const answer of [
    () => Response.json({ url: "http://127.0.0.1:3000/?error=MissingCSRF" }),
    () => Promise.reject(new Error("offline")),
    () => new Response(null, { status: 500 }),
  ]) {
    answers["/api/auth/signout"] = answer;
    await one.session.signOut();
    expect(one.session.status()).toBe("sign_out_failed");
  }
  expect(places).toEqual([]);
  expect(two.session.status()).toBe("accepted");
});

it("forgets before the browser keeps the page for the back button", async () => {
  const { session } = open();
  await become(session, "accepted");
  window.dispatchEvent(new Event("pagehide"));
  expect(session.status()).toBe("checking");

  answers["/api/token"] = () => new Response(null, { status: 401 });
  asked = [];
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  await become(session, "signed_out");
  expect(tokensSent()).toEqual([]);
});

it("notices a session that ended elsewhere when the tab is opened again", async () => {
  const { session } = open();
  await become(session, "accepted");
  answers["/api/token"] = () => new Response(null, { status: 401 });
  document.dispatchEvent(new Event("visibilitychange"));
  await become(session, "expired");
  await session.check(); // still so, until somebody goes on
  expect(session.status()).toBe("expired");
  session.acceptEnd();
  await session.check();
  expect(session.status()).toBe("signed_out");
});

it("notices while it asks for data that the session ended", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { session } = open();
  await become(session, "accepted");
  answers["/api/token"] = () => new Response(null, { status: 401 });
  vi.setSystemTime(Date.now() + 600_000);
  expect(await session.askApi("/api/v1/strategies")).toBeNull();
  expect(session.status()).toBe("expired");
});

it.each(["/api/token", API])("is not expired when %s cannot be reached", async (url) => {
  const { session } = open();
  await become(session, "accepted");
  answers[url] = () => Promise.reject(new TypeError("offline"));
  document.dispatchEvent(new Event("visibilitychange"));
  await become(session, "unreachable");
});

it.each(["/api/token", API])("drops a late answer of %s after signing out", async (url) => {
  const late = Promise.withResolvers<Response>();
  answers[url] = () => late.promise;
  const { session, seen } = open();
  await vi.waitFor(() => expect(asked.at(-1)?.url).toBe(url));
  await session.signOut();
  late.resolve(Response.json({ token: "late", seconds: 600 }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(seen).not.toContain("accepted");
  answers["/api/token"] = () => new Response(null, { status: 401 });
  expect(await session.askApi("/api/v1/strategies")).toBeNull();
});

it("tells what a visitor brought to go, when somebody signs out here or in another tab", async () => {
  const gone = vi.fn();
  stops.push(onSignOut(gone));
  const { session } = open();
  await vi.waitFor(() => expect(session.status()).toBe("accepted"));
  delete answers["/api/token"];
  answers["/api/token"] = () => Response.json({ login: true }, { status: 401 });
  await session.check();
  expect(session.status()).toBe("expired");
  expect(gone).not.toHaveBeenCalled();
  await session.signOut();
  expect(gone).toHaveBeenCalled();
  gone.mockClear();
  const other = new BroadcastChannel("login");
  other.postMessage("signed-out");
  await vi.waitFor(() => expect(gone).toHaveBeenCalled());
  other.close();
});
