import type messages from "../../messages/th.json";

/** The texts of both pages that show a report. */
export const REPORT_TEXTS: (keyof typeof messages)[] = [
  ...(["report", "audit", "verdicts", "backtest", "runs", "states", "errors"] as const),
];
