"use client";

import { useTranslations } from "next-intl";

import { formatPlain, formatSharpe } from "../../lib/format";
import { dsrText, REQUIRED_DSR } from "../../lib/check/result";
import type { Result } from "../../lib/check/store";
import { Facts } from "../audit/method";
import { sharpeTo } from "../../lib/audit/texts";
import { formatNumber } from "../../lib/format";
import { digitsToSee } from "../../lib/check/result";
import { useMessageTexts } from "./texts";

const percent = (value: number) =>
  formatNumber(value, digitsToSee(value * 100, 2), { style: "percent" });

/** Everything behind the verdict (spec 09, section 6). */
export function Method({ result }: { result: Result }) {
  const t = useTranslations("check.result.method");
  const texts = useMessageTexts();
  const { luck, n_tried, concentration, costs, drawdown } = result;
  const none = t("none");
  const { low, high, dsr, sharpe, expected_best: best } = luck;
  const answers = [concentration, costs, drawdown].map(({ message }) => texts.text(message));
  return (
    <div className="*:mb-5 split:columns-2 split:gap-x-14 split:*:break-inside-avoid">
      <section>
        <h3 className="font-bold">{t("reasons")}</h3>
        {result.reasons.map((message) => {
          const reason = texts.reason(message);
          return (
            reason !== null && (
              <dl key={message.key} data-reason={message.key} className="grid gap-1 border-b border-line-soft py-2.5">
                {(["what", "meaning", "required"] as const).map((part) => (
                  <div key={part}>
                    <dt className="mr-1.5 inline text-muted">{t(part)}:</dt>
                    <dd className="inline">{reason[part]}</dd>
                  </div>
                ))}
              </dl>
            )
          );
        })}
      </section>
      <section>
        <h3 className="mb-1 font-bold">{t("numbers")}</h3>
        <Facts
          facts={[
            [t("interval"), low == null || high == null ? none : t("range", { low: percent(low), high: percent(high) })],
            [t("dsr"), dsr == null ? none : `${dsrText(dsr)} / ${REQUIRED_DSR}`],
            [
              t(n_tried === 1 ? "sharpe_one" : "sharpe"),
              sharpe == null
                ? none
                : best == null
                  ? formatSharpe(sharpe)
                  : `${sharpeTo(sharpe, best)} / ${sharpeTo(best, sharpe)}`,
            ],
            [t("tried"), formatNumber(n_tried, 0)],
            ...(result.n_trades === null
              ? []
              : ([[t("trades"), formatNumber(result.n_trades, 0)]] as [string, string][])),
            [t(result.n_trades === null ? "days" : "closing_days"), formatNumber(result.n_days, 0)],
            [t("win_days"), `${formatNumber(result.winning_days, 0)} / ${formatNumber(result.losing_days, 0)}`],
            [
              t("rounds"),
              `${formatNumber(result.rounds, 0)} / ${luck.band == null ? none : formatNumber(luck.band.rounds, 0)}`,
            ],
            [t("seed"), formatPlain(result.seed)],
            [t("ignored"), formatNumber(result.ignored_columns, 0)],
          ]}
        />
      </section>
      <section className="grid gap-2">
        <h3 className="font-bold">{t("about")}</h3>
        <p>{t("verdict")}</p>
        <p>{t("dsr_about", { n: n_tried })}</p>
        {result.notes.map((note) => (
          <p key={note.key}>{texts.text(note)}</p>
        ))}
        {luck.band != null && <p>{t("band_about")}</p>}
      </section>
      <section className="grid gap-2">
        <h3 className="font-bold">{t("answers")}</h3>
        {answers.map((answer, at) => answer !== null && <p key={at}>{answer}</p>)}
      </section>
    </div>
  );
}
