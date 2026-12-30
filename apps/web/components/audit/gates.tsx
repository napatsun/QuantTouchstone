"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { count, type Gate, listed, type Report, type Shown as Status } from "../../lib/audit/report";
import { useGateValues, useReason } from "./texts";

const COLORS: Record<Status, string> = {
  fail: "text-loss",
  skipped: "text-muted",
  pass: "text-gain",
  not_applicable: "text-muted",
};
/** A full dot was checked, a ring was not. The word next to it says the same. */
const DOTS: Record<Status, string> = {
  fail: "bg-loss",
  skipped: "border-[1.5px] border-muted",
  pass: "bg-gain",
  not_applicable: "border-[1.5px] border-muted",
};

export function GatesTitle({ report }: { report: Report }) {
  const t = useTranslations("report.gates");
  const others = (["skipped", "not_applicable"] as const)
    .map((status) => ({ status, count: count(report, status) }))
    .filter((one) => one.count > 0)
    .map((one) => t(one.status, { count: one.count }));
  return (
    <h2 className="flex flex-wrap items-baseline gap-x-3 text-lead font-bold">
      {t("title", { passed: count(report, "pass") })}
      {others.length > 0 && (
        <span className="text-base font-normal text-muted wide:text-tool">{others.join(" · ")}</span>
      )}
    </h2>
  );
}

/** The seven gates with what each needed. On paper too. */
export function GateTable({ report }: { report: Report }) {
  const [t, names, statuses] = [
    useTranslations("report.gates"),
    useTranslations("report.names"),
    useTranslations("report.status"),
  ];
  const valuesOf = useGateValues(report);
  return (
    <table className="mt-2 w-full border-b border-line phone:hidden">
      <thead>
        <tr className="border-b border-line text-left text-sm text-muted">
          {(["gate", "value", "threshold", "status"] as const).map((name) => (
            <th
              key={name}
              scope="col"
              className="py-2 pr-2 font-normal whitespace-nowrap first:pl-5 last:pr-0"
            >
              {t(name)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {listed(report).map((gate) => {
          const status = gate.status as Status;
          const shown = valuesOf(gate);
          return (
            <tr key={gate.id} data-gate={status} className={status === "fail" ? "font-bold" : ""}>
              <th scope="row" className={`relative py-1.75 pr-2 pl-5 text-left align-top ${status === "fail" ? "font-bold" : "font-normal"}`}>
                <span
                  aria-hidden
                  className={`absolute top-3.5 left-0 size-2 rounded-full ${DOTS[status]}`}
                />
                {names(gate.id)}
              </th>
              <td className="py-1.75 pr-2 align-top">
                {shown.map(({ value }) => (
                  <span key={value} className="block">
                    {value}
                  </span>
                ))}
              </td>
              <td className="py-1.75 pr-2 align-top font-normal text-muted">
                {shown.map(({ needed }) => (
                  <span key={needed} className="block">
                    {needed}
                  </span>
                ))}
              </td>
              <td
                className={`py-1.75 align-top whitespace-nowrap ${status === "fail" ? "text-loss" : "text-muted"}`}
              >
                {statuses(status)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const Row = (props: { title: ReactNode; end?: ReactNode; children: ReactNode }) => (
  <details className="group border-t border-line-soft last:border-b">
    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 grow">{props.title}</span>
      {props.end}
      <ChevronDown aria-hidden className="size-5 shrink-0 text-muted group-open:rotate-180" />
    </summary>
    <div className="pb-4">{props.children}</div>
  </details>
);

/** On a phone: what did not pass, each with its reason, and one row for all others. */
export function GateRows({ report }: { report: Report }) {
  const [t, names, statuses] = [
    useTranslations("report.gates"),
    useTranslations("report.names"),
    useTranslations("report.status"),
  ];
  const valuesOf = useGateValues(report);
  const reasonOf = useReason();
  const gates = listed(report);
  const isOpen = ({ status }: Gate) => status === "fail" || status === "skipped";
  const [open, rest] = [gates.filter(isOpen), gates.filter((gate) => !isOpen(gate))];
  const passed = count(report, "pass");
  const text = (gate: Gate) =>
    valuesOf(gate).map(({ value, needed }) => (
      <span key={value} className="block text-sm text-muted">
        {t("got", { value, threshold: needed })}
      </span>
    ));
  return (
    <div className="wide:hidden">
      <div aria-hidden className="mt-2.5 mb-3.5 grid grid-cols-7 gap-1.5">
        {gates.map(({ id, status }) => (
          <span key={id} className={`h-1.75 rounded-full ${DOTS[status as Status]}`} />
        ))}
      </div>
      {open.map((gate) => {
        const reason = reasonOf(gate);
        return (
          <Row
            key={gate.id}
            title={
              <>
                <span className="block font-bold">{names(gate.id)}</span>
                {text(gate)}
              </>
            }
            end={
              <span className={`shrink-0 font-bold ${COLORS[gate.status as Status]}`}>
                {statuses(gate.status)}
              </span>
            }
          >
            {reason !== null && (
              <div className="grid gap-1.5">
                <p>{reason.what}</p>
                <p>{reason.meaning}</p>
                <p className="text-muted">{reason.required}</p>
              </div>
            )}
          </Row>
        );
      })}
      {rest.length > 0 && (
        <Row
          title={
            <>
              <span className="font-bold">
                {t(open.length === 0 ? "all" : "rest", { count: rest.length })}
              </span>{" "}
              {passed === rest.length ? (
                <span className="font-bold text-gain">{t("rest_passed")}</span>
              ) : (
                <span className="text-muted">
                  {t("some_passed", { passed, others: rest.length - passed })}
                </span>
              )}
            </>
          }
        >
          <ul className="grid gap-2">
            {rest.map((gate) => (
              <li key={gate.id} className="flex justify-between gap-3">
                <span className="min-w-0">
                  {names(gate.id)}
                  {text(gate)}
                </span>
                <span className={`shrink-0 ${COLORS[gate.status as Status]}`}>{statuses(gate.status)}</span>
              </li>
            ))}
          </ul>
        </Row>
      )}
    </div>
  );
}
