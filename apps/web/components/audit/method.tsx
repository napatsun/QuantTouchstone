"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { RANDOM_MARKETS } from "../../lib/audit/calibration";
import { gateOf, listed, numberOf, type Report, type RunDetail, sharpes } from "../../lib/audit/report";
import { limitOf, pTo, roundsOf, shareTo, sharpeTo } from "../../lib/audit/texts";
import { formatDate, formatDateTime, formatPlain, formatSharpe } from "../../lib/format";
import { useReason } from "./texts";

export const Facts = ({ facts }: { facts: [name: string, value: ReactNode][] }) => (
  <dl className="grid">
    {facts.map(([name, value]) => (
      <div
        key={name}
        className="flex flex-wrap justify-between gap-x-4 border-b border-line-soft py-1.5 print:break-inside-avoid"
      >
        <dt className="text-muted">{name}</dt>
        <dd className="ml-auto text-right break-all">{value}</dd>
      </div>
    ))}
  </dl>
);

/** What was tested, for paper: a screen has it in the chart and on the page of the backtest. */
export function RunFacts({ run, name }: { run: RunDetail; name: string }) {
  const t = useTranslations("report.method");
  const language = useLocale();
  const { rf, costs } = run;
  return (
    <Facts
      facts={[
        [t("asset"), name],
        [
          t("days"),
          t("range", { start: formatDate(run.start, language), end: formatDate(run.end, language) }),
        ],
        [
          t("costs"),
          t("costs_text", {
            commission: formatPlain(costs.commission_bps),
            slippage: formatPlain(costs.slippage_bps),
          }),
        ],
        [
          t("rf"),
          "annual" in rf
            ? t("rf_yearly", { rate: formatPlain(Number((rf.annual * 100).toFixed(10))) })
            : t("rf_series"),
        ],
      ]}
    />
  );
}

/** Everything behind the verdict (spec 09, section 6). */
export function Method({ report, run }: { report: Report; run: RunDetail | null }) {
  const t = useTranslations("report.method");
  const [names, statuses] = [useTranslations("report.names"), useTranslations("report.status")];
  const language = useLocale();
  const reasonOf = useReason();
  const { config } = report;
  const [dsr, luck, pbo] = [
    gateOf(report, "G3_DSR"),
    gateOf(report, "G5_PERMUTATION"),
    gateOf(report, "G4_PBO"),
  ];
  const { got, needed } = sharpes(report);
  const none = t("none");
  const [dsrValue, dsrLimit] = [numberOf(dsr?.value), numberOf(dsr?.threshold) ?? 0.95];
  const [p, pLimit] = [numberOf(luck?.value), numberOf(luck?.threshold) ?? 0.05];
  const sharpeText = [
    got === null ? none : needed === null ? formatSharpe(got) : sharpeTo(got, needed),
    needed === null ? none : sharpeTo(needed, got ?? 0),
  ].join(" / ");
  const open = listed(report).filter(({ status }) => status !== "pass");
  const pboReason = pbo && reasonOf(pbo);
  const ownSharpe = run?.metrics.sharpe ?? null;
  return (
    <div className="*:mb-5 split:columns-2 split:gap-x-14 split:*:break-inside-avoid">
      {open.length > 0 && (
        <section>
          <h3 className="font-bold">{t("reasons")}</h3>
          {open.map((gate) => {
            const reason = reasonOf(gate);
            return (
              <div key={gate.id} className="border-b border-line-soft py-2.5 print:break-inside-avoid">
                <p className="font-bold">
                  {names(gate.id)}{" "}
                  <span className={gate.status === "fail" ? "text-loss" : "text-muted"}>
                    {statuses(gate.status)}
                  </span>
                </p>
                {reason !== null && (
                  <dl className="mt-1 grid gap-1">
                    {(["what", "meaning", "required"] as const).map((part) => (
                      <div key={part}>
                        <dt className="mr-1.5 inline text-muted">{t(part)}:</dt>
                        <dd className="inline">{reason[part]}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            );
          })}
        </section>
      )}
      <section>
        <h3 className="mb-1 font-bold">{t("numbers")}</h3>
        <Facts
          facts={[
            [
              t("dsr"),
              dsrValue === null
                ? none
                : t("dsr_value", { dsr: shareTo(dsrValue, dsrLimit), needed: limitOf(dsrLimit) }),
            ],
            [
              t("sharpe"),
              got === null && report.notes.dsr?.empty === "NOT_RECORDED" ? t("not_recorded") : sharpeText,
            ],
            [
              t("p_value"),
              p === null ? none : t("p_text", { p: pTo(p, pLimit), rounds: roundsOf(report) }),
            ],
            [t("n"), t("n_text", { n_trials: report.n_trials, external: config.external_trials })],
            [
              t("look_ahead"),
              t("look_ahead_text", { checked: config.g2_days_checked, total: config.g2_days_total }),
            ],
            [t("seed"), report.seed],
            [t("code"), report.code_version],
            [t("at"), formatDateTime(report.created_at, language)],
          ]}
        />
      </section>
      <section className="grid gap-2">
        <h3 className="font-bold">{t("about")}</h3>
        <p>{t("n_about")}</p>
        <p>{t("p_about", RANDOM_MARKETS)}</p>
        {report.permutation !== null && ownSharpe !== null && (
          <p>
            {t("sharpe_about", {
              chance: formatSharpe(report.permutation.sharpe),
              run: formatSharpe(ownSharpe),
            })}
          </p>
        )}
        <p>{t(config.g2_cuts === "sample" ? "sample" : "all_days")}</p>
        <p>{t("chosen")}</p>
      </section>
      {pbo !== undefined && (
        <section className="print:break-inside-avoid">
          <h3 className="font-bold">
            PBO <span className="font-normal text-muted">{t("pbo")}</span>
          </h3>
          {pboReason != null && (
            <p className="mt-1">
              {pboReason.what} {pboReason.meaning} {pboReason.required}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
