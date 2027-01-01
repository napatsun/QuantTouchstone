/**
 * What GET /status/data says, in the terms of the page (spec 09, section 6). Only `is_late` of the API
 * makes a source late. Nothing here knows when a job will run again, because the API does not either.
 */

import type { components } from "../api/schema";

export type Source = components["schemas"]["SourceStatus"];
export type DataStatus = components["schemas"]["DataStatus"];

export type RowName =
  | ("prices" | "btc" | "indicators")
  | ("ecb" | "fed" | "rates")
  | ("valuations" | "sec" | "index_check");
export type InternalName = "cleanup" | "reference_index" | "reference_assets" | "approvals";

/** In the order of the page. A job counts only together with its provider. */
export const GROUPS = {
  prices: { "prices/alpaca": "prices", "btc/alpaca": "btc", "indicators/calculated": "indicators" },
  money: { "fx/ecb": "ecb", "fx/fed": "fed", "rates/us_treasury": "rates" },
  companies: {
    "valuations/calculated": "valuations",
    "sec/sec_edgar": "sec",
    "index_check/wikipedia": "index_check",
  },
} as const satisfies Record<string, Record<string, RowName>>;
export type GroupName = keyof typeof GROUPS;

export const INTERNAL: Record<string, InternalName> = {
  "cleanup/local": "cleanup",
  "reference/wikipedia": "reference_index",
  "reference/manual": "reference_assets",
  "approvals/manual": "approvals",
};
const NOT_FETCHED = ["calculated", "local", "manual"];

const ROWS = Object.assign({}, ...Object.values(GROUPS)) as Record<string, RowName>;
const idOf = ({ job, provider }: Source): string => `${job}/${provider}`;

/** One source with its place on the page. `name` is null for one that this page does not know. */
export type Row = { source: Source; name: RowName | null };
export type Internal = { source: Source; name: InternalName };
export type Sorted = {
  groups: { name: GroupName | "others"; rows: Row[] }[];
  rows: Row[];
  internal: Internal[];
};

/** Every source of the answer is in `rows` or in `internal`, so none gets lost without a word. */
export function sortSources(sources: Source[]): Sorted {
  const byId = new Map(sources.map((source) => [idOf(source), source]));
  const groups: Sorted["groups"] = (Object.keys(GROUPS) as GroupName[]).map((name) => ({
    name,
    rows: Object.entries(GROUPS[name]).flatMap(([id, row]) => {
      const source = byId.get(id);
      return source ? [{ source, name: row }] : [];
    }),
  }));
  const isKnown = (source: Source) => idOf(source) in ROWS || idOf(source) in INTERNAL;
  const others = sources.filter((source) => !isKnown(source)).map((source) => ({ source, name: null }));
  const all = [...groups, { name: "others" as const, rows: others }].filter(({ rows }) => rows.length > 0);
  return {
    groups: all,
    rows: all.flatMap(({ rows }) => rows),
    internal: sources.flatMap((source) => {
      const name = INTERNAL[idOf(source)];
      return name === undefined ? [] : [{ source, name }];
    }),
  };
}

const DAY = 86_400_000;
const number = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY;
/** The day in Thailand, as all times of the page. */
const thaiDay = (instant: number): string => new Date(instant + 7 * 3_600_000).toISOString().slice(0, 10);

/** Calendar days from the last day that is there to the day that should be. Null without the two. */
export function daysLate({ data_through: through, expected_through: expected }: Source): number | null {
  const days = through === null || expected === null ? 0 : number(expected) - number(through);
  return days > 0 ? days : null;
}

/** Calendar days in Thailand since a run was complete. */
export const daysSince = (instant: string, now: number): number =>
  Math.max(0, number(thaiDay(now)) - number(thaiDay(Date.parse(instant))));

export type Lack =
  /** There never was a run. The API does not call this late. */
  | "never"
  /** There were runs, and none of them was complete. */
  | "incomplete";
export const lackOf = ({ status, succeeded_at }: Source): Lack | null =>
  status === "never" ? "never" : succeeded_at === null ? "incomplete" : null;

/** What is wrong with the data of a source, the worst first. A source has at most one of them. */
export const isLate = (source: Source): boolean => source.is_late && lackOf(source) === null;

/** What the last run did, for a source whose data is not late. */
export const lastRun = (source: Source): "failed" | "partial" | "running" | null =>
  source.status === "failed" || source.status === "partial" || source.status === "running"
    ? source.status
    : null;

/** By how many symbols the two lists differ. Never a share of what is complete (spec 05, section 3). */
export const differences = ({ status, received, expected }: Source): number | null =>
  status === "succeeded" && received !== null && expected !== null ? expected - received : null;

/** The newest time at which something came from outside. Our own jobs fetch nothing. */
export function lastFetched({ rows }: Sorted): string | null {
  const times = rows
    .filter(({ source }) => !NOT_FETCHED.includes(source.provider))
    .flatMap(({ source }) => source.succeeded_at ?? []);
  return times.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

/** 1 MB is 1,000,000 bytes here. */
export const MB = 1_000_000;
export const MAX_MB = 700;
export const isTooBig = (bytes: number | null): boolean => bytes !== null && bytes > MAX_MB * MB;

export const hasInternalProblem = ({ source }: Internal): boolean =>
  source.is_late || source.status === "failed" || source.status === "partial";
