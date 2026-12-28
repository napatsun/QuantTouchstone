import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import { proxy } from "../proxy";
import { ORIGIN, setUp } from "./browser";

afterEach(() => vi.unstubAllEnvs());

const ask = (host: string, method = "GET") =>
  proxy(new NextRequest(`http://${host}/x?y=1`, { method, headers: { host } })).headers.get("refresh");

it("sends localhost to the address of the login", () => {
  setUp();
  expect(ask("localhost:3000")).toBe(`0; url=${ORIGIN}/x?y=1`);
  expect(ask("[::1]:3000")).toBe(`0; url=${ORIGIN}/x?y=1`);
  expect(ask("127.0.0.1:3000")).toBeNull();
  expect(ask("localhost:3000", "POST")).toBeNull();
});

it("changes nothing without the address, and nothing in hosted", () => {
  setUp({ WEB_ORIGIN: "" });
  expect(ask("localhost:3000")).toBeNull();
  setUp({ RUN_MODE: "hosted", WEB_ORIGIN: "https://web.example.test" });
  expect(ask("localhost:3000")).toBeNull();
});
