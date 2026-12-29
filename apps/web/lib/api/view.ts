"use client";

import { useSyncExternalStore } from "react";

import { session, type Status } from "../login/session";
import { choice, type Choice } from "./choice";

/** Whose data a page shows, or why it shows none. */
export type View = "demo" | "mine" | Exclude<Status, "signed_out" | "accepted">;

/** A login that has a problem is never the demo, unless the demo was chosen. */
export function viewOf(status: Status, chosen: Choice): View {
  if (status === "signed_out" || (chosen === "demo" && status !== "sign_out_failed")) {
    return "demo";
  }
  return status === "accepted" ? "mine" : status;
}

export function useView(): View {
  const status = useSyncExternalStore(session.subscribe, session.status, () => "checking" as const);
  const chosen = useSyncExternalStore(choice.subscribe, choice.now, () => "mine" as const);
  return viewOf(status, chosen);
}
