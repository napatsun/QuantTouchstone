/** Follows a job of the API until it ends. Every page that starts a job uses this (spec 09, section 7). */

import type { Choice } from "./choice";
import { api, unwrap } from "./client";
import { Problem } from "./problem";
import type { components } from "./schema";

/** The demo may ask 60 times a minute, and the rest of the page asks too. This is 20 at most. */
export const POLL_MS = [1000, 2000, 3000];
export const AGAIN_MS = 5000;

export type JobStatus = components["schemas"]["JobStatus"];
export type Unfinished = "queued" | "running";
export type Finished = Exclude<JobStatus["status"], Unfinished>;

export const asProblem = (error: unknown): Problem =>
  error instanceof Problem ? error : new Problem("answer", 500);

/** How long the API says to wait. */
export function waitOf({ code, details }: Problem): number | null {
  const seconds = details.retry_after_seconds;
  return code === "RATE_LIMITED" && typeof seconds === "number" ? seconds * 1000 : null;
}

export const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });

/**
 * How the job ended, or `gone` when the API does not know it any more. Null: `signal` stopped it, or
 * the login is over, and then the page itself says so. Any other problem is only told, and asked again.
 */
export async function followJob(
  view: Choice,
  id: string,
  signal: AbortSignal,
  tell: {
    onStatus: (now: { status: Unfinished; progress: number }) => void;
    onTrouble: (problem: Problem) => void;
  },
): Promise<(JobStatus & { status: Finished }) | "gone" | null> {
  for (let turn = 0; !signal.aborted; turn++) {
    let pause = POLL_MS[Math.min(turn, POLL_MS.length - 1)] ?? AGAIN_MS;
    try {
      const path = { job_id: id };
      const { data } = await unwrap(api[view].GET("/api/v1/jobs/{job_id}", { params: { path }, signal }));
      if (signal.aborted) {
        return null;
      }
      const { status } = data;
      if (status !== "queued" && status !== "running") {
        return { ...data, status };
      }
      tell.onStatus({ status, progress: data.progress });
    } catch (error) {
      const problem = asProblem(error);
      if (signal.aborted || problem.status === 401) {
        return null;
      }
      if (problem.status === 404) {
        return "gone";
      }
      tell.onTrouble(problem);
      pause = waitOf(problem) ?? AGAIN_MS;
    }
    await wait(pause, signal);
  }
  return null;
}
