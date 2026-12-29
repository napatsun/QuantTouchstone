import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { publicFiles } from "../lib/public-files";
import { proxy } from "../proxy";
import { ORIGIN, setUp } from "./browser";

afterEach(() => vi.unstubAllEnvs());

const HOST = new URL(ORIGIN).host;
type Options = { host?: string; method?: string; headers?: Record<string, string> };
const ask = (path: string, { host = HOST, method = "GET", headers = {} }: Options = {}) =>
  proxy(new NextRequest(`http://${host}${path}`, { method, headers: { host, ...headers } }));
const refresh = (host: string, method = "GET") => ask("/x?y=1", { host, method }).headers.get("refresh");
/** NextRequest writes 127.0.0.1 as localhost. Another host would stay in the text. */
const own = (address: string | null) => address?.replace(/^http:\/\/localhost:3000(?=\/)/, "") ?? null;
const place = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  own(ask(path, { headers, method }).headers.get("location"));

describe("the address of the login", () => {
  it("sends localhost to it, before any language", () => {
    setUp();
    expect(refresh("localhost:3000")).toBe(`0; url=${ORIGIN}/x?y=1`);
    expect(refresh("[::1]:3000")).toBe(`0; url=${ORIGIN}/x?y=1`);
    expect(ask("/x?y=1", { host: "localhost:3000" }).headers.get("location")).toBeNull();
    expect(refresh("127.0.0.1:3000")).toBeNull();
    expect(refresh("localhost:3000", "POST")).toBeNull();
  });

  it("changes nothing without the address, and nothing in hosted", () => {
    setUp({ WEB_ORIGIN: "" });
    expect(refresh("localhost:3000")).toBeNull();
    setUp({ RUN_MODE: "hosted", WEB_ORIGIN: "https://web.example.test" });
    expect(refresh("localhost:3000")).toBeNull();
  });
});

describe("the language", () => {
  it("goes to the same page and query, and stores nothing", () => {
    setUp();
    const answer = ask("/lab/backtest?a=1&b=%E0%B8%81");
    expect(answer.status).toBe(307);
    expect(own(answer.headers.get("location"))).toBe(`/th/lab/backtest?a=1&b=%E0%B8%81`);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("set-cookie")).toBeNull();
    expect(place("/?error=AccessDenied")).toBe(`/th?error=AccessDenied`);
  });

  it.each([
    ["the one that was chosen", { cookie: "NEXT_LOCALE=en", "accept-language": "th" }, "en"],
    ["the browser's, for a cookie of something else", { cookie: "NEXT_LOCALE=/x", "accept-language": "en" }, "en"],
    ["the first that exists here", { "accept-language": "de-DE,de;q=0.9,en-GB;q=0.8,th;q=0.7" }, "en"],
    ["the best and not the first", { "accept-language": "en;q=0.5, th-TH;q=0.9" }, "th"],
    ["not one with zero", { "accept-language": "en;q=0, *;q=0.5" }, "th"],
    ["Thai without anything", {}, "th"],
  ])("is %s", (_, headers, language) => {
    setUp();
    expect(place("/check", headers)).toBe(`/${language}/check`);
  });

  it("takes an address with a dot for a page, unless the file exists", () => {
    setUp();
    vi.stubEnv("PUBLIC_FILES", JSON.stringify(publicFiles()));
    expect(place("/x.y")).toBe("/th/x.y");
    expect(place("/lab/a.b?c=1", { "accept-language": "en" })).toBe("/en/lab/a.b?c=1");
    expect(place("/flags/none.svg")).toBe("/th/flags/none.svg");
    expect(publicFiles()).toEqual(expect.arrayContaining(["/flags/th.svg", "/samples/trades.csv"]));
    for (const file of publicFiles()) {
      expect(place(file), file).toBeNull();
    }
  });

  it("leaves the API, files and pages with a language alone", () => {
    setUp();
    vi.stubEnv("PUBLIC_FILES", JSON.stringify(publicFiles()));
    for (const path of ["/api/token", "/api/auth/callback/github?code=x", "/api", "/flags/th.svg", "/th", "/en/x"]) {
      expect(place(path), path).toBeNull();
    }
    expect(place("/check", {}, "POST")).toBeNull();
    expect(place("/thx")).toBe("/th/thx");
    expect(place("//evil.example.test/x")).toMatch(/^\/th\//);
  });
});

it("sends a policy with every answer, and a new nonce each time", () => {
  setUp();
  const policies = ["/th", "/", "/api/token"].map(
    (path) => ask(path).headers.get("content-security-policy") ?? "",
  );
  policies.push(ask("/x", { host: "localhost:3000" }).headers.get("content-security-policy") ?? "");
  const nonces = policies.map((policy) => /'nonce-([^']{24})'/.exec(policy)?.[1]);
  expect(new Set(nonces).size).toBe(4);
  expect(nonces).not.toContain(undefined);
  expect(policies.every((policy) => policy.includes("frame-ancestors 'none'"))).toBe(true);
});
