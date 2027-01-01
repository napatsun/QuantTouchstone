/**
 * Decisions about share counts on /status (spec 05, section 3.1). Nothing is ever sent again by itself.
 * After every request that may have arrived the list is read again, and only the list says what is true.
 */

import { api, unwrap } from "../api/client";
import { Problem } from "../api/problem";
import type { components } from "../api/schema";
import { cache } from "../api/use-answer";
import { session } from "../login/session";

export type ShareCount = components["schemas"]["ShareCount"];
type List = components["schemas"]["Envelope_ShareCounts_"];

/** What the owner saw when the numbers were opened. Exactly this is sent. */
export type Seen = Pick<
  ShareCount,
  "accession" | "cover_shares" | "cover_as_of" | "average_shares" | "method"
> & { use_shares: number };
export const seenOf = (item: ShareCount): Seen | null =>
  item.can_approve && item.proposed_shares !== null
    ? {
        accession: item.accession,
        cover_shares: item.cover_shares,
        cover_as_of: item.cover_as_of,
        average_shares: item.average_shares,
        use_shares: item.proposed_shares,
        method: item.method,
      }
    : null;

/** Whether the list still says what is on the screen over the button "confirm". */
export function isSame(seen: Seen, item: ShareCount | undefined): boolean {
  const now = item && seenOf(item);
  return now != null && (Object.keys(seen) as (keyof Seen)[]).every((name) => now[name] === seen[name]);
}

export const KEY = ["share-approvals"];
const MINE = ["mine", ...KEY];

let asked = 0;
let shown = 0;
/** The list as it is now. An older answer that comes late does not replace a newer one. */
export async function reload(): Promise<ShareCount[]> {
  const turn = ++asked;
  await cache.cancelQueries({ queryKey: MINE }); // one from before the change
  const list: List = await unwrap(api.mine.GET("/api/v1/share-approvals"));
  if (turn > shown && session.status() === "accepted") {
    shown = turn;
    cache.setQueryData(MINE, list);
  }
  return list.data.items;
}

const REASONS = [
  "ingest_running",
  "report_changed",
  "not_waiting",
  "already_decided",
  "only_command",
] as const;
export type Said =
  | { kind: "approved"; use: number }
  | { kind: "revoked" | "approved_gone" | "revoked_gone" | "saved_not_loaded" }
  | { kind: (typeof REASONS)[number] | "not_found" | "not_sent" }
  | { kind: "rate_limited"; seconds: number }
  | { kind: "unsure" | "unsure_waiting" | "unsure_approved" | "unsure_gone" }
  | { kind: "changed" | "gone" }
  | { kind: "other"; problem: Problem };
export type Outcome = {
  said: Said;
  /** The list could not be read after it, so the buttons would be about something old. */
  isUnknown: boolean;
  /** Nothing was decided and nothing changed: the same step can be tried again by hand. */
  staysOpen: boolean;
};

function saidOf(problem: Problem): Said {
  const { code, status, details } = problem;
  if (problem.reason === "no_answer") {
    return { kind: "not_sent" };
  }
  const reason = REASONS.find((one) => one === details.reason);
  if (code === "CONFLICT" && reason !== undefined) {
    return { kind: reason };
  }
  if (code === "RATE_LIMITED") {
    const seconds = details.retry_after_seconds;
    return { kind: "rate_limited", seconds: typeof seconds === "number" ? seconds : 60 };
  }
  return status === 404 ? { kind: "not_found" } : { kind: "other", problem };
}

/** Nothing was written, and the list did not change because of it. */
const isHarmless = ({ reason, status, details }: Problem): boolean =>
  reason === "no_answer" || status === 429 || status === 401 || status === 403 ||
  details.reason === "ingest_running";

type Decision = { do: "approve"; symbol: string; seen: Seen } | { do: "revoke"; symbol: string; accession: string };

export async function decide(decision: Decision): Promise<Outcome> {
  const { symbol } = decision;
  let problem: Problem | null = null;
  try {
    if (decision.do === "approve") {
      const { accession, cover_shares, use_shares } = decision.seen;
      await unwrap(
        api.mine.POST("/api/v1/share-approvals", { body: { symbol, accession, cover_shares, use_shares } }),
      );
    } else {
      const body = { symbol, accession: decision.accession };
      await unwrap(api.mine.POST("/api/v1/share-approvals/revoke", { body }));
    }
  } catch (error) {
    problem = error instanceof Problem ? error : new Problem("unsure");
  }
  if (problem !== null && isHarmless(problem)) {
    if (problem.status === 401) {
      void session.check(); // the login may be over, and then everything of the owner goes away
    }
    return { said: saidOf(problem), isUnknown: false, staysOpen: true };
  }
  // After an error of the server nobody knows either whether it was saved.
  const isUnsure = problem !== null && (problem.reason === "unsure" || (problem.status ?? 0) >= 500);
  let items: ShareCount[];
  try {
    items = await reload();
  } catch {
    const said: Said =
      problem === null ? { kind: "saved_not_loaded" } : isUnsure ? { kind: "unsure" } : saidOf(problem);
    return { said, isUnknown: true, staysOpen: false };
  }
  if (problem !== null && !isUnsure) {
    return { said: saidOf(problem), isUnknown: false, staysOpen: false };
  }
  return { said: truth(decision, items, isUnsure), isUnknown: false, staysOpen: false };
}

/** What the new list says about a request that was answered, or that got no answer. */
function truth(decision: Decision, items: ShareCount[], isUnsure: boolean): Said {
  const item = items.find(({ symbol }) => symbol === decision.symbol);
  const accession = decision.do === "approve" ? decision.seen.accession : decision.accession;
  const isHere = item?.accession === accession;
  const isApproved = isHere && item.approval !== null;
  if (decision.do === "approve") {
    if (isApproved && item.approval!.use_shares === decision.seen.use_shares) {
      return { kind: "approved", use: decision.seen.use_shares };
    }
    return { kind: !isUnsure ? "approved_gone" : isHere ? "unsure_waiting" : "unsure_gone" };
  }
  if (isHere && !isApproved) {
    return { kind: "revoked" };
  }
  return { kind: !isUnsure ? "revoked_gone" : isApproved ? "unsure_approved" : "unsure_gone" };
}
