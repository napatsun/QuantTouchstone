"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";

/** Why the login did not work. Only texts of ours: what is in the address is never shown. */
export function LoginProblem() {
  const t = useTranslations("login.errors");
  const error = useSearchParams().get("error");
  if (error === null) {
    return null;
  }
  const known = error === "AccessDenied" || error === "OAuthCallbackError" ? error : "other";
  return (
    <p role="alert" className="mt-8 max-w-2xl rounded-card border border-loss bg-surface p-4 text-loss">
      {t(known)}
    </p>
  );
}
