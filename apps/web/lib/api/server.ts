/**
 * Reaches the API, which can be asleep when it is `hosted` (spec 02, section 6; spec 09, section 7).
 * Only a GET is ever sent again: another request could have arrived, and would be done twice.
 */

import { ourError, Problem } from "./problem";

export const API = process.env.NEXT_PUBLIC_API_URL ?? "";
export const SLOW_MS = 5000; // without an answer for this long, ask whether the server is there
export const EVERY_MS = 5000;
export const LIMIT_MS = 90_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The body of an answer that comes in time, else null. */
async function ask(address: string, ms: number): Promise<Record<string, unknown> | null> {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ms);
  try {
    const answer = await fetch(address, { cache: "no-store", credentials: "omit", signal: late.signal });
    return answer.ok ? ((await answer.json()) as Record<string, unknown> | null) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let mode: unknown;

/** Asked only once something is wrong. Without an answer it is `local`: say so and do not wait. */
async function isHosted(): Promise<boolean> {
  mode ??= (await ask("/api/mode", SLOW_MS))?.mode;
  return mode === "hosted";
}

const isAwake = async (ms: number) => (await ask(`${API}/healthz`, ms))?.status === "ok";

/** One for the whole page, however many requests wait for it. */
let waking: { end: Promise<boolean>; hear: () => void } | null = null;
const listeners = new Set<() => void>();

export const isWaking = (): boolean => waking !== null;
export function onWaking(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const tell = () => listeners.forEach((listener) => listener());

/** Whether the server woke up in time. Asking it is also what wakes it. */
function wakeUp(): Promise<boolean> {
  if (waking !== null) {
    return waking.end;
  }
  const heard = Promise.withResolvers<boolean>();
  let isOver = false;
  async function poll(): Promise<boolean> {
    const until = Date.now() + LIMIT_MS;
    for (let left = LIMIT_MS; left > 0 && !isOver; left = until - Date.now()) {
      const next = sleep(Math.min(EVERY_MS, left));
      if (await isAwake(Math.min(EVERY_MS, left))) {
        return true;
      }
      await next;
    }
    return false;
  }
  const end = Promise.race([poll(), heard.promise]).finally(() => {
    isOver = true;
    waking = null;
    tell();
  });
  waking = { end, hear: () => heard.resolve(true) };
  tell();
  return end;
}

/** Null: nobody answered, or something before our API did. */
async function attempt(address: string, init: RequestInit): Promise<Response | null> {
  let answer: Response;
  try {
    answer = await fetch(address, init);
  } catch {
    init.signal?.throwIfAborted();
    return null;
  }
  if ([502, 503, 504].includes(answer.status)) {
    const body: unknown = await answer.clone().json().catch(() => null);
    if (ourError(body) === null) {
      return null;
    }
  }
  waking?.hear();
  return answer;
}

/** The answer of the API, whatever its status. Throws a `Problem` when there is none. */
export async function reach(path: string, init: RequestInit = {}): Promise<Response> {
  const isRead = (init.method ?? "GET") === "GET";
  const none = () => new Problem(isRead ? "no_answer" : "unsure");
  const giveUp = new AbortController();
  const signal = AbortSignal.any([giveUp.signal, ...(init.signal ? [init.signal] : [])]);
  let isOver = false;

  /** Ends only when the server is asleep and stays so. A long calculation is left alone. */
  async function sleepsOn(): Promise<"asleep"> {
    await sleep(SLOW_MS);
    const isGone = !isOver && (await isHosted()) && !(await isAwake(EVERY_MS));
    if (isGone && !isOver && !(await wakeUp())) {
      return "asleep";
    }
    return new Promise(() => undefined);
  }

  const first = attempt(API + path, { ...init, signal }).finally(() => (isOver = true));
  const answer = await Promise.race([first, sleepsOn()]);
  if (answer === "asleep") {
    first.catch(() => undefined);
    giveUp.abort();
    throw none();
  }
  if (answer !== null) {
    return answer;
  }
  const woke = (await isHosted()) && (await wakeUp());
  init.signal?.throwIfAborted();
  const second = woke && isRead ? await attempt(API + path, init) : null;
  if (second === null) {
    throw none();
  }
  return second;
}
