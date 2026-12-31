/**
 * The login as a page sees it. The token is only in the memory of the page (spec 11, section 2).
 *
 * Show data of the owner only while the status is `accepted`. Every way to leave ends that status:
 * signing out here or in another tab, going to another page, and coming back with the back button.
 */

import { choice } from "../api/choice";
import { reach } from "../api/server";
import { tellSignOut } from "./signed-out";

const EARLY_MS = 60_000; // a new token is asked for this long before the old one ends
const SIGNED_OUT = "signed-out";

export type Status =
  | ("checking" | "signed_out" | "accepted" | "refused" | "unreachable" | "sign_out_failed")
  /** It was accepted in this page, and ended without anybody signing out here. */
  | "expired";

/** The page forgot the login while an answer was on its way. */
class Forgotten extends Error {}

export function createSession() {
  let status: Status = "checking";
  let isLoginOpen = false;
  let wasAccepted = false;
  let token: { value: string; until: number } | null = null;
  let leaving = new AbortController();
  let channel: BroadcastChannel | null = null;
  const listeners = new Set<() => void>();

  function show(next: Status): void {
    status = next;
    wasAccepted = next === "accepted" || (wasAccepted && next !== "checking" && next !== "signed_out");
    listeners.forEach((listener) => listener());
  }

  /** Also stops what is on its way, so that a late answer cannot bring anything back. */
  function forget(next: Status = "checking"): void {
    leaving.abort(new Forgotten());
    leaving = new AbortController();
    token = null;
    show(next);
  }

  /** There is no session any more. Not the same as an API that cannot be reached. */
  const end = () => forget(wasAccepted ? "expired" : "signed_out");

  async function freshToken(signal: AbortSignal): Promise<string | null> {
    const asked = Date.now();
    const answer = await fetch("/api/token", { cache: "no-store", signal });
    if (answer.status === 401) {
      const body = (await answer.json().catch(() => null)) as { login?: unknown } | null;
      signal.throwIfAborted();
      isLoginOpen = body?.login === true;
      token = null;
      return null;
    }
    if (!answer.ok) {
      throw new Error("no token");
    }
    const { token: value, seconds } = (await answer.json()) as { token: string; seconds: number };
    signal.throwIfAborted();
    token = { value, until: asked + seconds * 1000 - EARLY_MS };
    return value;
  }

  /**
   * Null: not signed in. After a 401 of the API a GET is tried once more, with a new token. Nothing
   * else is ever sent twice.
   */
  async function askApi(path: string, init: RequestInit = {}): Promise<Response | null> {
    const signal = init.signal ? AbortSignal.any([leaving.signal, init.signal]) : leaving.signal;
    const isRead = (init.method ?? "GET") === "GET";
    let value =
      token !== null && Date.now() < token.until ? token.value : await freshToken(signal);
    for (let isSecond = false; value !== null; isSecond = true) {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${value}`);
      const answer = await reach(path, {
        ...init,
        headers,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal,
      });
      signal.throwIfAborted();
      if (answer.status !== 401) {
        return answer;
      }
      token = null;
      if (isSecond) {
        show("refused");
      }
      if (isSecond || !isRead) {
        return answer;
      }
      value = await freshToken(signal);
    }
    end();
    return null;
  }

  /** Whether there still is a session, and whether the API accepts its token. */
  async function check(): Promise<void> {
    const { signal } = leaving;
    try {
      if ((await freshToken(signal)) === null) {
        end();
        return;
      }
      const answer = await askApi("/api/v1/strategies");
      if (answer === null) {
        return; // it said so already
      }
      if (answer.ok) {
        show("accepted");
      } else {
        show(answer.status === 401 || answer.status === 403 ? "refused" : "unreachable");
      }
    } catch {
      if (!signal.aborted) {
        show("unreachable");
      }
    }
  }

  /** Sends one of the two forms of Auth.js and returns where to go. */
  async function submit(action: "signin/github" | "signout"): Promise<string> {
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const answer = await fetch(`/api/auth/${action}`, {
      method: "POST",
      headers: { "X-Auth-Return-Redirect": "1" },
      body: new URLSearchParams({ csrfToken, callbackUrl: location.pathname }),
    });
    const { url } = (await answer.json()) as { url: string };
    return url;
  }

  async function signIn(): Promise<void> {
    try {
      location.assign(await submit("signin/github"));
    } catch {
      show("unreachable");
    }
  }

  async function signOut(): Promise<void> {
    tellSignOut();
    forget();
    try {
      const url = await submit("signout");
      if (new URL(url).searchParams.has("error")) {
        throw new Error("the cookie is still there");
      }
    } catch {
      show("sign_out_failed");
      return;
    }
    channel?.postMessage(SIGNED_OUT);
    leave();
  }

  /** A new page has nothing of the old one in its memory. */
  function leave(): void {
    tellSignOut();
    forget();
    choice.choose("mine"); // the next login starts without a choice
    location.replace(`/${location.pathname.split("/")[1] ?? ""}`); // the first page in this language
  }

  function onPageHide(): void {
    forget(); // the browser can keep this page as it is, for the back button
  }
  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) {
      void check();
    }
  }
  function onVisible(): void {
    if (document.visibilityState === "visible") {
      void check(); // the session can be over, or was ended in another window
    }
  }

  /** Call it once in a page. Returns how to stop. */
  function start(): () => void {
    channel = new BroadcastChannel("login");
    channel.onmessage = ({ data }) => {
      if (data === SIGNED_OUT) {
        leave();
      }
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    void check();
    return () => {
      forget();
      channel?.close();
      channel = null;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }

  return {
    status: () => status,
    /** Whether the server is set up for a login. Known once the status is `signed_out`. */
    isLoginOpen: () => isLoginOpen,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    askApi,
    check,
    /** Somebody read that the login expired, and goes on without one. */
    acceptEnd: () => show("signed_out"),
    signIn,
    signOut,
    start,
  };
}

export const session = createSession();

export type Session = ReturnType<typeof createSession>;
