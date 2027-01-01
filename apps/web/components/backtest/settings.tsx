"use client";

import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { api, unwrap } from "../../lib/api/client";
import type { Choice } from "../../lib/api/choice";
import type { Problem } from "../../lib/api/problem";
import {
  type Asset,
  type Family,
  type Form,
  type Issues,
  MAX_EXTERNAL,
  type Preview,
  type Strategy,
  toNumber,
} from "../../lib/backtest/form";
import { asProblem } from "../../lib/api/jobs";
import { refresh } from "../../lib/backtest/job";
import { formatDate, formatDateTime, formatPlain } from "../../lib/format";
import { useProblemText } from "../states";
import { HINT, LINK, SMALL, TextField, useIssueText } from "./parts";
import { useRefusal } from "./run";

const DAYS = 1260; // as many as the API takes by itself
/** Enough days of the calendar for them, also with weekends and holidays. */
const BACK_MS = 2000 * 24 * 60 * 60 * 1000;

export function Hypothesis({ family, children }: { family: Family; children: ReactNode }) {
  const t = useTranslations("backtest.family");
  const language = useLocale();
  const [isWhole, setIsWhole] = useState(false);
  const isLong = family.hypothesis.length > 90 || family.hypothesis.includes("\n");
  return (
    <div className={HINT}>
      <p className={`break-words ${isWhole ? "whitespace-pre-line" : "line-clamp-2"}`}>
        {t("hypothesis", { text: family.hypothesis })}
      </p>
      {isLong && (
        <button type="button" aria-expanded={isWhole} className={LINK} onClick={() => setIsWhole(!isWhole)}>
          {t(isWhole ? "less" : "more")}
        </button>
      )}
      <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3">
        {family.expires_at !== null && (
          <p>{t("expires", { time: formatDateTime(family.expires_at, language) })}</p>
        )}
        {children}
      </div>
    </div>
  );
}

/** The number that one cannot take back. It is only sent with its own button, never with a run. */
export function External(props: {
  view: Choice;
  family: Family;
  /** Null: nothing was typed since it was saved. */
  draft: string | null;
  onDraft: (draft: string | null) => void;
}) {
  const [t, all] = [useTranslations("backtest.external"), useTranslations("backtest")];
  const problemText = useProblemText();
  const { family, draft, onDraft } = props;
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const current = family.external_trials;
  const value = toNumber(draft ?? String(current));
  const isNumber = Number.isInteger(value) && value >= 0 && value <= MAX_EXTERNAL;
  let issue: string | undefined;
  if (!isNumber) {
    issue = all("issues.range", {
      isWhole: "yes",
      minimum: String(current),
      maximum: MAX_EXTERNAL.toLocaleString("en-US"),
    });
  } else if (value < current) {
    issue = t("below", { current });
  }
  const isChanged = draft !== null && value !== current;

  async function save() {
    if (isSaving || issue !== undefined) {
      return;
    }
    setIsSaving(true);
    setProblem(null);
    try {
      const params = { path: { family_id: family.id } };
      await unwrap(
        api[props.view].PUT("/api/v1/families/{family_id}/external-trials", {
          params,
          body: { external_trials: value },
        }),
      );
      await refresh(props.view, family.id);
      onDraft(null);
    } catch (error) {
      const found = asProblem(error);
      setProblem(found);
      if (found.reason === "unsure") {
        await refresh(props.view, family.id); // the list says whether it arrived
      }
    }
    setIsSaving(false);
  }

  return (
    <div>
      <TextField
        id="external"
        label={t("label")}
        value={draft ?? String(current)}
        inputMode="numeric"
        hint={isChanged ? t("unsaved") : t("hint")}
        problem={issue}
        onText={onDraft}
      />
      {isChanged && issue === undefined && (
        <button
          type="button"
          aria-disabled={isSaving}
          className={`${SMALL} mt-2`}
          onClick={() => void save()}
        >
          {t(isSaving ? "saving" : "save")}
        </button>
      )}
      {problem !== null && (
        <p role="alert" className="mt-1 text-sm text-loss">
          {problemText(problem)}
        </p>
      )}
    </div>
  );
}

type FormProps = {
  form: Form;
  issues: Issues;
  strategy: Strategy;
  /** The last one of this asset. */
  preview: Preview | null;
  onForm: (form: Form) => void;
};

/** What the market takes is shown as long as nothing else is typed. */
export function Costs({ form, issues, strategy, preview, onForm }: FormProps) {
  const t = useTranslations("backtest.fields");
  const issueText = useIssueText(strategy);
  const costs = form.costs ?? {
    commission: preview === null ? "" : String(preview.costs.commission_bps),
    slippage: preview === null ? "" : String(preview.costs.slippage_bps),
  };
  return (
    <div className="grid grid-cols-2 gap-3.5">
      {(["commission", "slippage"] as const).map((name) => (
        <TextField
          key={name}
          id={name}
          label={t(name)}
          value={costs[name]}
          inputMode="decimal"
          problem={issues[name] && issueText(issues[name])}
          onText={(text) => onForm({ ...form, costs: { ...costs, [name]: text } })}
        />
      ))}
    </div>
  );
}

function LatestData(props: {
  view: Choice;
  asset: Asset;
  last: string;
  onDays: (start: string, end: string) => void;
}) {
  const t = useTranslations("backtest.latest");
  const refusal = useRefusal();
  const language = useLocale();
  const [isAsking, setIsAsking] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function use() {
    if (isLoading) {
      return;
    }
    setIsLoading(true);
    setProblem(null);
    try {
      const from = new Date(Date.parse(props.last) - BACK_MS).toISOString().slice(0, 10);
      const params = {
        path: { instrument_id: props.asset.id },
        query: { from },
      };
      const { data } = await unwrap(
        api[props.view].GET("/api/v1/instruments/{instrument_id}/prices", {
          params,
        }),
      );
      const days = data.rows.slice(-DAYS);
      const [first, last] = [days[0], days.at(-1)];
      if (first !== undefined && last !== undefined) {
        props.onDays(first.date, last.date);
      }
      setIsAsking(false);
    } catch (error) {
      setProblem(asProblem(error));
    }
    setIsLoading(false);
  }

  return (
    <div className="mt-2.5">
      {isAsking ? (
        <div
          role="alertdialog"
          aria-label={t("use")}
          aria-describedby="latest-warning"
          className="border-l-3 border-warn pl-3"
        >
          <p id="latest-warning">{t("warning")}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <button
              type="button"
              autoFocus
              aria-disabled={isLoading}
              className={SMALL}
              onClick={() => void use()}
            >
              {t("confirm", { date: formatDate(props.last, language) })}
            </button>
            <button type="button" className={SMALL} onClick={() => setIsAsking(false)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={SMALL} onClick={() => setIsAsking(true)}>
          {t("use")}
        </button>
      )}
      {problem !== null && (
        <p role="alert" className="mt-1 text-sm text-loss">
          {refusal(problem)}
        </p>
      )}
    </div>
  );
}

/** Folded on every screen. On a phone it also has the costs and the trials from elsewhere. */
export function Extra(
  props: FormProps & {
    view: Choice;
    isOpen: boolean;
    onOpen: (isOpen: boolean) => void;
    isPhone: boolean;
    needsRate: boolean;
    /** The newest day with a price, if a run of this asset stops before it. */
    newer: string | null;
    children?: ReactNode;
  },
) {
  const t = useTranslations("backtest.fields");
  const { form, issues, strategy, preview, onForm, isOpen, isPhone } = props;
  const issueText = useIssueText(strategy);
  const problem = (name: string) => issues[name] && issueText(issues[name]);
  let rateHint = t("rf_series");
  if (props.needsRate) {
    rateHint = t("rf_needed");
  } else if (props.view === "demo") {
    rateHint = t("rf_demo");
  } else if (preview?.rf_source === "env" && preview.rf && "annual" in preview.rf) {
    rateHint = t("rf_env", {
      rate: formatPlain(Number((preview.rf.annual * 100).toFixed(10))),
    });
  } else if (preview === null || preview.rf_source === "request") {
    rateHint = "";
  }
  return (
    <section className={isPhone ? "border-b border-line-soft" : ""}>
      <h2>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls="extra"
          onClick={() => props.onOpen(!isOpen)}
          className={`flex w-full items-center justify-between font-bold hover:text-link ${isPhone ? "min-h-12.5" : "min-h-11"}`}
        >
          {t("extra")}
          <ChevronDown aria-hidden className={`size-4.5 text-muted ${isOpen ? "rotate-180" : ""}`} />
        </button>
      </h2>
      <div id="extra" hidden={!isOpen} className="pb-4">
        <div className="grid gap-4">
          {props.children}
          <div>
            <div className="grid grid-cols-1 gap-3.5 min-[360px]:grid-cols-2 min-[1000px]:grid-cols-1">
              {(["start", "end"] as const).map((name) => (
                <TextField
                  key={name}
                  id={name}
                  type="date"
                  label={t(name)}
                  value={form[name]}
                  problem={problem(name)}
                  onText={(text) => onForm({ ...form, [name]: text })}
                />
              ))}
            </div>
            <p className={HINT}>{t("days_hint")}</p>
            {props.newer !== null && form.asset !== null && (
              <LatestData
                view={props.view}
                asset={form.asset}
                last={props.newer}
                onDays={(start, end) => onForm({ ...form, start, end })}
              />
            )}
          </div>
          <TextField
            id="rf"
            label={t("rf")}
            value={form.rf}
            inputMode="decimal"
            hint={rateHint || undefined}
            problem={problem("rf")}
            onText={(rf) => onForm({ ...form, rf })}
          />
          {strategy.needs_seed && (
            <TextField
              id="seed"
              label={t("seed")}
              value={form.seed}
              inputMode="numeric"
              hint={t("seed_hint")}
              problem={problem("seed")}
              onText={(seed) => onForm({ ...form, seed })}
            />
          )}
        </div>
      </div>
    </section>
  );
}
