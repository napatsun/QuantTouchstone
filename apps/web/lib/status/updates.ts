/**
 * "Update now" on /status (spec 05, section 3.2; 09, section 6). The button asks once, and only
 * `/data-updates/latest` says what came of it. Nothing is ever sent again by itself, and nothing is
 * kept in the browser: a page that is opened during a run finds it in the same answer.
 */

import { api, unwrap } from "../api/client";
import { AGAIN_MS, asProblem, POLL_MS, waitOf } from "../api/jobs";
import type { Problem } from "../api/problem";
import type { components } from "../api/schema";
import { cache } from "../api/use-answer";
import { session } from "../login/session";

export type UpdateStatus = components["schemas"]["UpdateStatus"];
export type Update = components["schemas"]["Update"];
type Blocked = NonNullable<UpdateStatus["blocked_by"]>;

/** Every code of the API. The type and a test say if one is missing. */
export const BLOCKED = {
  not_supported: true,
  timer_not_installed: true,
  other_database: true,
  timer_too_old: true,
  update_running: true,
} satisfies Record<Blocked, true>;
export const STATES = {
  requested: true,
  running: true,
  finished: true,
  not_started: true,
} satisfies Record<Update["state"], true>;
/** Whether it went wrong, so that it is marked. To wait for a source is nothing wrong. */
export const RESULTS = {
  updated: false,
  complete: false,
  not_published: false,
  incomplete: true,
  busy: true,
  docker_off: true,
  other_database: true,
  other_version: true,
  failed: true,
} satisfies Record<NonNullable<Update["result"]>, boolean>;
export const REPORTS = {
  not_needed: true,
  read: true,
  partial: true,
  failed: true,
  too_soon: true,
  not_set_up: true,
} satisfies Record<NonNullable<Update["reports"]>, true>;
export const RETRY = {
  not_published: true,
  weekly_failed: true,
  sec_refused: true,
} satisfies Record<NonNullable<Update["retry_reason"]>, true>;

/** Of a run that is long: until then this often. After the last one it is `SLOWEST_MS`. */
export const SLOWER = [
  { until: 2 * 60_000, every: AGAIN_MS },
  { until: 10 * 60_000, every: 15_000 },
];
export const SLOWEST_MS = 30_000;
/** A request that got no answer is looked for twice, because it can still be on its way. */
export const LOOK_AGAIN_MS = 3000;
const LOOKS = 2;
/** The timer has its lock for a moment after it wrote the result. That is not another run. */
const QUIET_LOOKS = 2;
/** The two clocks are of the same computer, but the API may have set the time a little before. */
const CLOCK_MS = 5000;
const LONGEST_TIMER_MS = 3_600_000;

export type Said =
  | { kind: "other_ended" | "lost" | "not_found" | "not_sent" | "not_accepted" | "start_failed" }
  | { kind: "rate_limited"; seconds: number }
  | { kind: "refused"; code: string }
  | { kind: "other"; problem: Problem };

/** What is asked about until it ends. */
type Follow =
  | { kind: "own"; id: string }
  /** The timer by itself, or a `qts` command. The API knows nothing else about it. */
  | { kind: "other"; quiet: number }
  /** A press without an answer. `before` is the last run that was known then. */
  | { kind: "unsure"; before: string | null; at: number; looks: number; problem: Problem };

export type State = {
  latest: UpdateStatus | null;
  /** Why there is no first answer. */
  problem: Problem | null;
  isSending: boolean;
  follow: Follow | null;
  /** The run whose result is shown: only one that was pressed or seen here while it ran. */
  shown: string | null;
  said: Said | null;
  /** How often in a row there was no answer about what is followed. */
  troubles: number;
  /** Something was decided about a share count after the last run ended. */
  hasDecided: boolean;
  /** What was under the list before a press. It keeps its room during the run, so nothing moves. */
  listed: Unused | null;
  now: number;
};

type Pending = Update & { state: "requested" | "running" };
const isPending = (update: Update | null): update is Pending =>
  update !== null && (update.state === "requested" || update.state === "running");

/** Before this time the API refuses a press. */
export const waitsUntil = ({ latest, now }: State): string | null =>
  latest?.retry_at != null && Date.parse(latest.retry_at) > now ? latest.retry_at : null;

export const canPress = (state: State): boolean =>
  state.latest !== null && state.latest.blocked_by === null && !state.isSending &&
  state.follow === null && waitsUntil(state) === null;

/** Share counts cannot be decided during a run (`ingest_running`). */
export const isLocked = ({ follow }: State): boolean => follow?.kind === "own" || follow?.kind === "other";

/** The run that is followed, once the API has told about it. */
export const followed = ({ follow, latest }: State): Update | null =>
  follow?.kind === "own" && latest !== null && isPending(latest.update) ? latest.update : null;

export const shownUpdate = ({ shown, latest }: State): Update | null =>
  shown !== null && latest?.update?.id === shown ? latest.update : null;

export type Unused = {
  count: number;
  /** `press`: an update uses them. `no_use`: not a press either. `later`: after the next complete read. */
  kind: "press" | "no_use" | "later";
};
/** Decisions about share counts that no number uses yet. Nobody is asked to press in vain. */
export function unusedOf(state: State): Unused | null {
  const count = state.latest?.unused_decisions ?? 0;
  if (count === 0 || state.follow !== null || state.isSending) {
    return null;
  }
  const last = state.latest!.update;
  // A run that could not look does not say how many. It did not use any of them.
  const left = last?.unused_decisions ?? (last?.id === state.shown ? count : 0);
  if (last?.state === "finished" && count <= left && !state.hasDecided) {
    // `not_needed` with something left: an earlier run had read the reports in part.
    const isInVain = last.reports === "partial" || last.reports === "not_needed";
    return { count, kind: isInVain ? "no_use" : "later" };
  }
  return canPress(state) ? { count, kind: "press" } : null;
}

/** Everything of the owner is loaded again. What is on the screen stays until the new data is there. */
const loadAgain = () => void cache.invalidateQueries({ queryKey: ["mine"] });

/** One for a page that is open. It asks only while it is started. */
export function createUpdates() {
  let state: State = {
    latest: null,
    problem: null,
    isSending: false,
    follow: null,
    shown: null,
    said: null,
    troubles: 0,
    hasDecided: false,
    listed: null,
    now: Date.now(),
  };
  const listeners = new Set<() => void>();
  let running: AbortController | null = null;
  let asking: ReturnType<typeof setTimeout> | undefined;
  let waking: ReturnType<typeof setTimeout> | undefined;
  let asked = 0; // looks that were sent
  let taken = 0; // the newest of them that was used
  let turn = 0; // of what is followed
  let since = 0;

  function set(changes: Partial<State>): void {
    state = { ...state, ...changes, now: Date.now() };
    if (state.follow === null && !state.isSending) {
      state.listed = shownUpdate(state) === null ? unusedOf(state) : null;
    }
    clearTimeout(waking);
    const until = waitsUntil(state);
    if (until !== null && running !== null) {
      const ms = Math.min(Date.parse(until) - state.now, LONGEST_TIMER_MS);
      waking = setTimeout(() => set({}), ms + 1);
    }
    listeners.forEach((listener) => listener());
  }

  function start(follow: Follow): Partial<State> {
    turn = 0;
    since = Date.now();
    return { follow, troubles: 0 };
  }

  function pause(): number {
    if (state.follow?.kind === "unsure") {
      return LOOK_AGAIN_MS;
    }
    const first = POLL_MS[turn++];
    const passed = Date.now() - since;
    return first ?? SLOWER.find(({ until }) => passed < until)?.every ?? SLOWEST_MS;
  }

  function next(ms?: number): void {
    clearTimeout(asking);
    if (running !== null && state.follow !== null && document.visibilityState !== "hidden") {
      asking = setTimeout(() => void look(), ms ?? pause());
    }
  }

  /** The newest answer, and what it means for what is followed here. */
  function take(latest: UpdateStatus): void {
    const { update } = latest;
    const { follow, latest: before } = state;
    const id = update?.id ?? null;
    const isBusy = latest.blocked_by === "update_running";
    const other: Follow = { kind: "other", quiet: 0 };
    const changes: Partial<State> = { latest, problem: null, troubles: 0 };
    let hasEnded = false;

    if (isPending(update)) {
      // Also one of another tab: it is the same timer.
      if (follow?.kind !== "own" || follow.id !== id) {
        Object.assign(changes, start({ kind: "own", id: update.id }));
      }
      Object.assign(changes, { shown: null, said: null });
    } else if (follow?.kind === "own") {
      hasEnded = true;
      const isFound = id === follow.id;
      Object.assign(changes, { shown: isFound ? id : null, said: isFound ? null : { kind: "lost" }, hasDecided: false });
      Object.assign(changes, isBusy ? start({ ...other, quiet: QUIET_LOOKS }) : { follow: null });
    } else if (follow?.kind === "unsure") {
      const isNew = update !== null && id !== follow.before && Date.parse(update.asked_at) >= follow.at - CLOCK_MS;
      const looks = follow.looks + 1;
      if (isNew) {
        hasEnded = true;
        Object.assign(changes, { follow: null, shown: id, hasDecided: false });
      } else if (looks < LOOKS) {
        changes.follow = { ...follow, looks };
      } else {
        const { problem } = follow;
        changes.said = problem.reason === "answer" ? { kind: "other", problem } : { kind: "not_found" };
        Object.assign(changes, isBusy ? start(other) : { follow: null });
      }
    } else if (isBusy) {
      Object.assign(
        changes,
        follow === null
          ? { ...start(other), said: null }
          : { follow: { kind: "other", quiet: Math.max(0, follow.quiet - 1) } },
      );
    } else if (follow !== null) {
      hasEnded = true;
      changes.follow = null;
      // A result that is shown stays: this was only the end of the same run.
      changes.said = state.shown === id && id !== null ? null : { kind: "other_ended" };
    }
    if (!isPending(update) && before !== null && id !== (before.update?.id ?? null) && !hasEnded) {
      hasEnded = true; // a run of another tab, from its start to its end
      changes.hasDecided = false;
    }
    if (changes.shown === undefined && state.shown !== null && state.shown !== id) {
      changes.shown = null; // it is not the last one any more
    }
    set(changes);
    if (hasEnded) {
      loadAgain();
    }
  }

  /** An older answer that comes late is not used. */
  async function look(): Promise<void> {
    const own = running;
    if (own === null) {
      return;
    }
    clearTimeout(asking);
    const number = ++asked;
    let ms: number | undefined;
    try {
      const { data } = await unwrap(api.mine.GET("/api/v1/data-updates/latest", { signal: own.signal }));
      if (running !== own || number < taken) {
        return;
      }
      taken = number;
      take(data);
    } catch (error) {
      if (running !== own || number < taken) {
        return;
      }
      const problem = asProblem(error);
      set(state.latest === null ? { problem, troubles: state.troubles + 1 } : { troubles: state.troubles + 1 });
      ms = waitOf(problem) ?? AGAIN_MS;
    }
    if (number === asked) {
      next(ms);
    }
  }

  async function press(): Promise<void> {
    const own = running;
    set({});
    if (own === null || !canPress(state)) {
      return;
    }
    const before = state.latest?.update?.id ?? null;
    const at = Date.now();
    set({ isSending: true, said: null, shown: null });
    let problem: Problem | null = null;
    let id: string | null = null;
    try {
      const { data } = await unwrap(api.mine.POST("/api/v1/data-updates", { signal: own.signal }));
      id = data.id;
    } catch (error) {
      problem = asProblem(error);
    }
    if (running !== own) {
      return;
    }
    asked += 1;
    taken = asked; // a look from before this answer knows less
    if (problem === null) {
      set(start({ kind: "own", id: id! }));
      await look();
    } else {
      await refused(problem, before, at);
    }
    if (running === own) {
      set({ isSending: false });
    }
  }

  async function refused(problem: Problem, before: string | null, at: number): Promise<void> {
    const { code, status, details } = problem;
    if (problem.reason === "no_answer") {
      set({ said: { kind: "not_sent" } });
    } else if (problem.reason === "unsure" || (status ?? 0) >= 500) {
      // Nobody knows if it arrived. Only the last run can say that.
      set({ ...start({ kind: "unsure", before, at, looks: 0, problem }), isSending: false });
      await look();
    } else if (code === "CONFLICT") {
      const { reason, retry_at: until } = details;
      const latest = state.latest!;
      if (reason === "update_running") {
        set(start({ kind: "other", quiet: 0 }));
      } else if (reason === "too_soon") {
        set({ follow: null, latest: { ...latest, retry_at: typeof until === "string" ? until : latest.retry_at } });
      } else if (reason === "start_failed") {
        set({ follow: null, said: { kind: "start_failed" } });
      } else if (typeof reason === "string" && reason in BLOCKED) {
        set({ follow: null, latest: { ...latest, blocked_by: reason as Blocked } });
      } else {
        set({ follow: null, said: { kind: "refused", code: String(reason) } });
      }
      await look();
    } else if (code === "RATE_LIMITED") {
      const seconds = details.retry_after_seconds;
      set({ said: { kind: "rate_limited", seconds: typeof seconds === "number" ? seconds : 60 } });
    } else if (status === 401) {
      set({ said: { kind: "not_accepted" } });
      void session.check(); // the login may be over, and then everything of the owner goes away
    } else {
      set({ said: { kind: "other", problem } });
    }
  }

  function onVisible(): void {
    if (document.visibilityState === "hidden") {
      clearTimeout(asking);
    } else {
      set({});
      void look();
    }
  }

  return {
    now: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    press: () => void press(),
    look: () => void look(),
    /** After something about a share count was sent: how many are unused, and if a run is going on. */
    onDecision(wasSaved: boolean): void {
      if (wasSaved) {
        set({ hasDecided: true });
      }
      void look();
    },
    /** Returns how to stop. Whatever comes after that changes nothing. */
    start(): () => void {
      running = new AbortController();
      document.addEventListener("visibilitychange", onVisible);
      void look();
      return () => {
        running?.abort();
        running = null;
        clearTimeout(asking);
        clearTimeout(waking);
        document.removeEventListener("visibilitychange", onVisible);
      };
    },
  };
}
export type Updates = ReturnType<typeof createUpdates>;
