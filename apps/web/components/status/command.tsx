"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { SMALL } from "../backtest/parts";
import { Words } from "./texts";

/** A command for the terminal, with a button to copy exactly what is shown. */
export function Command(props: { label: string; note?: string; children: string }) {
  const t = useTranslations("status.shares.blocked");
  const [copied, setCopied] = useState<"copied" | "copy_failed" | null>(null);
  const id = useId();
  const { label, note, children: command } = props;
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied("copied");
    } catch {
      setCopied("copy_failed");
    }
  }
  return (
    <>
      <p id={id} className="mt-2 text-sm text-muted">
        {label}
      </p>
      <pre
        tabIndex={0}
        aria-labelledby={id}
        className="my-1.5 rounded-field border border-line bg-surface p-2.5 text-sm whitespace-pre-wrap wrap-anywhere"
      >
        {/* A new line starts at a space. Only a part that is wider than the box ends inside. */}
        {command.split(/( +)/).map((part, at) =>
          at % 2 === 1 ? (
            part
          ) : (
            <span key={at} className="inline-block max-w-full">
              {part}
            </span>
          ),
        )}
      </pre>
      {note !== undefined && <p className="mb-2 text-sm text-muted"><Words>{note}</Words></p>}
      <button type="button" aria-describedby={id} className={`${SMALL} max-md:min-h-11`} onClick={() => void copy()}>
        {t("copy")}
      </button>
      <span role="status" className="ml-3 text-sm text-muted">
        {copied !== null && t(copied)}
      </span>
    </>
  );
}
