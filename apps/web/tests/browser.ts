/** A browser and a GitHub that are made up. Nothing here reaches the network. */

import { createHash } from "node:crypto";

import { vi } from "vitest";

import { GET as tokenRoute } from "../app/api/token/route";
import { handleLogin } from "../lib/login/server";

export const ORIGIN = "http://127.0.0.1:3000";
export const OWNER = "4242";
export const SETTINGS = {
  RUN_MODE: "local",
  API_JWT_SECRET: "made-up-api-secret-".padEnd(40, "a"),
  AUTH_SECRET: "made-up-auth-secret-".padEnd(40, "b"),
  AUTH_GITHUB_ID: "made-up-client",
  AUTH_GITHUB_SECRET: "made-up-client-secret",
  OWNER_GITHUB_ID: OWNER,
  WEB_ORIGIN: ORIGIN,
};
/** What GitHub knows and nobody else may see. */
export const PRIVATE = ["made-up@example.test", "Made Up Name", "made-up-picture", "made-up-access"];

export function setUp(changes: Partial<Record<keyof typeof SETTINGS, string>> = {}): void {
  for (const [name, value] of Object.entries({ ...SETTINGS, ...changes })) {
    vi.stubEnv(name, value);
  }
}

/** Stands in for `fetch` of the server. It checks PKCE, as GitHub does. */
export class GitHub {
  asked: string[] = [];
  private challenges = new Map<string, string>();
  constructor(private id: unknown = Number(OWNER)) {
    vi.stubGlobal("fetch", this.fetch);
  }

  /** The user says yes. Returns the address that GitHub sends the browser to. */
  authorize(address: string): URL {
    const { searchParams: sent, origin, pathname } = new URL(address);
    if (origin + pathname !== "https://github.com/login/oauth/authorize") {
      throw new Error("not GitHub");
    }
    const code = `made-up-code-${this.challenges.size}`;
    this.challenges.set(code, sent.get("code_challenge") ?? "");
    const back = new URL(sent.get("redirect_uri") ?? "");
    back.search = new URLSearchParams({ code, state: sent.get("state") ?? "" }).toString();
    return back;
  }

  private fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    this.asked.push(request.url);
    if (request.url === "https://github.com/login/oauth/access_token") {
      const form = new URLSearchParams(await request.text());
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      return this.challenges.get(form.get("code") ?? "") === challenge
        ? Response.json({ access_token: "made-up-access", token_type: "bearer", scope: "" })
        : Response.json({ error: "bad_verification_code" });
    }
    if (request.url === "https://api.github.com/user") {
      const [email, name, avatar_url] = PRIVATE;
      return Response.json({ id: this.id, login: "made-up", email, name, avatar_url });
    }
    throw new Error("an address that nobody should ask");
  };
}

export class Browser {
  cookies = new Map<string, string>();
  /** Each Set-Cookie with its flags. */
  written: string[] = [];

  private async send(handler: (request: Request) => Promise<Response>, request: Request) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    if (cookie !== "") {
      request.headers.set("cookie", cookie);
    }
    const answer = await handler(request);
    for (const line of answer.headers.getSetCookie()) {
      this.written.push(line);
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (value === "" || /Max-Age=0/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
    return answer;
  }

  /** `next dev` tells the route that it is called localhost, so these addresses do too. */
  auth(path: string, form?: Record<string, string>): Promise<Response> {
    const init = form && { method: "POST", body: new URLSearchParams(form) };
    return this.send(handleLogin, new Request(`http://localhost:3000/api/auth/${path}`, init));
  }

  token(headers?: Record<string, string>): Promise<Response> {
    return this.send(tokenRoute, new Request("http://localhost:3000/api/token", { headers }));
  }

  async submit(path: string, callbackUrl = "/"): Promise<string> {
    const { csrfToken } = (await (await this.auth("csrf")).json()) as { csrfToken: string };
    return (await this.auth(path, { csrfToken, callbackUrl })).headers.get("location") ?? "";
  }

  /** Where the browser is after GitHub sent it back. */
  async comeBack(back: URL): Promise<string> {
    const answer = await this.auth(`callback/github${back.search}`);
    return answer.headers.get("location") ?? "";
  }

  async logIn(github: GitHub, callbackUrl = "/"): Promise<string> {
    return this.comeBack(github.authorize(await this.submit("signin/github", callbackUrl)));
  }

  get session(): string | undefined {
    return [...this.cookies].find(([name]) => name.endsWith("session-token"))?.[1];
  }
}
