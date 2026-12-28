"use client";

import { useEffect, useSyncExternalStore } from "react";

import { session, type Status } from "../lib/login/session";

type Texts = {
  sign_in: string;
  sign_out: string;
  retry: string;
  status: Record<Status, string>;
};

/** The state of the login and nothing else: no data of the market is asked for or shown here. */
export function Login({ texts }: { texts: Texts }) {
  const status = useSyncExternalStore(session.subscribe, session.status, () => "checking" as const);
  useEffect(() => session.start(), []);

  return (
    <>
      <p role="status">{texts.status[status]}</p>
      {status === "signed_out" && (
        <button type="button" onClick={() => void session.signIn()}>
          {texts.sign_in}
        </button>
      )}
      {status === "unreachable" && (
        <button type="button" onClick={() => void session.check()}>
          {texts.retry}
        </button>
      )}
      {status !== "signed_out" && status !== "checking" && (
        <button type="button" onClick={() => void session.signOut()}>
          {texts.sign_out}
        </button>
      )}
    </>
  );
}
