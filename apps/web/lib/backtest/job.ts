/**
 * Runs a backtest, audits a run, or does one after the other, and follows the jobs. A request that
 * changes something is never sent twice: when nobody knows whether it arrived, this looks for a job
 * that waits, and for a new run or a new audit (spec 09, section 7).
 *
 * The browser keeps the step and the ids until the last job ends, so that a page that is loaded again
 * goes on with the right step (spec 11, section 6). Those of the demo and of the owner are apart.
 */

import { session } from "../login/session";
import { api, unwrap } from "../api/client";
import type { Choice } from "../api/choice";
import { Problem } from "../api/problem";
import { cache } from "../api/use-answer";
import { type Body, bodyOfRun, type Run } from "./form";

/** The demo may ask 60 times a minute, and the rest of the page asks too. This is 20 at most. */
export const POLL_MS = [1000, 2000, 3000];
export const AGAIN_MS = 5000;
/** After this long, an old job of somebody else does not keep the button closed any more. */
export const UNSURE_MS = 10 * 60_000;

type Ended = "succeeded" | "failed" | "interrupted" | "cancelled" | "gone";
/** What is going on, or what was the last thing to happen. */
type Stage = {
  kind: "backtest" | "audit";
  /** The audit comes after the backtest without another click. */
  isChain: boolean;
  family: string;
  /** The run that is audited, or the new one of a backtest that is over. */
  run: string | null;
};
export type Job =
  | { state: "idle" }
  | (Stage & { state: "sending" })
  | (Stage & {
      state: "watching";
      id: string;
      status: "queued" | "running";
      progress: number;
      /** Why the last question had no answer. It is asked again. */
      trouble: Problem | null;
      cancelling: "no" | "sent" | Problem;
    })
  | (Stage & { state: "unsure"; isPending: boolean; isAsking: boolean })
  | (Stage & { state: "checked"; isPending: boolean })
  | (Stage & {
      state: "ended";
      /** `stopped`: too late to cancel the backtest. `run_gone`: there is nothing left to audit. */
      status: Ended | "stopped" | "run_gone";
      code: string | null;
      report: string | null;
      /** Nobody did anything else since the click, so the page may go to the report. */
      isWaitedFor: boolean;
    })
  | (Stage & { state: "refused"; problem: Problem });
export type Running = Exclude<Job, { state: "idle" }>;

export const isBusy = (job: Job): boolean =>
  job.state === "sending" || job.state === "watching" || job.state === "unsure";

/** Only ids. Without `job`, nobody knows yet whether the request for the audit arrived. */
type Kept = Stage & { job: string | null; before: string | null };
const PLACES = ["backtest-job", "audit-job"];
const ID = "([0-9a-f-]{36}|-)";
const FORM = new RegExp(`^(backtest|audit) ([12]) ${[ID, ID, ID, ID].join(" ")}$`);

function remembered(key: string): Kept | null {
  try {
    const found = FORM.exec(sessionStorage.getItem(key) ?? "");
    const [, kind, steps, ...ids] = found ?? [];
    const [job = null, family = null, run = null, before = null] = ids.map((id) => (id === "-" ? null : id));
    const isWhole = family !== null && (kind === "audit" ? run !== null : job !== null);
    return isWhole
      ? { kind: kind as Stage["kind"], isChain: steps === "2", job, family, run, before }
      : null;
  } catch {
    return null;
  }
}
function remember(key: string, kept: Kept | null): void {
  try {
    if (kept === null) {
      sessionStorage.removeItem(key);
    } else {
      const { kind, isChain, job, family, run, before } = kept;
      const ids = [job, family, run, before].map((id) => id ?? "-");
      sessionStorage.setItem(key, [kind, isChain ? 2 : 1, ...ids].join(" "));
    }
  } catch {
    // It is followed until the page is closed.
  }
}
function forgetTheOwner(): void {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.endsWith(":mine") && PLACES.some((place) => key.startsWith(place)))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Then nothing was kept either.
  }
}

// Nothing of the owner stays after the end of the login.
session.subscribe(() => {
  if (session.status() === "signed_out") {
    forgetTheOwner();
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

const newestRun = async (view: Choice, family: string): Promise<Run | null> => {
  const query = { family_id: family, limit: 1 };
  const { data } = await unwrap(api[view].GET("/api/v1/backtests", { params: { query } }));
  return data.items[0] ?? null;
};
const newestReport = async (view: Choice, run: string): Promise<string | null> => {
  const query = { backtest_id: run, limit: 1 };
  const { data } = await unwrap(api[view].GET("/api/v1/audits", { params: { query } }));
  return data.items[0]?.id ?? null;
};
/** The run is from exactly this request, as far as the request says it. */
const isOf = (run: Run, body: Body): boolean =>
  run.instrument_id === body.instrument_id &&
  run.strategy === body.strategy &&
  Object.entries(body.params).every(([name, value]) => run.params[name] === value) &&
  (body.start == null || run.start === body.start) &&
  (body.end == null || run.end === body.end);

/** What an audit is asked for. Without it, the API chooses. */
type AuditBody = { seed: number; paths?: number };

/** Another tracker at another `place` does not mix with this one. */
export function createTracker(view: Choice, place = "backtest-job") {
  const key = `${place}:${view}`;
  const kept = remembered(key);
  let job: Job = { state: "idle" };
  if (kept !== null) {
    const { job: id, kind, isChain, family, run } = kept;
    const stage: Stage = { kind, isChain, family, run };
    const fresh = { status: "queued", progress: 0, trouble: null, cancelling: "no" } as const;
    job =
      id === null
        ? { ...stage, state: "unsure", isPending: false, isAsking: false }
        : { ...stage, state: "watching", id, ...fresh };
  }
  let stopping = new AbortController();
  let checkNow = () => {};
  let isWaitedFor = true;
  const listeners = new Set<() => void>();

  function show(next: Job): void {
    job = next;
    listeners.forEach((listener) => listener());
  }
  const end = (
    stage: Stage,
    status: Extract<Job, { state: "ended" }>["status"],
    more: { code?: string | null; report?: string | null } = {},
  ) => show({ ...stage, state: "ended", status, code: null, report: null, isWaitedFor, ...more });

  async function watch(stage: Stage, id: string): Promise<void> {
    const { signal } = stopping;
    for (let turn = 0; !signal.aborted; turn++) {
      let pause = POLL_MS[Math.min(turn, POLL_MS.length - 1)] ?? AGAIN_MS;
      try {
        const path = { job_id: id };
        const { data } = await unwrap(api[view].GET("/api/v1/jobs/{job_id}", { params: { path }, signal }));
        if (signal.aborted) {
          return;
        }
        const { status, error_code, resource_id } = data;
        if (status !== "queued" && status !== "running") {
          await over(stage, { status, error_code, resource_id });
          return;
        }
        if (job.state === "watching") {
          show({
            ...job,
            status,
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
          remember(key, null);
          end(stage, "gone");
          void refresh(view, stage.family);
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

  /** The job is over. After a backtest the audit can be next. */
  async function over(
    stage: Stage,
    data: { status: Ended; error_code: string | null; resource_id: string | null },
  ): Promise<void> {
    const { signal } = stopping;
    const wasCancelled = job.state === "watching" && job.cancelling === "sent";
    const isDone = data.status === "succeeded";
    if (stage.kind === "backtest" && stage.isChain && isDone && data.resource_id !== null) {
      const made = { ...stage, run: data.resource_id };
      if (!wasCancelled) {
        // Until the audit is sent, a page that is loaded again starts from the backtest that is over.
        await refresh(view, stage.family);
        if (!signal.aborted) {
          await sendAudit({ ...made, kind: "audit" });
        }
        return;
      }
      remember(key, null);
      await refresh(view, stage.family);
      if (!signal.aborted) {
        end(made, "stopped");
      }
      return;
    }
    remember(key, null);
    await refresh(view, stage.family);
    if (signal.aborted) {
      return;
    }
    if (stage.kind === "backtest") {
      end({ ...stage, run: data.resource_id }, data.status, { code: data.error_code });
    } else {
      isWaitedFor &&= !wasCancelled;
      end(stage, data.status, { code: data.error_code, report: isDone ? data.resource_id : null });
    }
  }

  async function sendAudit(stage: Stage, body?: AuditBody): Promise<void> {
    const { signal } = stopping;
    const { run } = stage;
    if (run === null) {
      return;
    }
    show({ ...stage, state: "sending" });
    /** The last audit of the run, to know a new one by it. */
    let before: string | null;
    try {
      before = await newestReport(view, run);
      if (signal.aborted) {
        return;
      }
      // The page can have been away for long, and the run of a chain can have its audit already.
      if (stage.isChain && before !== null) {
        remember(key, null);
        end(stage, "succeeded", { report: before });
        return;
      }
    } catch (error) {
      const problem = asProblem(error);
      if (signal.aborted || problem.status === 401) {
        return;
      }
      remember(key, null);
      if (problem.status === 404) {
        end(stage, "run_gone");
      } else {
        show({ ...stage, state: "refused", problem });
      }
      return;
    }
    // From here on nobody may send it again, also not after the page is loaded again.
    const known: Kept = { ...stage, job: null, before };
    remember(key, known);
    try {
      const { data } = await unwrap(
        api[view].POST("/api/v1/backtests/{run_id}/audit", {
          params: { path: { run_id: run } },
          body,
        }),
      );
      remember(key, { ...known, job: data.job_id });
      if (!signal.aborted) {
        follow(stage, data);
        await watch(stage, data.job_id);
      }
    } catch (error) {
      const problem = asProblem(error);
      if (problem.reason !== "unsure") {
        remember(key, null);
      }
      if (signal.aborted) {
        return;
      }
      if (problem.reason === "unsure") {
        await lookForAudit(stage, before);
      } else if (problem.status === 404) {
        end(stage, "run_gone");
      } else {
        show({ ...stage, state: "refused", problem });
      }
    }
  }

  function follow(stage: Stage, { job_id, status }: { job_id: string; status: "queued" | "running" }): void {
    const fresh = { progress: 0, trouble: null, cancelling: "no" } as const;
    show({ ...stage, state: "watching", id: job_id, status, ...fresh });
  }

  /**
   * The preview knows whether the family has a job that is not finished, and it writes nothing. Once
   * there is none, a result can be looked for. Returns whether a job waits for unusually long, or
   * null if the page is gone.
   */
  async function untilNoneWaits(stage: Stage, bodyOf: () => Promise<Body>): Promise<boolean | null> {
    const { signal } = stopping;
    const until = Date.now() + UNSURE_MS;
    let isPending = false;
    let pause = POLL_MS[0] ?? AGAIN_MS; // a request that is late can still arrive
    while (!signal.aborted) {
      const sleep = new AbortController();
      checkNow = () => sleep.abort();
      show({ ...stage, state: "unsure", isPending, isAsking: false });
      await wait(pause, AbortSignal.any([signal, sleep.signal]));
      if (signal.aborted) {
        return null;
      }
      show({ ...stage, state: "unsure", isPending, isAsking: true });
      pause = AGAIN_MS;
      try {
        const body = await bodyOf();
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
        return null;
      }
      if (!isPending || Date.now() >= until) {
        return isPending;
      }
    }
    return null;
  }

  async function lookFor(stage: Stage, body: Body, before: string | null): Promise<void> {
    const { signal } = stopping;
    const isPending = await untilNoneWaits(stage, async () => body);
    if (isPending === null) {
      return;
    }
    await refresh(view, stage.family);
    const newest = await newestRun(view, stage.family).catch(() => null);
    if (signal.aborted) {
      return;
    }
    const made = newest === null || newest.id === before ? null : newest;
    if (stage.isChain && made !== null && isOf(made, body)) {
      await sendAudit({ ...stage, kind: "audit", run: made.id });
    } else {
      show({ ...stage, state: "checked", run: made?.id ?? null, isPending });
    }
  }

  async function lookForAudit(stage: Stage, before: string | null): Promise<void> {
    const { signal } = stopping;
    const run = stage.run ?? "";
    let body: Body | null = null;
    const isPending = await untilNoneWaits(stage, async () => {
      const path = { run_id: run };
      body ??= bodyOfRun(
        (await unwrap(api[view].GET("/api/v1/backtests/{run_id}", { params: { path }, signal }))).data,
      );
      return body;
    });
    if (isPending === null) {
      return;
    }
    try {
      const report = await newestReport(view, run);
      if (signal.aborted) {
        return;
      }
      remember(key, null);
      await refresh(view, stage.family);
      if (signal.aborted) {
        return;
      }
      if (report !== null && report !== before) {
        end(stage, "succeeded", { report });
      } else {
        show({ ...stage, state: "checked", isPending });
      }
    } catch (error) {
      const problem = asProblem(error);
      if (signal.aborted || problem.status === 401) {
        return;
      }
      if (problem.status === 404) {
        remember(key, null);
        end(stage, "run_gone");
      } else {
        await wait(waitOf(problem) ?? AGAIN_MS, signal);
        await lookForAudit(stage, before);
      }
    }
  }

  async function start(body: Body, isChain: boolean): Promise<void> {
    if (isBusy(job)) {
      return;
    }
    const { signal } = stopping;
    const family = body.family_id;
    const stage: Stage = { kind: "backtest", isChain, family, run: null };
    isWaitedFor = true;
    show({ ...stage, state: "sending" });
    type Listed = { data: { items: Run[] } };
    const listed = cache.getQueryData<Listed>([view, ...runsKey(family)]);
    let before = listed?.data.items[0]?.id ?? null;
    try {
      if (listed === undefined) {
        before = (await newestRun(view, family))?.id ?? null;
      }
      const { data } = await unwrap(api[view].POST("/api/v1/backtests", { body }));
      remember(key, { ...stage, job: data.job_id, before: null });
      if (!signal.aborted) {
        follow(stage, data);
        await watch(stage, data.job_id);
      }
    } catch (error) {
      const problem = asProblem(error);
      if (signal.aborted) {
        return;
      }
      if (problem.reason === "unsure") {
        await lookFor(stage, body, before);
        return;
      }
      show({ ...stage, state: "refused", problem });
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
        const { kind, isChain, family, run, id } = job;
        void watch({ kind, isChain, family, run }, id);
      } else if (kept !== null && job.state === "unsure" && job.kind === "audit") {
        const { kind, isChain, family, run } = kept;
        void lookForAudit({ kind, isChain, family, run }, kept.before);
      }
      return () => stopping.abort();
    },
    /** With `isChain`, the audit comes after it by itself. */
    start: (body: Body, isChain = false) => void start(body, isChain),
    /** Of a run that is there already. */
    audit(run: string, family: string, body?: AuditBody): void {
      if (!isBusy(job)) {
        isWaitedFor = true;
        void sendAudit({ kind: "audit", isChain: false, family, run }, body);
      }
    },
    cancel: () => void cancel(),
    checkNow: () => checkNow(),
    /** Something else is set now, so the page stays where it is. An old message is closed. */
    leave(): void {
      isWaitedFor = false;
      if (!isBusy(job)) {
        show({ state: "idle" });
      }
    },
    /** The message was read. */
    dismiss(): void {
      if (!isBusy(job)) {
        show({ state: "idle" });
      }
    },
  };
}
export type Tracker = ReturnType<typeof createTracker>;
