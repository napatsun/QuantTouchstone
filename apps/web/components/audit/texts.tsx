"use client";

import { createTranslator, useLocale, useMessages, useTranslations } from "next-intl";


import { formatDate, formatShare, formatSharpe } from "../../lib/format";
import { type Gate, numberOf, type Report, sharpes } from "../../lib/audit/report";
import { gainTo, limitOf, missed, pTo, shareTo, sharpeTo, withDigits, withMinus } from "../../lib/audit/texts";


type Reason = Record<"what" | "meaning" | "required", string>;

/** The three parts of a reason (spec 07, section 9.4). Null for a key that this page does not know. */
export function useReason(): (gate: Gate) => Reason | null {
  const messages = useMessages() as Record<string, unknown>;
  const language = useLocale();
  return ({ reason_key, reason_args }) => {
    const found = (reason_key ?? "")
      .split(".")
      .reduce<unknown>((now, key) => (now as Record<string, unknown> | undefined)?.[key], messages);
    if (reason_key === null || typeof found !== "object" || found === null) {
      return null;
    }
    const texts = found as Reason;
    const values = Object.fromEntries(
      Object.entries(reason_args).map(([name, value]) => [
        name,
        name.endsWith("_date") ? formatDate(String(value), language) : value,
      ]),
    );
    const text = (part: keyof Reason) =>
      withMinus(
        createTranslator({ locale: language, messages: { text: withDigits(texts[part], reason_args) } })(
          "text",
          values as never,
        ),
      );
    return { what: text("what"), meaning: text("meaning"), required: text("required") };
  };
}

export type Shown = { value: string; needed: string };

/** What a gate got and what it needed. G1 has three conditions, and shows those that were missed. */
export function useGateValues(report: Report): (gate: Gate) => Shown[] {
  const t = useTranslations("report.values");
  const none = "–";
  return (gate) => {
    const { reason_args: args, status } = gate;
    const at = (name: string) => numberOf(args[name]);
    const count = (name: string) => at(name) ?? 0;
    const value = numberOf(gate.value);
    const limit = numberOf(gate.threshold) ?? 0;
    const known = value !== null;
    const one = (first: string, needed: string): Shown[] => [{ value: first, needed }];
    const days = () =>
      one(t("days", { days: count("days") }), t("days_needed", { days: count("days_required") }));
    switch (gate.id) {
      case "G1_DATA": {
        const got = (gate.value ?? {}) as Record<string, number>;
        const needs = (gate.threshold ?? {}) as Record<string, number>;
        const [low, high, held] = [needs.held_min ?? 0, needs.held_max ?? 0, got.held_share ?? 0];
        const shown = {
          days: {
            value: t("days", { days: got.days ?? 0 }),
            needed: t("days_needed", { days: needs.days ?? 0 }),
          },
          entries: {
            value: t("entries", { entries: got.entries ?? 0 }),
            needed: t("entries_needed", { entries: needs.entries ?? 0 }),
          },
          held: {
            value: t("held", { share: shareTo(held, held < low ? low : high) }),
            needed: t("held_needed", { low: limitOf(low), high: limitOf(high) }),
          },
        };
        const failed = status === "fail" ? missed(gate) : [];
        return (failed.length > 0 ? failed : (["days"] as const)).map((name) => shown[name]);
      }
      case "G2_LOOK_AHEAD":
        return one(value === 0 ? t("none_found") : t("changed", { days: value ?? 0 }), t("none_allowed"));
      case "G3_DSR": {
        const { got, needed } = sharpes(report);
        if (got !== null && needed !== null) {
          return one(
            t("sharpe", { sharpe: sharpeTo(got, needed) }),
            t("at_least", { value: sharpeTo(needed, got) }),
          );
        }
        if (gate.reason_key === "audit.dsr.out_of_reach" && got !== null) {
          return one(t("sharpe", { sharpe: formatSharpe(got) }), t("out_of_reach"));
        }
        if (gate.reason_key === "audit.dsr.too_few_returns") {
          return days();
        }
        // An older report of a gate that passed has only the DSR.
        const dsr = known ? t("dsr", { dsr: shareTo(value, limit) }) : null;
        const sharpe = got === null ? t("no_sharpe") : t("sharpe", { sharpe: formatSharpe(got) });
        return one(dsr ?? sharpe, t("at_least", { value: `DSR ${limitOf(limit)}` }));
      }
      case "G5_PERMUTATION":
        return gate.reason_key === "audit.permutation.too_few_shifts"
          ? one(
              t("variants", { count: count("shifts") }),
              t("variants_needed", { count: count("shifts_required") }),
            )
          : one(known ? pTo(value, limit) : t("no_sharpe"), t("at_most", { value: limitOf(limit) }));
      case "G6_WALK_FORWARD": {
        const [test, train] = [at("sharpe"), at("train_sharpe")];
        if (gate.reason_key === "audit.walk_forward.no_folds") {
          return days();
        }
        if (test !== null && train !== null && (test < 0 || train <= 0)) {
          return one(
            t("sharpe", { sharpe: sharpeTo(test, 0) }),
            train <= 0
              ? t("choice_positive")
              : t("share_of", { share: limitOf(limit), sharpe: sharpeTo(train, 0) }),
          );
        }
        return one(
          known ? shareTo(value, limit, 0) : t("no_sharpe"),
          t("at_least", { value: limitOf(limit) }),
        );
      }
      case "G7_COST_STRESS":
        return one(known ? gainTo(value) : none, t("gain"));
      case "G8_SENSITIVITY":
        if (status === "not_applicable") {
          return one(none, t("no_limit"));
        }
        return gate.reason_key === "audit.sensitivity.too_few_neighbours"
          ? one(
              t("variants", { count: count("neighbours") }),
              t("variants_needed", { count: count("neighbours_required") }),
            )
          : one(known ? shareTo(value, limit, 0) : none, t("at_least", { value: limitOf(limit) }));
      default:
        return one(known ? formatShare(value) : none, none);
    }
  };
}
