/** Made-up answers of GET /status/data and GET /share-approvals. */

import type { ShareCount } from "../lib/status/approvals";
import type { DataStatus, Source } from "../lib/status/sources";

export const NOW = new Date("2026-12-31T05:00:00Z");
const DONE = "2026-12-31T00:12:00Z";

export const source = (id: string, changes: Partial<Source> = {}): Source => {
  const [job = "", provider = ""] = id.split("/");
  return {
    job, provider,
    is_weekly: false, status: "succeeded", succeeded_at: DONE,
    data_through: null, expected_through: null, received: null, expected: null,
    error: null, is_late: false,
    ...changes,
  };
};
const day = { data_through: "2026-12-30", expected_through: "2026-12-30" };

/** Everything is as it should be. */
export const SOURCES: Record<string, Partial<Source>> = {
  "prices/alpaca": { ...day, received: 507, expected: 507 },
  "btc/alpaca": { ...day, received: 1, expected: 1 },
  "rates/us_treasury": { ...day, received: 250 },
  "fx/ecb": { ...day, received: 251 },
  "fx/fed": { data_through: "2026-12-26", expected_through: "2026-12-26", received: 249 },
  "valuations/calculated": { ...day, received: 503, expected: 503 },
  "indicators/calculated": { ...day, received: 507, expected: 507 },
  "cleanup/local": { succeeded_at: "2026-12-31T00:20:00Z" },
  "reference/wikipedia": { is_weekly: true },
  "index_check/wikipedia": { is_weekly: true, received: 503, expected: 503 },
  "reference/manual": { is_weekly: true },
  "approvals/manual": { is_weekly: true },
  "sec/sec_edgar": { is_weekly: true, received: 503, expected: 503 },
};
export const NEVER: Partial<Source> = {
  status: "never", succeeded_at: null, data_through: null, received: null, expected: null,
};
export const HOSTED = ["us_treasury", "ecb", "fed", "wikipedia", "manual", "sec_edgar"];

export function status(
  changes: Record<string, Partial<Source>> = {},
  rest: Partial<DataStatus> & { providers?: string[] } = {},
): DataStatus {
  const { providers, ...more } = rest;
  const ids = [...new Set([...Object.keys(SOURCES), ...Object.keys(changes)])];
  return {
    sources: ids
      .filter((id) => providers?.includes(id.split("/")[1]!) ?? true)
      .map((id) => source(id, { ...SOURCES[id], ...changes[id] })),
    dividend_gaps: [],
    database_bytes: 212_400_000,
    ...more,
  };
}

export const demo = (changes: Partial<Source> = {}, rest: Partial<DataStatus> = {}): DataStatus => ({
  sources: [source("demo_build/synthetic", { data_through: "2026-12-30", received: 40, expected: 40, ...changes })],
  dividend_gaps: [],
  database_bytes: null,
  ...rest,
});

export const share = (symbol: string, changes: Partial<ShareCount> = {}): ShareCount => ({
  symbol,
  name: `${symbol} Made Up Inc.`,
  accession: `0-26-${symbol}`,
  filed_at: "2026-12-20",
  report_url: `https://www.sec.gov/Archives/${symbol}.htm`,
  cover_shares: 1_234_567_890,
  cover_as_of: "2026-12-10",
  average_shares: 1_200_000_001,
  proposed_shares: 1_200_000_000,
  left_out_shares: 34_567_890,
  method: "cover minus shares held by a trust",
  status: "waiting",
  current_shares: null,
  current_state: "empty",
  approval: null,
  last_approval: null,
  automatic_stopped: false,
  can_approve: true,
  blocked_by: [],
  command: null,
  notes: [],
  ...changes,
} as ShareCount);

export const approved = (item: ShareCount): ShareCount => ({
  ...item,
  status: "approved",
  can_approve: false,
  automatic_stopped: false,
  approval: {
    accession: item.accession,
    cover_shares: item.cover_shares,
    cover_as_of: item.cover_as_of,
    use_shares: item.proposed_shares!,
    decided_by: "owner",
    decided_at: NOW.toISOString(),
  } as ShareCount["approval"],
});
