import { spawnSync } from "node:child_process";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkEnvironment } from "../lib/startup";

const GOOD = "g".repeat(32);
const REQUIRED = {
  local: ["API_JWT_SECRET", "AUTH_SECRET"],
  hosted: ["API_JWT_SECRET", "AUTH_SECRET", "VISITOR_TICKET_SECRET", "VISITOR_HASH_SECRET"],
};

function environment(mode: keyof typeof REQUIRED): Record<string, string> {
  return { RUN_MODE: mode, WEB_ORIGIN: mode === "hosted" ? "https://web.example.test" : "", ...Object.fromEntries(REQUIRED[mode].map((name) => [name, GOOD])) };
}

describe.each(["local", "hosted"] as const)("RUN_MODE=%s", (mode) => {
  it("accepts secrets of exactly 32 bytes", () => {
    expect(() => checkEnvironment(environment(mode))).not.toThrow();
  });

  it.each(REQUIRED[mode])("refuses a bad %s", (name) => {
    const short = "x".repeat(31);
    const env = environment(mode);
    expect(() => checkEnvironment({ ...env, [name]: undefined })).toThrow(`${name} is empty`);
    expect(() => checkEnvironment({ ...env, [name]: "" })).toThrow(`${name} is empty`);
    expect(() => checkEnvironment({ ...env, [name]: " ".repeat(40) })).toThrow(`${name} is empty`);
    // The exact message, so the value cannot be in it.
    expect(() => checkEnvironment({ ...env, [name]: short })).toThrow(
      new Error(`${name} is shorter than 32 bytes`),
    );
  });
});

it("counts bytes, not characters", () => {
  const thai = "ก".repeat(11); // 33 bytes
  expect(() => checkEnvironment({ API_JWT_SECRET: thai, AUTH_SECRET: thai })).not.toThrow();
});

it("refuses an unknown RUN_MODE", () => {
  expect(() => checkEnvironment({ ...environment("local"), RUN_MODE: "Hosted" })).toThrow("RUN_MODE");
});

it.each(["ALPACA_API_KEY_ID", "ALPACA_API_SECRET_KEY", "FINNHUB_API_KEY"])(
  "refuses %s in hosted",
  (name) => {
    expect(() => checkEnvironment({ ...environment("local"), [name]: "not-shown" })).not.toThrow();
    expect(() => checkEnvironment({ ...environment("hosted"), [name]: " " })).not.toThrow();
    expect(() => checkEnvironment({ ...environment("hosted"), [name]: "not-shown" })).toThrow(
      new Error(`${name} must not be set when RUN_MODE is hosted`),
    );
  },
);

it("takes a number or nothing as the owner", () => {
  for (const value of ["", " ", "4242", " 4242 "]) {
    const env = { ...environment("local"), OWNER_GITHUB_ID: value };
    expect(() => checkEnvironment(env)).not.toThrow();
  }
  for (const value of ["not-shown", "42 42", "-1", "4.2", "๔๒", "²", "4242\nx"]) {
    const env = { ...environment("local"), OWNER_GITHUB_ID: value };
    expect(() => checkEnvironment(env)).toThrow(
      new Error("OWNER_GITHUB_ID must be the number of a GitHub account, not its name"),
    );
  }
});

it("takes only the address of a site as WEB_ORIGIN", () => {
  for (const value of ["", "http://127.0.0.1:3000", " http://localhost:3000 ", "https://a.test"]) {
    expect(() => checkEnvironment({ ...environment("local"), WEB_ORIGIN: value })).not.toThrow();
  }
  const wrong = ["http://127.0.0.1:3000/", "127.0.0.1:3000", "*", "https://a.test/x", "ftp://a.test"];
  for (const value of wrong) {
    expect(() => checkEnvironment({ ...environment("local"), WEB_ORIGIN: value })).toThrow("WEB_ORIGIN");
  }
  for (const value of ["", "http://a.test", "https://a.test/"]) {
    expect(() => checkEnvironment({ ...environment("hosted"), WEB_ORIGIN: value })).toThrow("WEB_ORIGIN");
  }
});

it("next dev exits when a secret is too short", { timeout: 30_000 }, () => {
  const web = path.resolve(import.meta.dirname, "..");
  const short = "x".repeat(31);
  const result = spawnSync(
    process.execPath,
    ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "0"],
    {
      cwd: web,
      env: { ...process.env, ...environment("local"), AUTH_SECRET: short, NODE_ENV: "development" },
      encoding: "utf8",
      timeout: 25_000,
    },
  );
  const output = result.stdout + result.stderr;
  expect(output).toContain("AUTH_SECRET is shorter than 32 bytes");
  expect(output).not.toContain(short);
  expect(result.status).toBeGreaterThan(0);
});
