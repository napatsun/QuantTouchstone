import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as modeRoute } from "../app/api/mode/route";

const API = "http://api.example.test";
const DATA = `${API}/api/v1/strategies`;
const HEALTH = `${API}/healthz`;
const never = () => new Promise<Response>(() => undefined);
const refuse = () => Promise.reject(new TypeError("no connection"));
const page = (status: number) => () => new Response("<html>a page of the host", { status });

let asked: string[];
let answers: Record<string, (init: RequestInit) => Response | Promise<Response>>;
let server: typeof import("../lib/api/server");
let Problem: typeof import("../lib/api/problem").Problem;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_URL", API);
  asked = [];
  answers = {
    "/api/mode": () => Response.json({ mode: "hosted" }),
    [HEALTH]: () => Response.json({ status: "ok" }),
    [DATA]: () => Response.json({ data: 1 }),
  };
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    asked.push(url);
    const { signal } = init;
    signal?.throwIfAborted();
    const stopped = new Promise<Response>((_, reject) =>
      signal?.addEventListener("abort", () => reject(signal.reason)),
    );
    return Promise.race([Promise.resolve().then(() => answers[url]!(init)), stopped]);
  });
  server = await import("../lib/api/server");
  ({ Problem } = await import("../lib/api/problem"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Asks, and keeps what came of it. */
function open(init: RequestInit = {}) {
  const seen: { status?: number; problem?: unknown } = {};
  server.reach("/api/v1/strategies", init).then(
    ({ status }) => (seen.status = status),
    (problem: unknown) => (seen.problem = problem),
  );
  return seen;
}
const count = (url: string) => asked.filter((one) => one === url).length;
const after = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

describe("GET /api/mode", () => {
  it.each([
    ["local", "local"],
    ["hosted", "hosted"],
    [" hosted ", "hosted"],
  ])("says only the mode: %s", async (value, mode) => {
    vi.stubEnv("RUN_MODE", value);
    const answer = modeRoute();
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
    expect(await answer.text()).toBe(`{"mode":"${mode}"}`);
  });
});

describe("the API", () => {
  it("has its time for a slow POST on this computer, which is never sent twice", async () => {
    answers["/api/mode"] = () => Response.json({ mode: "local" });
    answers[DATA] = () => new Promise((resolve) => setTimeout(() => resolve(new Response(null, { status: 202 })), 31_000));
    const seen = open({ method: "POST" });
    await after(30);
    expect(seen).toEqual({});
    await after(2);
    expect(seen.status).toBe(202);
    expect(count(DATA)).toBe(1);
  });

  it("is not asked about its mode while it answers", async () => {
    const seen = open();
    await after(0);
    expect(seen).toEqual({ status: 200 });
    await after(120);
    expect(asked).toEqual([DATA]);
  });

  it.each([
    ["local", () => Response.json({ mode: "local" })],
    ["not known, because the question failed", refuse],
    ["not known, because of an error", () => new Response(null, { status: 500 })],
    ["not known, because of another answer", () => Response.json({ mode: "x" })],
  ])("fails at once when the mode is %s", async (_, mode) => {
    answers["/api/mode"] = mode;
    answers[DATA] = refuse;
    const seen = open();
    await after(0);
    expect(seen.problem).toEqual(new Problem("no_answer"));
    expect(server.isWaking()).toBe(false);
    expect(count(HEALTH)).toBe(0);
    expect(count(DATA)).toBe(1);
  });

  it("is asked again about its mode after that question failed", async () => {
    answers["/api/mode"] = refuse;
    answers[DATA] = refuse;
    open();
    await after(0);
    answers["/api/mode"] = () => Response.json({ mode: "hosted" });
    answers[HEALTH] = refuse;
    open();
    await after(0);
    expect(server.isWaking()).toBe(true);
  });

  it("waits for a long calculation in local without a word", async () => {
    answers["/api/mode"] = () => Response.json({ mode: "local" });
    const late = Promise.withResolvers<Response>();
    answers[DATA] = () => late.promise;
    const seen = open();
    await after(120);
    expect(seen).toEqual({});
    expect(count(HEALTH)).toBe(0);
    late.resolve(Response.json({}));
    await after(0);
    expect(seen).toEqual({ status: 200 });
  });
});

describe("the API in hosted", () => {
  it.each(["GET", "POST"])("is slow but works: %s goes on, once", async (method) => {
    const late = Promise.withResolvers<Response>();
    let signal: AbortSignal | null | undefined;
    answers[DATA] = (init) => ((signal = init.signal), late.promise);
    const seen = open({ method });
    await after(4.9);
    expect(asked).toEqual([DATA]);
    await after(200);
    expect(count(HEALTH)).toBe(1);
    expect(count(DATA)).toBe(1);
    expect(server.isWaking()).toBe(false);
    expect(signal?.aborted).toBe(false);
    expect(seen).toEqual({});
    late.resolve(Response.json({}));
    await after(0);
    expect(seen).toEqual({ status: 200 });
  });

  it.each([
    ["no connection", refuse],
    ["a 502 that is not ours", page(502)],
    ["a 503 that is not ours", page(503)],
    ["a 504 that is not ours", page(504)],
  ])("wakes up after %s, and a GET is sent once more", async (_, answer) => {
    answers[DATA] = answer;
    answers[HEALTH] = refuse;
    const seen = open();
    await after(0);
    expect(server.isWaking()).toBe(true);
    await after(29);
    expect(count(DATA)).toBe(1);
    expect(count(HEALTH)).toBe(6);
    answers[HEALTH] = () => Response.json({ status: "ok" });
    answers[DATA] = () => Response.json({});
    await after(1);
    expect(seen).toEqual({ status: 200 });
    expect(count(DATA)).toBe(2);
    expect(server.isWaking()).toBe(false);
  });

  it.each(["POST", "PUT", "DELETE"])("wakes up, but %s is never sent again", async (method) => {
    answers[DATA] = page(502);
    const seen = open({ method });
    await after(1);
    expect(seen.problem).toEqual(new Problem("unsure"));
    await after(200);
    expect(count(DATA)).toBe(1);
  });

  it("is waking when neither the request nor /healthz is answered", async () => {
    answers[DATA] = never;
    answers[HEALTH] = never;
    open();
    await after(9.9);
    expect(server.isWaking()).toBe(false);
    await after(0.2);
    expect(server.isWaking()).toBe(true);
    expect(count(DATA)).toBe(1);
  });

  it("goes on with the first answer when the host kept the request", async () => {
    const late = Promise.withResolvers<Response>();
    answers[DATA] = () => late.promise;
    answers[HEALTH] = never;
    const seen = open({ method: "POST" });
    await after(40);
    expect(server.isWaking()).toBe(true);
    late.resolve(Response.json({}, { status: 202 }));
    await after(0);
    expect(seen).toEqual({ status: 202 });
    expect(server.isWaking()).toBe(false);
    const before = asked.length;
    await after(120);
    expect(asked.length).toBe(before);
  });

  /** Neither is answered at first. Then the server wakes up, and only /healthz is. */
  async function wakeInSilence(method: string) {
    const first = Promise.withResolvers<Response>();
    const signals: (AbortSignal | null | undefined)[] = [];
    answers[DATA] = (init) => (signals.push(init.signal), first.promise);
    answers[HEALTH] = never;
    const seen = open({ method });
    await after(10);
    expect(server.isWaking()).toBe(true);
    answers[HEALTH] = () => Response.json({ status: "ok" });
    await after(5);
    expect(server.isWaking()).toBe(false);
    return { first, signals, seen };
  }

  it("sends a GET once more when the first is still silent 5 seconds after waking", async () => {
    const { signals, seen } = await wakeInSilence("GET");
    await after(4.9);
    expect(count(DATA)).toBe(1);
    expect(signals[0]?.aborted).toBe(false);
    answers[DATA] = () => Response.json({}, { status: 203 });
    await after(0.2);
    expect(signals[0]?.aborted).toBe(true);
    expect(seen).toEqual({ status: 203 });
    await after(3600);
    expect(count(DATA)).toBe(2);
  });

  it("sends a silent GET only once more, also when that fails", async () => {
    const { seen } = await wakeInSilence("GET");
    answers[DATA] = refuse;
    await after(5.1);
    expect(seen.problem).toEqual(new Problem("no_answer"));
    await after(3600);
    expect(count(DATA)).toBe(2);
  });

  it.each(["POST", "PUT", "DELETE"])(
    "is unsure about a %s that is still silent 30 seconds after waking",
    async (method) => {
      const { signals, seen } = await wakeInSilence(method);
      await after(29.9);
      expect(seen).toEqual({});
      expect(signals[0]?.aborted).toBe(false);
      await after(0.2);
      expect(seen.problem).toEqual(new Problem("unsure"));
      expect(signals[0]?.aborted).toBe(true);
      await after(3600);
      expect(count(DATA)).toBe(1);
    },
  );

  it.each([
    ["GET", 4.9],
    ["POST", 29.9],
  ] as const)("takes the first answer of a %s that comes in time after waking", async (method, wait) => {
    const { first, seen } = await wakeInSilence(method);
    await after(wait);
    first.resolve(Response.json({}));
    await after(0);
    expect(seen).toEqual({ status: 200 });
    await after(3600);
    expect(count(DATA)).toBe(1);
  });

  it.each([
    ["GET", refuse, "no_answer", 0],
    ["GET", never, "no_answer", 10],
    ["POST", never, "unsure", 10],
  ] as const)("gives up after 90 seconds: %s %o", async (method, answer, reason, begins) => {
    let signal: AbortSignal | null | undefined;
    answers[DATA] = (init) => ((signal = init.signal), answer());
    answers[HEALTH] = page(503);
    if (begins > 0) {
      answers[HEALTH] = never;
    }
    const seen = open({ method });
    await after(begins + 89);
    expect(seen).toEqual({});
    expect(server.isWaking()).toBe(true);
    await after(1.1);
    expect(seen.problem).toEqual(new Problem(reason));
    expect(server.isWaking()).toBe(false);
    expect(count(DATA)).toBe(1);
    expect(signal?.aborted).toBe(answer === never);
    const before = asked.length;
    await after(120);
    expect(asked.length).toBe(before);
  });

  it("is woken once for all requests of a page", async () => {
    answers[DATA] = refuse;
    answers[HEALTH] = refuse;
    const all = [open(), open(), open()];
    await after(4);
    expect(count(HEALTH)).toBe(1);
    answers[HEALTH] = () => Response.json({ status: "ok" });
    answers[DATA] = () => Response.json({});
    await after(1);
    expect(all).toEqual([{ status: 200 }, { status: 200 }, { status: 200 }]);
  });

  it("shows an error of ours at once, also a 503", async () => {
    const body = { error: { code: "DATABASE_UNAVAILABLE", details: {}, request_id: "r" } };
    answers[DATA] = () => Response.json(body, { status: 503 });
    const seen = open();
    await after(0);
    expect(seen).toEqual({ status: 503 });
    expect(asked).toEqual([DATA]);
  });

  it("does not ask again for a page that is gone", async () => {
    answers[DATA] = refuse;
    answers[HEALTH] = refuse;
    const leaving = new AbortController();
    const seen = open({ signal: leaving.signal });
    await after(1);
    leaving.abort(new Error("gone"));
    answers[HEALTH] = () => Response.json({ status: "ok" });
    await after(10);
    expect(seen.problem).toEqual(new Error("gone"));
    expect(count(DATA)).toBe(1);
  });
});
