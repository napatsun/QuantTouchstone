"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { api, unwrap } from "../../lib/api/client";
import type { Choice } from "../../lib/api/choice";
import type { Problem } from "../../lib/api/problem";
import { cache } from "../../lib/api/use-answer";
import { type Family, MAX_EXTERNAL, toNumber } from "../../lib/backtest/form";
import { asProblem } from "../../lib/backtest/job";
import { useProblemText } from "../states";
import { FIELD, Labelled, LINK, RUN, SMALL, TextField } from "./parts";

export type Draft = { name: string; hypothesis: string; external: string };
export const NO_DRAFT: Draft = { name: "", hypothesis: "", external: "0" };

/** Nothing is written for the visitor here: a hypothesis is only worth something if it is their own. */
export function NewFamily(props: {
  view: Choice;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onMade: (family: Family) => void;
  /** Without it there is no family yet, and so no way back. */
  onCancel?: () => void;
}) {
  const [t, all] = [useTranslations("backtest.family"), useTranslations("backtest")];
  const problemText = useProblemText();
  const { draft, onDraft } = props;
  const [wasSent, setWasSent] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const external = toNumber(draft.external);
  const isEmpty = (text: string) => (wasSent && text.trim() === "" ? t("required") : undefined);
  const isExternalGood = Number.isInteger(external) && external >= 0 && external <= MAX_EXTERNAL;

  async function create() {
    setWasSent(true);
    const [name, hypothesis] = [draft.name.trim(), draft.hypothesis.trim()];
    if (isSending || name === "" || hypothesis === "" || !isExternalGood) {
      return;
    }
    setIsSending(true);
    setProblem(null);
    try {
      const body = { name, hypothesis, external_trials: external };
      const { data } = await unwrap(api[props.view].POST("/api/v1/families", { body }));
      await cache.invalidateQueries({ queryKey: [props.view, "families"] });
      props.onMade(data);
    } catch (error) {
      setProblem(asProblem(error));
    }
    setIsSending(false);
  }

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <TextField
        id="new-name"
        label={t("name")}
        value={draft.name}
        placeholder={t("name_example")}
        maxLength={100}
        problem={isEmpty(draft.name)}
        onText={(name) => onDraft({ ...draft, name })}
      />
      <Labelled id="new-hypothesis" label={t("hypothesis_field")} problem={isEmpty(draft.hypothesis)}>
        {(names) => (
          <textarea
            {...names}
            rows={3}
            maxLength={1000}
            value={draft.hypothesis}
            placeholder={t("hypothesis_example")}
            onChange={(event) => onDraft({ ...draft, hypothesis: event.target.value })}
            className={`${FIELD} block py-2.5`}
          />
        )}
      </Labelled>
      <TextField
        id="new-external"
        label={all("external.label")}
        value={draft.external}
        inputMode="numeric"
        hint={all("external.hint")}
        problem={
          isExternalGood
            ? undefined
            : all("issues.range", {
                isWhole: "yes",
                minimum: "0",
                maximum: MAX_EXTERNAL.toLocaleString("en-US"),
              })
        }
        onText={(value) => onDraft({ ...draft, external: value })}
      />
      {problem !== null && (
        <div role="alert" className="text-loss">
          <p>{problemText(problem)}</p>
          {problem.reason === "unsure" && (
            <button
              type="button"
              className={LINK}
              onClick={() =>
                void cache.invalidateQueries({
                  queryKey: [props.view, "families"],
                })
              }
            >
              {t("look")}
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" aria-disabled={isSending} className={RUN}>
          {isSending ? t("creating") : t("create")}
        </button>
        {props.onCancel && (
          <button type="button" className={SMALL} onClick={props.onCancel}>
            {t("cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
