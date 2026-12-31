/** An API with made-up families, runs and jobs. Nothing here reaches the network. */

import { readFileSync } from "node:fs";

import type { Report } from "../lib/audit/report";
import type { Body, Family, Preview, Run, Strategy } from "../lib/backtest/form";

/** What GET /strategies answers, read from the Python code: the limits are written only there. */
export function strategiesOfTheApi(): Strategy[] {
  const file = "../../../packages/quanttouchstone/src/quanttouchstone/backtest/strategies.py";
  const text = readFileSync(new URL(file, import.meta.url), "utf8");
  const list = text.slice(text.indexOf("STRATEGIES: Mapping"));
  return list
    .split(/\bStrategy\(\s*(?=")/)
    .slice(1)
    .map((part) => {
      const code = /^"(\w+)"/.exec(part)?.[1] ?? "";
      const parameters = [
        ...part.matchAll(/_integer\("(\w+)", (\d+), (\d+)\)|Parameter\("(\w+)", "decimal", (\d+), (\d+)\)/g),
      ].map(([, whole, low, high, decimal, from, to]) => ({
        name: whole ?? decimal ?? "",
        kind: whole === undefined ? ("decimal" as const) : ("integer" as const),
        minimum: Number(low ?? from),
        maximum: Number(high ?? to),
      }));
      const pairs = /less_than=\((.*?)\),\n/.exec(part)?.[1] ?? "";
      return {
        code,
        parameters,
        less_than: [...pairs.matchAll(/\("(\w+)", "(\w+)"\)/g)].map(([, smaller = "", larger = ""]) => ({
          smaller,
          larger,
        })),
        needs_seed: part.includes("needs_seed=True"),
      };
    });
}

export const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
export const FAMILY: Family = {
  id: uuid(1),
  name: "แนวโน้ม",
  hypothesis: "ราคาที่ขึ้นมักขึ้นต่อ",
  n_runs: 0,
  n_trials: 0,
  external_trials: 0,
  created_at: "2026-12-20T03:00:00Z",
  expires_at: "2026-12-21T03:00:00Z",
} as Family;

export function run(number: number, changes: Partial<Run> = {}, metrics: Partial<Run["metrics"]> = {}): Run {
  return {
    id: uuid(100 + number),
    family_id: FAMILY.id,
    instrument_id: 1,
    symbol: "DM01",
    strategy: "sma_cross",
    params: { fast: 20, slow: 100 },
    start: "2022-01-03",
    end: "2026-12-18",
    costs: { commission_bps: 0, slippage_bps: 5 },
    rf: { annual: 0.02 },
    seed: 42,
    created_at: `2026-12-20T0${number % 10}:00:00Z`,
    notes: {},
    latest_audit: null,
    ...changes,
    metrics: {
      ...{ sharpe: 0.1, cagr: 0.02, volatility: 0.16, max_drawdown: -0.2, entries: 4, held_share: 0.4 },
      ...metrics,
    },
  } as Run;
}

type Reply = { status?: number; body: unknown } | "lost";
export const failure = (status: number, code: string, details: object = {}): Reply => ({
  status,
  body: { error: { code, message: "made up", request_id: "made-up-id", details } },
});

export class FakeApi {
  families: Family[] = [];
  runs: Run[] = [];
  /** Every request, as `POST /backtests`. */
  asked: { name: string; body: unknown }[] = [];
  warnings: { code: string; args: Record<string, unknown> }[] = [];
  /** Newest first, as the API has them. */
  audits: Report[] = [];
  /** What GET /audits/# adds to a report, by its ID. */
  auditWarnings: Record<string, { code: string; args: Record<string, unknown> }[]> = {};
  /** More of GET /backtests/#, like the equity. */
  detail: Record<string, unknown> = {};
  preview: Partial<Preview> = {};
  asOf = "2026-12-18";
  instruments = [
    { id: 1, symbol: "DM01", name_en: "Demo Tech 01", name_th: "เดโม เทคโนโลยี 01" },
    { id: 2, symbol: "DM02", name_en: "Demo Bank 02", name_th: null },
  ];
  /** What the job says each time that it is asked for. The last one stays. */
  job: Record<string, unknown>[] = [{ status: "queued" }];
  /** Answers instead of the normal ones, by the name of the request. */
  instead: Record<string, (body: never, turn: number) => Reply | null | Promise<Reply | null>> = {};

  constructor(readonly isDemo = true) {}

  count = (name: string) => this.asked.filter((one) => one.name === name).length;
  last = (name: string) => this.asked.filter((one) => one.name === name).at(-1)?.body;

  reach = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname, searchParams } = new URL(address, "http://api.example.test");
    const path = pathname.replace("/api/v1", "").replace(/\/([0-9a-f-]{36}|\d+)(?=\/|$)/g, "/#");
    const method = init.method ?? "GET";
    const text = init.body instanceof Blob ? await init.body.text() : "";
    const body: unknown = text === "" ? Object.fromEntries(searchParams) : JSON.parse(text);
    const name = `${method} ${path}`;
    const id = pathname.split("/").find((part) => part.length === 36) ?? "";
    this.asked.push({ name, body });
    const reply =
      (await this.instead[name]?.(body as never, this.count(name))) ?? this.normal(name, body as never, id);
    if (reply === "lost") {
      const { Problem } = await import("../lib/api/problem");
      throw new Problem(method === "GET" ? "no_answer" : "unsure");
    }
    return Response.json(reply.body, { status: reply.status ?? 200 });
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private normal(name: string, body: Record<string, any>, id: string): Exclude<Reply, "lost"> {
    const good = (data: unknown, status = 200, warnings: unknown[] = []) => ({
      status,
      body: {
        data,
        meta: { sources: [], as_of: this.asOf, freshness: null, is_demo: this.isDemo, warnings },
      },
    });
    switch (name) {
      case "GET /strategies":
        return good({ items: strategiesOfTheApi() });
      case "GET /families":
        return good({ items: this.families, next_cursor: null });
      case "POST /families": {
        const family = {
          ...FAMILY,
          ...(body as object),
          id: uuid(2 + this.families.length),
          n_trials: body.external_trials,
        };
        this.families.unshift(family);
        return good(family, 201);
      }
      case "PUT /families/#/external-trials":
        this.families = this.families.map((one) => ({ ...one, external_trials: body.external_trials }));
        return good(this.families[0]);
      case "GET /backtests":
        return good({
          items: this.runs.filter((one) => one.family_id === body.family_id),
          next_cursor: null,
        });
      case "GET /instruments/search": {
        const text = String(body.q).toLowerCase();
        const items = this.instruments.filter((one) => JSON.stringify(one).toLowerCase().includes(text));
        return good({ items });
      }
      case "GET /instruments/#":
        return good(this.instruments[0]);
      case "GET /instruments/#/prices":
        return good({
          symbol: "DM01",
          rows: [
            { date: "2026-10-30", close: 60 },
            { date: "2026-11-02", close: 71.5 },
            { date: "2026-11-30", close: 64.25 },
            { date: "2026-12-18", close: 69.58 },
          ],
        });
      case "POST /backtests/preview":
        return good(this.previewOf(body as unknown as Body), 200, this.warnings);
      case "POST /backtests":
        return good({ job_id: uuid(900), status: "queued" }, 202);
      case "GET /audits":
        return good({
          items: this.audits
            .filter((one) => body.backtest_id === undefined || one.run_id === body.backtest_id)
            .slice(0, Number(body.limit ?? 50)),
          next_cursor: null,
        });
      case "GET /audits/#": {
        const report = this.audits.find((one) => one.id === id);
        return report === undefined
          ? (failure(404, "NOT_FOUND") as Exclude<Reply, "lost">)
          : good(report, 200, this.auditWarnings[id]);
      }
      case "GET /backtests/#": {
        const found = this.runs.find((one) => one.id === id);
        return found === undefined
          ? (failure(404, "NOT_FOUND") as Exclude<Reply, "lost">)
          : good({ ...found, purged_at: null, configs: [], equity: null, ...this.detail });
      }
      case "POST /backtests/#/audit":
        return good({ job_id: uuid(901), status: "queued" }, 202);
      case "GET /jobs/#": {
        const now = this.job[Math.min(this.count(name), this.job.length) - 1];
        return good({ id: uuid(900), progress: 0, error_code: null, resource_id: null, ...now });
      }
      case "DELETE /jobs/#":
        return good({ id: uuid(900), status: "cancelled" });
      default:
        throw new Error(`nobody made up ${name}`);
    }
  }

  private previewOf(body: Body): Preview {
    return {
      start: body.start ?? "2022-01-03",
      end: body.end ?? "2026-12-18",
      days: 1250,
      costs: body.costs ?? { commission_bps: 0, slippage_bps: 5 },
      rf: body.rf ?? { annual: 0.02 },
      rf_source: body.rf ? "request" : "demo",
      n_configs: 1,
      n_trials_now: this.families[0]?.n_trials ?? 0,
      trials_to_add: 1,
      blocking: [],
      ...this.preview,
    } as Preview;
  }
}
