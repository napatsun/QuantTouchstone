"use client";

import { ChevronDown, Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

import { formatPlain } from "../../lib/format";
import {
  type Issue,
  paramField,
  type Parameter,
  STARTS,
  stepped,
  type Strategy,
} from "../../lib/backtest/form";

export const FIELD =
  "min-h-11 w-full min-w-0 rounded-field border border-control bg-surface px-3.5 aria-invalid:border-loss";
export const RUN =
  "min-h-11.5 rounded-field bg-primary px-5 font-bold text-on-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-45";
/** 36 px high. One can press a little above and below it too. */
export const SMALL =
  "relative min-h-9 rounded-field border border-line px-3 after:absolute after:inset-x-0 after:-inset-y-1 hover:text-link";
export const LINK =
  "relative min-h-6 text-left underline decoration-control underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-2.5 hover:text-link";
export const HINT = "mt-1 text-sm text-muted";

export type Width = "phone" | "tablet" | "desktop";
const WIDE = "(min-width: 1000px)";
const NOT_PHONE = "(min-width: 768px)";
const widthNow = (): Width =>
  matchMedia(WIDE).matches ? "desktop" : matchMedia(NOT_PHONE).matches ? "tablet" : "phone";
function onWidth(listener: () => void): () => void {
  const queries = [WIDE, NOT_PHONE].map((query) => matchMedia(query));
  queries.forEach((query) => query.addEventListener("change", listener));
  return () => queries.forEach((query) => query.removeEventListener("change", listener));
}
/** Some fields are at another place on a phone. Only for what is drawn after the data has come. */
export const useWidth = (): Width => useSyncExternalStore(onWidth, widthNow, () => "desktop" as const);

/** The value once it has not changed for so long. */
export function useLater<T>(value: T, ms: number): T {
  const [later, setLater] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLater(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return later;
}

/** The codes come from the API, so their type is only text. A test looks that each has its texts. */
export function useStrategyTexts() {
  const t = useTranslations("backtest.strategies");
  const text = (key: string) => (t.has(key as never) ? t(key as never) : key.split(".").at(-1)!);
  return {
    name: (code: string) => text(`${code}.name`),
    short: (code: string) => text(`${code}.short`),
    row: (code: string) => text(`${code}.row`),
    about: (code: string) => text(`${code}.about`),
    param: (code: string, name: string) => text(`${code}.params.${name}`),
  };
}

export function useIssueText(strategy: Strategy): (issue: Issue) => string {
  const t = useTranslations("backtest.issues");
  const { param } = useStrategyTexts();
  return (issue) => {
    switch (issue.kind) {
      case "range":
        return t("range", {
          isWhole: issue.isWhole ? "yes" : "no",
          minimum: formatPlain(issue.minimum),
          maximum: formatPlain(issue.maximum),
        });
      case "order":
        return t("order", {
          smaller: param(strategy.code, issue.smaller),
          larger: param(strategy.code, issue.larger),
        });
      default:
        return t(issue.kind);
    }
  };
}

/** A field with its name above it, and what is wrong or good to know below it. */
export function Labelled(props: {
  id: string;
  label: string;
  hint?: ReactNode;
  problem?: string;
  className?: string;
  children: (names: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}) {
  const { id, hint, problem } = props;
  const note = `${id}-note`;
  const hasNote = problem !== undefined || hint !== undefined;
  return (
    <div className={props.className}>
      <label htmlFor={id} className="mb-1.5 block font-bold">
        {props.label}
      </label>
      {props.children({
        id,
        "aria-describedby": hasNote ? note : undefined,
        "aria-invalid": problem === undefined ? undefined : true,
      })}
      {hasNote && (
        <p id={note} className={problem === undefined ? HINT : "mt-1 text-sm text-loss"}>
          {problem ?? hint}
        </p>
      )}
    </div>
  );
}

export function TextField({
  onText,
  ...rest
}: Omit<Parameters<typeof Labelled>[0], "children"> & {
  value: string;
  onText: (text: string) => void;
} & Pick<ComponentProps<"input">, "type" | "inputMode" | "placeholder" | "maxLength">) {
  const { value, type, inputMode, placeholder, maxLength, ...labelled } = rest;
  return (
    <Labelled {...labelled}>
      {(names) => (
        <input
          {...names}
          {...{ value, type, inputMode, placeholder, maxLength }}
          autoComplete="off"
          onChange={(event) => onText(event.target.value)}
          className={FIELD}
        />
      )}
    </Labelled>
  );
}

/** A parameter: − and +, the arrow keys, or typing. */
export function Stepper(props: {
  strategy: Strategy;
  parameter: Parameter;
  value: string;
  problem?: string;
  onText: (text: string) => void;
}) {
  const t = useTranslations("backtest.fields");
  const { param } = useStrategyTexts();
  const { parameter, value, strategy } = props;
  const name = param(strategy.code, parameter.name);
  const { value: start, step } = STARTS[strategy.code]?.[parameter.name] ?? {
    value: parameter.minimum,
    step: 1,
  };
  const go = (by: number) => props.onText(stepped(value, by, parameter, start));
  const button = (by: number) => {
    const isEnd = Number(value) === (by < 0 ? parameter.minimum : parameter.maximum);
    const Icon = by < 0 ? Minus : Plus;
    return (
      <button
        type="button"
        aria-label={t(by < 0 ? "less" : "more", { name })}
        aria-disabled={isEnd}
        onClick={() => go(by)}
        className="flex w-11 shrink-0 items-center justify-center -outline-offset-2 hover:text-link aria-disabled:text-control max-md:first:border-r max-md:last:border-l max-md:border-line"
      >
        <Icon aria-hidden className="size-4" />
      </button>
    );
  };
  return (
    <Labelled id={paramField(parameter.name)} label={name} problem={props.problem}>
      {(names) => (
        <div
          className={`flex h-11 rounded-field border bg-surface ${props.problem === undefined ? "border-control" : "border-loss"}`}
        >
          {button(-step)}
          <input
            {...names}
            value={value}
            inputMode={parameter.kind === "integer" ? "numeric" : "decimal"}
            autoComplete="off"
            onChange={(event) => props.onText(event.target.value)}
            onKeyDown={(event) => {
              const by = { ArrowUp: step, ArrowDown: -step }[event.key];
              if (by !== undefined) {
                event.preventDefault();
                go(by);
              }
            }}
            className="w-full min-w-0 bg-transparent text-center font-bold -outline-offset-2"
          />
          {button(step)}
        </div>
      )}
    </Labelled>
  );
}

/** A row of the phone: its name on the left and its value on the right. All of it can be pressed. */
export const ROW =
  "relative flex min-h-12.5 w-full items-center gap-3 border-b border-line-soft text-left has-focus-visible:outline-2 has-focus-visible:outline-link";
export const RowTexts = ({ name, value }: { name: string; value: string }) => (
  <>
    <span className="shrink-0 text-muted">{name}</span>
    <span className="min-w-0 grow truncate text-right font-bold">{value}</span>
    <ChevronDown aria-hidden className="size-4.5 shrink-0 text-muted" />
  </>
);

/** The select of the browser. On a phone it is a row, and the select itself lies over it unseen. */
export function Select(props: {
  id: string;
  label: string;
  value: string;
  options: { value: string; text: string }[];
  /** What the row of a phone shows. */
  shown: string;
  isRow: boolean;
  hint?: ReactNode;
  onChoose: (value: string) => void;
}) {
  const select = (className: string, note?: string) => (
    <select
      id={props.id}
      value={props.value}
      aria-describedby={note}
      onChange={(event) => props.onChoose(event.target.value)}
      className={className}
    >
      {props.options.map(({ value, text }) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  if (!props.isRow) {
    return (
      <div>
        <label htmlFor={props.id} className="mb-1.5 block font-bold">
          {props.label}
        </label>
        {select(FIELD, `${props.id}-note`)}
        <div id={`${props.id}-note`}>{props.hint}</div>
      </div>
    );
  }
  return (
    <div>
      <div className={ROW}>
        <label htmlFor={props.id} className="sr-only">
          {props.label}
        </label>
        <span aria-hidden className="contents">
          <RowTexts name={props.label} value={props.shown} />
        </span>
        {select("absolute inset-0 w-full cursor-pointer opacity-0", `${props.id}-note`)}
      </div>
      <div id={`${props.id}-note`}>{props.hint}</div>
    </div>
  );
}

/** Goes to a field, also when it is the first moment that it is there. */
export function goTo(id: string): void {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus({ preventScroll: true });
}
