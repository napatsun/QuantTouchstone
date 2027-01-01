/**
 * Simulates whenever a setting changes, and keeps the results in the memory of the page (spec 09,
 * section 6). The demo and the owner have a store of their own.
 *
 * - Several changes become one job. A result for other settings never replaces that of the present ones.
 * - The request for a job is never sent twice by itself. Nobody counts simulations, so somebody who
 *   reads that it may be lost can press the button (spec 09, section 7).
 * - The browser keeps only the ID of the last job, until the tab is closed (spec 11, section 6).
 * - Only jobs that this store made are cancelled.
 */

import type { Choice } from "../api/choice";
import { api, unwrap } from "../api/client";
import { AGAIN_MS, asProblem, followJob, type Unfinished, wait, waitOf } from "../api/jobs";
import { Problem } from "../api/problem";
import type { components } from "../api/schema";
import { cache } from "../api/use-answer";
import { inTab } from "../browser-storage";
import { session } from "../login/session";
import { onSignOut } from "../login/signed-out";
import {
  exampleOf,
  type Issue,
  type Model,
  type Result,
  type Shape,
  START_HORIZON,
  targetOf,
  textOfTarget,
} from "./settings";

/** Changes that come this soon after each other become one job. */
export const SETTLE_MS = 600;
const KEEPS = 24; // results
const DEMO_ASSET = "DM01";

export type Asset = { id: number; symbol: string };
type Instrument = components["schemas"]["Instrument"];
type Settings = { asset: Asset; horizon: number; target: number | null };
export type Done = Settings & {
  id: string;
  /** The last day of the prices when it was asked for. */
  asOf: string;
  result: Result;
};

export type Trouble =
  | { kind: "refused"; problem: Problem; until: number | null }
  | { kind: "failed"; problem: Problem }
  | { kind: "unsure" | "interrupted" | "cancelled" | "gone" | "purged" | "no_price" };
export type Work =
  | { state: "idle" }
  /** `waiting`: something changed a moment ago. `resuming`: a job from before the page was loaded. */
  | { state: "waiting" | "sending" | "resuming"; trouble: Problem | null }
  | { state: Unfinished; progress: number; trouble: Problem | null }
  | ({ state: "stopped" } & Trouble);

export type Now = {
  asset: Asset | null;
  /** As it was typed, once the field was left. */
  text: string;
  horizon: number;
  issue: Issue | null;
  model: Model;
  shape: Shape;
  /** The last result. It can be of other settings, and then the page says of which. */
  shown: Done | null;
  isCurrent: boolean;
  work: Work;
};

type Flight = {
  /** Null: from before the page was loaded, so its settings are in its result. */
  of: (Settings & { asOf: string }) | null;
  id: string | null;
  status: Unfinished | null;
  progress: number;
  trouble: Problem | null;
  isDropped: boolean;
  stop: AbortController;
};

const keyOf = ({ asset, horizon, target }: Settings) => `${asset.id} ${horizon} ${target}`;

const PLACE = "simulation-job";
const ID = /^[0-9a-f-]{36}$/;
function remembered(view: Choice): string | null {
  try {
    const id = inTab.getItem(`${PLACE}:${view}`);
    return id !== null && ID.test(id) ? id : null;
  } catch {
    return null;
  }
}
function remember(view: Choice, id: string | null): void {
  try {
    if (id === null) {
      inTab.removeItem(`${PLACE}:${view}`);
    } else {
      inTab.setItem(`${PLACE}:${view}`, id);
    }
  } catch {
    // Then the result is gone with the page.
  }
}

/** With the same key as `useAnswer` has for it, so both ask only once. */
const instrumentOf = async (view: Choice, id: number): Promise<Instrument> => {
  const { data } = await cache.fetchQuery({
    queryKey: [view, "instrument", id],
    queryFn: ({ signal }) =>
      unwrap(
        api[view].GET("/api/v1/instruments/{instrument_id}", {
          params: { path: { instrument_id: id } },
          signal,
        }),
      ),
  });
  return data;
};

const isSameAsNow = ({ code, details }: Problem): boolean =>
  code === "VALIDATION" &&
  Array.isArray(details.fields) &&
  details.fields.some((one: { problem?: unknown } | null) => one?.problem === "same_as_the_price_now");

function createStore(view: Choice) {
  let asset: Asset | null = null;
  let text = "";
  let horizon: number = START_HORIZON;
  let close: number | null = null;
  /** The demo gives a target for an asset, once its price is known. */
  let needsExample = false;
  let serverIssue: Issue | null = null;
  /** Chosen while the settings of an old result were not known yet. */
  let isHorizonChosen = false;
  let model: Model = "gbm";
  let shape: Shape = "bands";

  let shown: Done | null = null;
  const memory = new Map<string, Done>();
  let flight: Flight | null = null;
  let trouble: Trouble | null = null;
  let blocked: (Trouble & { kind: "refused" }) | null = null;
  let isWaiting = false;

  let isOpen = false;
  let leaving = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let turn = 0;
  const listeners = new Set<() => void>();

  /** Null while something is missing or wrong. */
  function settings(): Settings | null {
    const found = targetOf(text, close);
    return asset === null || needsExample || serverIssue !== null || "issue" in found
      ? null
      : { asset, horizon, target: found.target };
  }
  const isOfNow = (one: Flight): boolean => {
    const now = settings();
    return one.of === null ? asset === null : now !== null && keyOf(one.of) === keyOf(now);
  };

  function workNow(): Work {
    if (trouble !== null) {
      return { state: "stopped", ...trouble };
    }
    if (flight !== null && isOfNow(flight)) {
      const { id, of, status, progress, trouble: why } = flight;
      if (of === null) {
        return { state: "resuming", trouble: why };
      }
      return id === null || status === null
        ? { state: "sending", trouble: null }
        : { state: status, progress, trouble: why };
    }
    return isWaiting ? { state: "waiting", trouble: null } : { state: "idle" };
  }
  function read(): Now {
    const found = targetOf(text, close);
    const now = settings();
    return {
      asset,
      text,
      horizon,
      issue: needsExample ? null : "issue" in found ? found.issue : serverIssue,
      model,
      shape,
      shown,
      isCurrent: shown !== null && now !== null && keyOf(shown) === keyOf(now),
      work: workNow(),
    };
  }
  let now = read();
  function publish(): void {
    now = read();
    listeners.forEach((listener) => listener());
  }

  /** Nobody waits for it any more. Whether the API hears of it does not matter for the next one. */
  function drop(one: Flight | null): void {
    if (one !== null) {
      one.isDropped = true;
      one.stop.abort();
      if (one.id !== null) {
        cancel(one.id);
      }
    }
  }
  const cancel = (id: string) =>
    void unwrap(api[view].DELETE("/api/v1/jobs/{job_id}", { params: { path: { job_id: id } } })).catch(
      () => undefined,
    );

  function show(done: Done): void {
    shown = done;
    trouble = null;
    isWaiting = false;
    remember(view, done.id);
  }

  /** It ended without a result. The last one stays, and it is what a new page goes back to. */
  function fail(one: Flight, why: Trouble | null): void {
    if (flight !== one) {
      return;
    }
    const isAbout = isOfNow(one);
    flight = null;
    remember(view, shown?.id ?? null);
    if (isAbout) {
      trouble = why;
      isWaiting = false;
    }
    publish();
  }

  async function watch(one: Flight): Promise<void> {
    const { id } = one;
    if (id === null) {
      return;
    }
    const signal = AbortSignal.any([leaving.signal, one.stop.signal]);
    const ended = await followJob(view, id, signal, {
      onStatus: (status) => {
        Object.assign(one, status, { trouble: null });
        publish();
      },
      onTrouble: (problem) => {
        one.trouble = problem;
        publish();
      },
    });
    if (ended === null) {
      return;
    }
    if (ended === "gone") {
      fail(one, { kind: "gone" });
    } else if (ended.status === "succeeded") {
      await collect(one, id, signal);
    } else if (ended.status === "failed") {
      fail(one, { kind: "failed", problem: new Problem("answer", 500, ended.error_code) });
    } else {
      fail(one, { kind: ended.status });
    }
  }

  /** Reading it again and again changes nothing. */
  async function collect(one: Flight, id: string, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        const path = { simulation_id: id };
        const { data } = await unwrap(api[view].GET("/api/v1/montecarlo/{simulation_id}", { params: { path }, signal }));
        if (!signal.aborted) {
          arrive(one, data);
        }
        return;
      } catch (error) {
        const problem = asProblem(error);
        if (signal.aborted || problem.status === 401) {
          return;
        }
        if (!problem.canRetry) {
          fail(one, problem.status === 404 ? { kind: "gone" } : { kind: "failed", problem });
          return;
        }
        one.trouble = problem;
        publish();
        await wait(waitOf(problem) ?? AGAIN_MS, signal);
      }
    }
  }

  function arrive(one: Flight, data: components["schemas"]["SimulationShown"]): void {
    const { result, instrument_id, symbol } = data;
    const isResumed = one.of === null && asset === null;
    const known = instrument_id === null || symbol === null ? null : { id: instrument_id, symbol };
    if (result === null || result.kind !== "price") {
      if (isResumed && known !== null && flight === one) {
        // What was asked for is deleted too, so only the asset is known.
        flight = null;
        asset = known;
        needsExample = view === "demo";
        trouble = { kind: "purged" };
        remember(view, null);
        publish();
      } else {
        fail(one, { kind: "purged" });
      }
      return;
    }
    const of = one.of ?? (known && {
      asset: known,
      horizon: result.horizon_days,
      target: result.target_price,
      asOf: result.last_day,
    });
    if (of === null) {
      fail(one, { kind: "gone" });
      return;
    }
    const done: Done = { ...of, id: data.id, result };
    memory.delete(keyOf(of));
    memory.set(keyOf(of), done);
    const [oldest] = memory.keys();
    if (memory.size > KEEPS && oldest !== undefined) {
      memory.delete(oldest);
    }
    if (isResumed) {
      asset = of.asset;
      horizon = isHorizonChosen ? horizon : of.horizon;
      text = textOfTarget(of.target);
      close = null;
    }
    const isAbout = isOfNow({ ...one, of });
    if (flight === one) {
      flight = null;
    }
    if (isAbout || isResumed) {
      show(done);
    } else {
      remember(view, shown?.id ?? null);
    }
    publish();
    if (isResumed && !isAbout) {
      void settle();
    }
  }

  async function send(wanted: Settings, asOf: string): Promise<void> {
    const before = flight;
    const one: Flight = {
      of: { ...wanted, asOf },
      id: null,
      status: null,
      progress: 0,
      trouble: null,
      isDropped: false,
      stop: new AbortController(),
    };
    flight = one;
    isWaiting = false;
    drop(before);
    publish();
    try {
      const { data } = await unwrap(
        api[view].POST("/api/v1/montecarlo/price", {
          body: {
            instrument_id: wanted.asset.id,
            horizon_days: wanted.horizon,
            // Left out: the defaults of the API, which the page shows from the result.
            ...(wanted.target === null ? {} : { target_price: wanted.target }),
          } as components["schemas"]["PriceRequest"],
        }),
      );
      if (one.isDropped) {
        cancel(data.job_id); // it was replaced while its answer was on the way
        return;
      }
      one.id = data.job_id;
      one.status = data.status;
      remember(view, data.job_id);
      publish();
      if (isOpen) {
        await watch(one);
      }
    } catch (error) {
      const problem = asProblem(error);
      if (one.isDropped) {
        return;
      }
      if (problem.status === 401) {
        fail(one, null);
      } else if (problem.reason === "unsure") {
        fail(one, { kind: "unsure" });
      } else if (isSameAsNow(problem)) {
        void cache.invalidateQueries({ queryKey: [view, "instrument", wanted.asset.id] });
        if (isOfNow(one)) {
          serverIssue = "same_as_the_price_now";
        }
        flight = null;
        publish();
      } else {
        fail(one, refusal(problem));
      }
    }
  }

  /** After a 429, nothing is sent before the time is over, and then only when somebody asks. */
  function refusal(problem: Problem): Trouble {
    const ms = waitOf(problem);
    const why = { kind: "refused", problem, until: ms === null ? null : Date.now() + ms } as const;
    if (ms !== null) {
      blocked = why;
    }
    return why;
  }

  /** Brings the result of the present settings: from the memory, from a job that runs, or from a new one. */
  async function settle({ isForced = false, ms = SETTLE_MS } = {}): Promise<void> {
    const mine = ++turn;
    clearTimeout(timer);
    trouble = null;
    isWaiting = asset !== null;
    publish();
    if (asset === null) {
      return;
    }
    let price: Instrument["price"];
    try {
      ({ price } = await instrumentOf(view, asset.id));
    } catch (error) {
      if (mine === turn) {
        const problem = asProblem(error);
        isWaiting = false;
        trouble = problem.status === 401 ? null : refusal(problem);
        publish();
      }
      return;
    }
    if (mine !== turn) {
      return;
    }
    if (price === null) {
      isWaiting = false;
      trouble = { kind: "no_price" };
      publish();
      return;
    }
    close = price.close;
    if (needsExample) {
      needsExample = false;
      text = textOfTarget(exampleOf(close));
    }
    const wanted = settings();
    if (wanted === null) {
      isWaiting = false;
      publish();
      return;
    }
    const known = isForced ? undefined : memory.get(keyOf(wanted));
    // With a new day of prices, the same settings give another result.
    if (known !== undefined && (known.asOf === price.as_of || known.result.last_day >= price.as_of)) {
      const before = flight;
      flight = null;
      drop(before);
      show(known);
      publish();
      return;
    }
    if (flight !== null && isOfNow(flight)) {
      isWaiting = false;
      publish();
      return;
    }
    if (blocked?.until != null && Date.now() < blocked.until) {
      isWaiting = false;
      trouble = blocked;
      publish();
      return;
    }
    publish();
    const asOf = price.as_of;
    timer = setTimeout(() => void send(wanted, asOf), isForced ? 0 : ms);
  }

  /** The demo starts with an example, so that there is something to see. */
  async function example(): Promise<void> {
    const mine = ++turn;
    trouble = null;
    isWaiting = true;
    publish();
    try {
      const { data } = await cache.fetchQuery({
        queryKey: [view, "search", DEMO_ASSET],
        queryFn: ({ signal }) =>
          unwrap(api[view].GET("/api/v1/instruments/search", { params: { query: { q: DEMO_ASSET } }, signal })),
      });
      if (mine !== turn) {
        return;
      }
      const found = data.items.find(({ symbol }) => symbol === DEMO_ASSET);
      if (found === undefined) {
        isWaiting = false;
        publish();
        return;
      }
      asset = { id: found.id, symbol: found.symbol };
      needsExample = true;
      await settle({ ms: 0 });
    } catch (error) {
      if (mine === turn) {
        isWaiting = false;
        trouble = refusal(asProblem(error));
        publish();
      }
    }
  }

  const kept = remembered(view);
  if (kept !== null) {
    flight = {
      of: null,
      id: kept,
      status: null,
      progress: 0,
      trouble: null,
      isDropped: false,
      stop: new AbortController(),
    };
    now = read();
  } else if (view === "demo") {
    isWaiting = true;
    now = read();
  }

  return {
    now: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The page is open. Returns how to stop: nothing is asked while nobody looks. */
    open(): () => void {
      isOpen = true;
      leaving = new AbortController();
      if (flight !== null) {
        void watch(flight);
      }
      if (isWaiting) {
        void (asset === null ? example() : settle());
      }
      return () => {
        isOpen = false;
        turn += 1;
        clearTimeout(timer);
        leaving.abort();
      };
    },
    chooseAsset(next: Asset): void {
      if (next.id === asset?.id) {
        return;
      }
      asset = next;
      // A target is about one asset. That of the owner is never suggested.
      text = "";
      close = null;
      serverIssue = null;
      needsExample = view === "demo";
      void settle();
    },
    chooseHorizon(next: number): void {
      if (next !== horizon) {
        horizon = next;
        isHorizonChosen = asset === null;
        void settle();
      }
    },
    /** When the field is left, or with Enter. */
    setTarget(next: string): void {
      if (next.trim() === text && serverIssue === null) {
        return;
      }
      const before = settings();
      text = next.trim();
      serverIssue = null;
      needsExample = false;
      const after = settings();
      if (before !== null && after !== null && keyOf(before) === keyOf(after)) {
        publish(); // the same number in other words
      } else {
        void settle();
      }
    },
    /** These two only show the same result in another way. */
    chooseModel(next: Model): void {
      model = next;
      publish();
    },
    chooseShape(next: Shape): void {
      shape = next;
      publish();
    },
    /** Somebody asks for it, so it is a new job in any case. */
    again(): void {
      if (blocked?.until != null && Date.now() < blocked.until) {
        return;
      }
      void (asset === null ? view === "demo" && example() : settle({ isForced: true }));
    },
    destroy(): void {
      turn += 1;
      clearTimeout(timer);
      leaving.abort();
      if (flight !== null) {
        flight.isDropped = true;
        flight.stop.abort();
        flight = null;
      }
      memory.clear();
      shown = null;
    },
  };
}
export type Store = ReturnType<typeof createStore>;

const stores: Partial<Record<Choice, Store>> = {};
/** It stays while one is on other pages of the site. */
export const storeOf = (view: Choice): Store => (stores[view] ??= createStore(view));

function forgetTheOwner(): void {
  stores.mine?.destroy();
  delete stores.mine;
}
// The data of the owner is in the memory of the page only while the login is accepted.
session.subscribe(() => {
  const status = session.status();
  if (status !== "accepted") {
    forgetTheOwner();
  }
  if (status === "signed_out") {
    remember("mine", null);
  }
});
onSignOut(() => {
  forgetTheOwner();
  remember("mine", null);
});

/** As after a new load of the page. For tests. */
export function forgetStores(): void {
  Object.values(stores).forEach((store) => store.destroy());
  delete stores.demo;
  delete stores.mine;
}
