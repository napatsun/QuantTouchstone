"use client";

import { QueryClient, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { session } from "../login/session";
import { type Api, api, unwrap } from "./client";
import { Problem } from "./problem";
import { isWaking, onWaking } from "./server";
import { useView } from "./view";

/** `networkMode`: a browser that is offline still reaches an API on the same computer. */
export const cache = new QueryClient({
  defaultOptions: {
    queries: { retry: false, networkMode: "always", staleTime: 60_000, refetchOnWindowFocus: false },
  },
});

// The data of the owner is in the memory of the page only while the login is accepted.
session.subscribe(() => {
  if (session.status() !== "accepted") {
    cache.removeQueries({ queryKey: ["mine"] });
  }
});

export type Answer<T> =
  | { state: "loading" | "waking" }
  | { state: "expired"; signIn: () => void; toDemo: () => void }
  | { state: "login"; status: "refused" | "unreachable" | "sign_out_failed"; retry: () => void }
  | { state: "problem"; problem: Problem; retry: () => void }
  | { state: "ready"; data: T };

/**
 * An answer of the API for whoever looks at the page. `key` must name everything that `ask` uses:
 * `useAnswer(["prices", id], (api, signal) => api.GET("/api/v1/…", { params, signal }))`.
 * With `isOff` it asks nothing yet, and is `loading`.
 */
export function useAnswer<T>(
  key: readonly unknown[],
  ask: (api: Api, signal: AbortSignal) => Promise<{ data?: T; error?: unknown; response: Response }>,
  { isOff = false } = {},
): Answer<T> {
  const view = useView();
  const isServerWaking = useSyncExternalStore(onWaking, isWaking, () => false);
  const query = useQuery(
    {
      queryKey: [view, ...key],
      enabled: !isOff && (view === "demo" || view === "mine"),
      queryFn: ({ signal }) => unwrap(ask(view === "mine" ? api.mine : api.demo, signal)),
    },
    cache,
  );
  if (view === "expired") {
    return {
      state: "expired",
      signIn: () => void session.signIn(),
      toDemo: session.acceptEnd,
    };
  }
  if (query.data !== undefined) {
    return { state: "ready", data: query.data };
  }
  if (isServerWaking) {
    return { state: "waking" };
  }
  if (view === "refused" || view === "unreachable" || view === "sign_out_failed") {
    const again = view === "sign_out_failed" ? session.signOut : session.check;
    return { state: "login", status: view, retry: () => void again() };
  }
  if (query.error !== null && !query.isFetching) {
    const { error } = query;
    return {
      state: "problem",
      // Anything else is an answer that cannot be read.
      problem: error instanceof Problem ? error : new Problem("answer", 500),
      retry: () => void query.refetch(),
    };
  }
  return { state: "loading" };
}
