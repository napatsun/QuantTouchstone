/**
 * What the visitor sets for a backtest, and what is sent for it. The limits of the parameters come
 * from GET /strategies and are not written here (spec 09, section 6).
 */

import type { components } from "../api/schema";

type Schemas = components["schemas"];
export type Strategy = Schemas["StrategyInfo"];
export type Parameter = Schemas["ParameterInfo"];
export type Run = Schemas["RunItem"];
export type Family = Schemas["FamilyItem"];
export type Preview = Schemas["Preview"];
export type Body = Schemas["BacktestRequest"];

/** Where the fields start, and how far one press of a button goes. A test compares them with the API. */
export const STARTS: Record<string, Record<string, { value: number; step: number }>> = {
  buy_hold: {},
  sma_cross: { fast: { value: 20, step: 5 }, slow: { value: 100, step: 10 } },
  ema_trend: { n: { value: 100, step: 10 } },
  rsi_reversion: { low: { value: 30, step: 1 }, exit: { value: 55, step: 1 } },
  macd: {
    fast: { value: 12, step: 1 },
    slow: { value: 26, step: 1 },
    signal: { value: 9, step: 1 },
  },
  bollinger: { n: { value: 20, step: 5 }, k: { value: 2, step: 0.1 } },
  donchian: { n: { value: 20, step: 5 }, m: { value: 10, step: 5 } },
  random: { hold: { value: 10, step: 1 } },
};
export const FIRST_STRATEGY = "sma_cross";
const SEED = "42";
// The limits of these fields are in the OpenAPI only (spec 05, section 4).
const MAX_BPS = 500;
const RATE = { minimum: -5, maximum: 25 }; // percent a year
export const MAX_EXTERNAL = 1_000_000;

export type Asset = { id: number; symbol: string };
/** As it is typed. An empty text leaves the choice to the API. */
export type Form = {
  asset: Asset | null;
  strategy: string;
  params: Record<string, string>;
  /** Null: the costs of the market, which the preview tells. */
  costs: { commission: string; slippage: string } | null;
  start: string;
  end: string;
  /** Percent a year. */
  rf: string;
  seed: string;
};

/** Without the noise of a calculation with binary fractions: 7, and not 7.000000000000001. */
const clean = (value: number): number => Number(value.toFixed(10));
const percent = (share: number): string => String(clean(share * 100));

export function startParams(strategy: Strategy): Record<string, string> {
  return Object.fromEntries(
    strategy.parameters.map(({ name, minimum }) => [
      name,
      String(STARTS[strategy.code]?.[name]?.value ?? minimum),
    ]),
  );
}

export const newForm = (strategy: Strategy, asset: Asset | null): Form => ({
  asset,
  strategy: strategy.code,
  params: startParams(strategy),
  ...{ costs: null, start: "", end: "", rf: "", seed: SEED },
});

/** Another asset has other days, costs and maybe another currency. */
export const withAsset = (form: Form, asset: Asset): Form => ({
  ...form,
  asset,
  ...{ costs: null, start: "", end: "", rf: "" },
});

/** The same config again. */
export const formOf = (run: Run): Form => ({
  asset: { id: run.instrument_id, symbol: run.symbol },
  strategy: run.strategy,
  params: Object.fromEntries(Object.entries(run.params).map(([name, value]) => [name, String(value)])),
  costs: {
    commission: String(run.costs.commission_bps),
    slippage: String(run.costs.slippage_bps),
  },
  start: run.start,
  end: run.end,
  rf: "annual" in run.rf ? percent(run.rf.annual) : "", // UST13W is what the API takes by itself
  seed: String(run.seed),
});

export function toNumber(text: string): number {
  const plain = text.trim().replace("−", "-");
  return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : Number.NaN;
}

/** One press of − or +. It stays inside the limits, also from a value outside of them. */
export function stepped(text: string, by: number, limits: Parameter, start: number): string {
  const now = toNumber(text);
  const next = Number.isNaN(now) ? start : clean(now + by);
  return String(Math.min(limits.maximum, Math.max(limits.minimum, next)));
}

export type Issue =
  | { kind: "range"; minimum: number; maximum: number; isWhole: boolean }
  | { kind: "order"; smaller: string; larger: string }
  | { kind: "both_days" }
  | { kind: "day_order" };
/** By the `id` of the field on the page. */
export type Issues = Record<string, Issue>;

export const paramField = (name: string): string => `param-${name}`;

function inRange(text: string, minimum: number, maximum: number, isWhole: boolean): Issue | null {
  const value = toNumber(text);
  const isGood = value >= minimum && value <= maximum && (!isWhole || Number.isInteger(value));
  return isGood ? null : { kind: "range", minimum, maximum, isWhole };
}

export function issuesOf(form: Form, strategy: Strategy): Issues {
  const found: Issues = {};
  const add = (field: string, issue: Issue | null) => {
    if (issue !== null) {
      found[field] = issue;
    }
  };
  for (const { name, kind, minimum, maximum } of strategy.parameters) {
    add(paramField(name), inRange(form.params[name] ?? "", minimum, maximum, kind === "integer"));
  }
  for (const { smaller, larger } of strategy.less_than) {
    const areGood = !(paramField(smaller) in found) && !(paramField(larger) in found);
    if (areGood && toNumber(form.params[smaller] ?? "") >= toNumber(form.params[larger] ?? "")) {
      add(paramField(smaller), { kind: "order", smaller, larger });
    }
  }
  if (form.costs !== null) {
    add("commission", inRange(form.costs.commission, 0, MAX_BPS, false));
    add("slippage", inRange(form.costs.slippage, 0, MAX_BPS, false));
  }
  if ((form.start === "") !== (form.end === "")) {
    add(form.start === "" ? "start" : "end", { kind: "both_days" });
  } else if (form.start > form.end) {
    add("start", { kind: "day_order" });
  }
  if (form.rf.trim() !== "") {
    add("rf", inRange(form.rf, RATE.minimum, RATE.maximum, false));
  }
  if (strategy.needs_seed) {
    add("seed", inRange(form.seed, 0, Number.MAX_SAFE_INTEGER, true));
  }
  return found;
}

/** Only for a form without issues. */
export function bodyOf(form: Form, strategy: Strategy, family: string, asset: Asset): Body {
  return {
    family_id: family,
    strategy: form.strategy,
    instrument_id: asset.id,
    params: Object.fromEntries(
      strategy.parameters.map(({ name }) => [name, toNumber(form.params[name] ?? "")]),
    ),
    ...(form.start === "" ? {} : { start: form.start, end: form.end }),
    ...(form.costs === null
      ? {}
      : {
          costs: {
            commission_bps: toNumber(form.costs.commission),
            slippage_bps: toNumber(form.costs.slippage),
          },
        }),
    ...(form.rf.trim() === "" ? {} : { rf: { annual: clean(toNumber(form.rf) / 100) } }),
    seed: strategy.needs_seed ? toNumber(form.seed) : Number(SEED),
  };
}

/** Exactly the config of a run, to run it again or to ask the preview about its family. */
export const bodyOfRun = (
  run: Pick<Run, "family_id" | "strategy" | "instrument_id" | "params" | "start" | "end" | "costs"> &
    Pick<Run, "rf" | "seed">,
): Body => ({
  family_id: run.family_id,
  strategy: run.strategy,
  instrument_id: run.instrument_id,
  params: run.params,
  start: run.start,
  end: run.end,
  costs: { commission_bps: run.costs.commission_bps, slippage_bps: run.costs.slippage_bps },
  rf: run.rf,
  seed: run.seed,
});

const sameRate = (one: Run["rf"], other: Preview["rf"]): boolean =>
  other !== null && ("annual" in one ? "annual" in other && one.annual === other.annual : "series" in other);

/** Whether a run is exactly what the form would run. The preview has the values that were left out. */
export function isSame(run: Run, body: Body, preview: Preview): boolean {
  return (
    run.instrument_id === body.instrument_id &&
    run.strategy === body.strategy &&
    Object.entries(body.params).every(([name, value]) => run.params[name] === value) &&
    run.start === preview.start &&
    run.end === preview.end &&
    run.costs.commission_bps === preview.costs.commission_bps &&
    run.costs.slippage_bps === preview.costs.slippage_bps &&
    sameRate(run.rf, preview.rf) &&
    (run.strategy !== "random" || run.seed === body.seed)
  );
}
