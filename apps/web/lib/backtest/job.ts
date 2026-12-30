/**
 * Runs a backtest and follows its job. A request that changes something is never sent twice: when
 * nobody knows whether it arrived, this looks for a job that waits, and for a new run in the table
 * (spec 09, section 7).
 *
 * The browser keeps the ids of the job and of its family until the job ends, so that a page that is
 * loaded again goes on (spec 11, section 6). Those of the demo and of the owner are apart.
 */

import { session } from "../login/session";
import { api, unwrap } from "../api/client";
import type { Choice } from "../api/choice";
import { Problem } from "../api/problem";
import { cache } from "../api/use-answer";
import type { Body, Run } from "./form";

/** The demo may ask 60 times a minute, and the rest of the page asks too. This is 20 at most. */
export const POLL_MS = [1000, 2000, 3000];
export const AGAIN_MS = 5000;
/** After this long, an old job of somebody else does not keep the button closed any more. */
export const UNSURE_MS = 10 * 60_000;

type Ended = "succeeded" | "failed" | "interrupted" | "cancelled" | "gone";
export type Job =
  | { state: "idle" }
  | { state: "sending"; family: string }
  | {
      state: "watching";
      family: string;
      id: string;
      status: "queued" | "running";
      progress: number;
      /** Why the last question had no answer. It is asked again. */
      trouble: Problem | null;
      cancelling: "no" | "sent" | Problem;
    }
  | { state: "unsure"; family: string; isPending: boolean; isAsking: boolean }
  | { state: "checked"; family: string; run: string | null; isPending: boolean }
  | {
      state: "ended";
      family: string;
      status: Ended;
      code: string | null;
      run: string | null;
    }
  | { state: "refused"; family: string; problem: Problem };

export const isBusy = ({ state }: Job): boolean =>
  state === "sending" || state === "watching" || state === "unsure";

const keyOf = (view: Choice) => `backtest-job:${view}`;
const FORM = /^([0-9a-f-]{36}) ([0-9a-f-]{36})$/;

function remembered(view: Choice): { id: string; family: string } | null {
  try {
    const [, id, family] = FORM.exec(sessionStorage.getItem(keyOf(view)) ?? "") ?? [];
    return id !== undefined && family !== undefined ? { id, family } : null;
  } catch {
    return null;
  }
}
function remember(view: Choice, job: { id: string; family: string } | null): void {
  try {
    if (job === null) {
      sessionStorage.removeItem(keyOf(view));
    } else {
      sessionStorage.setItem(keyOf(view), `${job.id} ${job.family}`);
    }
  } catch {
    // It is followed until the page is closed.
  }
}

// Nothing of the owner stays after the end of the login.
session.subscribe(() => {
  if (session.status() === "signed_out") {
    remember("mine", null);
  }
});

export const asProblem = (error: unknown): Problem =>
  error instanceof Problem ? error : new Problem("answer", 500);

/** How long the API says to wait. */
export function waitOf({ code, details }: Problem): number | null {
  const seconds = details.retry_after_seconds;
  return code === "RATE_LIMITED" && typeof seconds === "number" ? seconds * 1000 : null;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });

export const runsKey = (family: string) => ["runs", family] as const;

/** After a run or a change of the family. The count of the preview is not true any more. */
export async function refresh(view: Choice, family: string): Promise<void> {
  await Promise.all([
    cache.invalidateQueries({ queryKey: [view, ...runsKey(family)] }),
    cache.invalidateQueries({ queryKey: [view, "families"] }),
  ]);
  void cache.resetQueries({ queryKey: [view, "preview"] });
}

const newestRun = (view: Choice, family: string): string | null =>
  cache.getQueryData<{ data: { items: Run[] } }>([view, ...runsKey(family)])?.data.items[0]?.id ?? null;

export function createTracker(view: Choice) {
  const kept = remembered(view);
  let job: Job = kept
    ? {
        state: "watching",
        ...kept,
        status: "queued",
        progress: 0,
        trouble: null,
        cancelling: "no",
      }
    : { state: "idle" };
  let stopping = new AbortController();
  let checkNow = () => {};
  const listeners = new Set<() => void>();

  function show(next: Job): void {
    job = next;
    listeners.forEach((listener) => listener());
  }

  async function watch(id: string, family: string): Promise<void> {
    const { signal } = stopping;
    for (let turn = 0; !signal.aborted; turn++) {
      let pause = POLL_MS[Math.min(turn, POLL_MS.length - 1)] ?? AGAIN_MS;
      try {
        const path = { job_id: id };
        const { data } = await unwrap(api[view].GET("/api/v1/jobs/{job_id}", { params: { path }, signal }));
        if (signal.aborted) {
          return;
        }
        if (data.status !== "queued" && data.status !== "running") {
          remember(view, null);
          await refresh(view, family);
          if (!signal.aborted) {
            show({
              state: "ended",
              family,
              status: data.status,
              code: data.error_code,
              run: data.resource_id,
            });
          }
          return;
        }
        if (job.state === "watching") {
          show({
            ...job,
            status: data.status,
            progress: data.progress,
            trouble: null,
          });
        }
      } catch (error) {
        const problem = asProblem(error);
        if (signal.aborted || problem.status === 401) {
          return; // the page itself says that the login is over
        }
        if (problem.status === 404) {
          remember(view, null);
          show({
            state: "ended",
            family,
            status: "gone",
            code: null,
            run: null,
          });
          void refresh(view, family);
          return;
        }
        if (job.state === "watching") {
          show({ ...job, trouble: problem });
        }
        pause = waitOf(problem) ?? AGAIN_MS;
      }
      await wait(pause, signal);
    }
  }

  /** The preview knows whether the family has a job that is not finished. It writes nothing. */
  async function lookFor(body: Body, before: string | null): Promise<void> {
    const { signal } = stopping;
    const family = body.family_id;
    const until = Date.now() + UNSURE_MS;
    let isPending = false;
    let pause = POLL_MS[0] ?? AGAIN_MS; // a request that is late can still arrive
    while (!signal.aborted) {
      const sleep = new AbortController();
      checkNow = () => sleep.abort();
      show({ state: "unsure", family, isPending, isAsking: false });
      await wait(pause, AbortSignal.any([signal, sleep.signal]));
      if (signal.aborted) {
        return;
      }
      show({ state: "unsure", family, isPending, isAsking: true });
      pause = AGAIN_MS;
      try {
        const { meta } = await unwrap(api[view].POST("/api/v1/backtests/preview", { body, signal }));
        isPending = meta.warnings.some(({ code }) => code === "JOBS_PENDING");
      } catch (error) {
        const problem = asProblem(error);
        pause = waitOf(problem) ?? AGAIN_MS;
        const isAnswer = problem.reason === "answer" && !problem.canRetry;
        if (!isAnswer && Date.now() < until) {
          continue;
        }
      }
      if (signal.aborted) {
        return;
      }
      if (!isPending || Date.now() >= until) {
        await refresh(view, family);
        const newest = newestRun(view, family);
        if (!signal.aborted) {
          show({
            state: "checked",
            family,
            run: newest === before ? null : newest,
            isPending,
          });
        }
        return;
      }
    }
  }

  async function start(body: Body): Promise<void> {
    if (isBusy(job)) {
      return;
    }
    const { signal } = stopping;
    const family = body.family_id;
    const before = newestRun(view, family);
    show({ state: "sending", family });
    try {
      const { data } = await unwrap(api[view].POST("/api/v1/backtests", { body }));
      remember(view, { id: data.job_id, family });
      if (!signal.aborted) {
        const fresh = {
          status: data.status,
          progress: 0,
          trouble: null,
          cancelling: "no",
        } as const;
        show({ state: "watching", family, id: data.job_id, ...fresh });
        await watch(data.job_id, family);
      }
    } catch (error) {
      const problem = asProblem(error);
      if (signal.aborted) {
        return;
      }
      if (problem.reason === "unsure") {
        await lookFor(body, before);
        return;
      }
      show({ state: "refused", family, problem });
    }
  }

  async function cancel(): Promise<void> {
    if (job.state !== "watching" || job.cancelling === "sent") {
      return;
    }
    const { signal } = stopping;
    show({ ...job, cancelling: "sent" });
    try {
      await unwrap(
        api[view].DELETE("/api/v1/jobs/{job_id}", {
          params: { path: { job_id: job.id } },
        }),
      );
    } catch (error) {
      const problem = asProblem(error);
      // 409: it ended just before. The next question says how.
      if (!signal.aborted && problem.status !== 409 && job.state === "watching") {
        show({ ...job, cancelling: problem });
      }
    }
  }

  return {
    now: () => job,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Goes on with the job from before the page was loaded. Returns how to stop. */
    begin(): () => void {
      stopping = new AbortController();
      if (job.state === "watching") {
        void watch(job.id, job.family);
      }
      return () => stopping.abort();
    },
    start: (body: Body) => void start(body),
    cancel: () => void cancel(),
    checkNow: () => checkNow(),
    /** The message was read, or something else is set now. */
    dismiss(): void {
      if (!isBusy(job)) {
        show({ state: "idle" });
      }
    },
  };
}
export type Tracker = ReturnType<typeof createTracker>;
