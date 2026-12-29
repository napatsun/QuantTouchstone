// @vitest-environment jsdom
// @vitest-environment-options { "url": "http://127.0.0.1:3000/th" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;
const API = "http://api.example.test";
const META = { sources: [], as_of: null, freshness: null, is_demo: true, warnings: [] };

type Sent = { url: string; method: string; headers: Headers; body: BodyInit | null | undefined };
let sent: Sent[];
let answer: (url: string) => Response | Promise<Response>;
let client: typeof import("../lib/api/client");
let session: typeof import("../lib/login/session").session;

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_URL", API);
  localStorage.clear();
  sessionStorage.clear();
  sent = [];
  answer = () => Response.json({ data: [], meta: META });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (url === "/api/token") {
      return Response.json({ token: `token-${sent.length}`, seconds: 600 });
    }
    sent.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers), body: init.body });
    expect(init).toMatchObject({ cache: "no-store", credentials: "omit", redirect: "error" });
    return answer(url);
  });
  client = await import("../lib/api/client");
  ({ session } = await import("../lib/login/session"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const family = { name: "x" } as never;
const read = (who: "demo" | "mine" = "demo") => client.unwrap(client.api[who].GET("/api/v1/strategies"));
const lastId = () => sent.at(-1)?.headers.get("x-demo-session");

describe("the demo", () => {
  it("sends one random UUID, and never a token", async () => {
    await session.check();
    await read();
    await read();
    const [one, two] = sent.slice(-2);
    expect(one?.headers.get("x-demo-session")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-/);
    expect(two?.headers.get("x-demo-session")).toBe(one?.headers.get("x-demo-session"));
    expect(one?.headers.has("authorization")).toBe(false);
  });

  it("gets a new one after a day of only reading", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await read();
    const first = lastId();
    vi.setSystemTime(Date.now() + DAY - 1000);
    await read();
    expect(lastId()).toBe(first);
    vi.setSystemTime(Date.now() + 1000);
    await read();
    expect(lastId()).not.toBe(first);
  });

  it.each([
    [201, "a family", true],
    [202, "a job", true],
    [200, "a preview", false],
    [422, "nothing", false],
  ])("counts the day again after a %i, which made %s", async (status, _, isKept) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await read();
    const first = lastId();
    vi.setSystemTime(Date.now() + DAY - 1000);
    answer = () => Response.json({ data: {}, meta: META }, { status });
    await client.api.demo.POST("/api/v1/families", { body: family });
    expect(lastId()).toBe(first);
    vi.setSystemTime(Date.now() + DAY - 1000);
    await read().catch(() => undefined);
    expect(lastId() === first).toBe(isKept);
  });

  it.each(["", "x", "not-a-uuid 99999999999999", "<b> 99999999999999"])(
    "replaces what is not one: %o",
    async (value) => {
      localStorage.setItem("X-Demo-Session", value);
      await read();
      expect(lastId()).toMatch(/^[0-9a-f-]{36}$/);
    },
  );

  it("works without a storage", async () => {
    const broken = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(broken);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(broken);
    await read();
    const first = lastId();
    await read();
    expect(lastId()).toBe(first);
  });
});

describe("the owner", () => {
  it("sends the token and no X-Demo-Session, with the body", async () => {
    await client.api.mine.POST("/api/v1/families", { body: family });
    const [one] = sent;
    expect(one?.headers.get("authorization")).toBe("Bearer token-0");
    expect(one?.headers.has("x-demo-session")).toBe(false);
    expect(one?.headers.get("content-type")).toBe("application/json");
    expect(one?.body).toBeDefined();
    expect(localStorage.length).toBe(0);
  });

  it.each([
    ["GET", 2],
    ["POST", 1],
  ])("sends a %s %i times when the API refuses the token", async (method, times) => {
    answer = () => new Response(null, { status: 401 });
    await session.askApi("/api/v1/families", { method });
    expect(sent).toHaveLength(times);
  });

  it("gets nothing, and never the demo, without a login", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    await expect(read("mine")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    await expect(read("mine")).rejects.toMatchObject({ reason: "no_answer" });
  });
});

describe("an answer that is an error", () => {
  it("has the code, the details and the ID of the request", async () => {
    const error = { code: "NOT_FOUND", message_key: "errors.not_found", details: { a: 1 }, request_id: "r-1" };
    answer = () => Response.json({ error }, { status: 404 });
    await expect(read()).rejects.toMatchObject({
      reason: "answer",
      status: 404,
      code: "NOT_FOUND",
      details: { a: 1 },
      requestId: "r-1",
      canRetry: false,
    });
  });

  it("takes the ID from the header when the body is not ours", async () => {
    answer = () => new Response("<html>", { status: 500, headers: { "X-Request-ID": "r-2" } });
    await expect(read()).rejects.toMatchObject({ code: null, requestId: "r-2", canRetry: true });
  });
});
