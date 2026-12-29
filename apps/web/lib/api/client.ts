/** The API with the types of its own OpenAPI. `scripts/api_types.py` writes them. */

import createClient from "openapi-fetch";

import { session } from "../login/session";
import { demoSession, keepDemoSession } from "./demo";
import { Problem, problemOf } from "./problem";
import type { components, paths } from "./schema";
import { API, reach } from "./server";

export type Meta = components["schemas"]["Meta"];

async function parts(request: Request): Promise<[string, RequestInit]> {
  const { pathname, search } = new URL(request.url);
  const { method, headers, signal } = request;
  const body = method === "GET" ? undefined : await request.blob();
  return [pathname + search, { method, headers: new Headers(headers), body, signal }];
}

/** Never sends a token, also when somebody is signed in. */
async function asDemo(request: Request): Promise<Response> {
  const [path, init] = await parts(request);
  const id = demoSession();
  (init.headers as Headers).set("X-Demo-Session", id);
  const answer = await reach(path, {
    ...init,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  if (answer.status === 201 || answer.status === 202) {
    keepDemoSession(id); // it made a family or a job
  }
  return answer;
}

/** Never becomes the demo: without a login there is no answer. */
async function asOwner(request: Request): Promise<Response> {
  const [path, init] = await parts(request);
  const answer = await session.askApi(path, init).catch((error: unknown) => {
    init.signal?.throwIfAborted();
    throw error instanceof Problem ? error : new Problem("no_answer"); // no token, so nothing was sent
  });
  if (answer === null) {
    throw new Problem("answer", 401, "UNAUTHENTICATED");
  }
  return answer;
}

const client = (fetch: (request: Request) => Promise<Response>) =>
  createClient<paths>({ baseUrl: API, fetch });

export type Api = ReturnType<typeof client>;
export const api: { demo: Api; mine: Api } = { demo: client(asDemo), mine: client(asOwner) };

/** The data and `meta` of an answer. Everything else is thrown as a `Problem`. */
export async function unwrap<T>(
  asked: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await asked;
  if (!response.ok || data === undefined) {
    throw problemOf(response, error);
  }
  return data;
}
