"use client";

import { CircleUser, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Popover } from "radix-ui";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";

import { session } from "../lib/login/session";
import { Chevron, PANEL, TRIGGER } from "./menu";

const BUTTON = "min-h-11 rounded-control px-4 font-bold";
const PROBLEMS = ["refused", "unreachable", "sign_out_failed"];

/** The state of the login and nothing else: no data of the market is asked for or shown here. */
export function Account() {
  const t = useTranslations("login");
  const status = useSyncExternalStore(session.subscribe, session.status, () => "checking" as const);
  const isOpen = useSyncExternalStore(session.subscribe, session.isLoginOpen, () => false);
  useEffect(() => session.start(), []);

  if (status === "checking") {
    return (
      <button type="button" disabled className={TRIGGER}>
        {t("short")}
      </button>
    );
  }
  if (status === "signed_out") {
    return isOpen ? (
      <button type="button" className={TRIGGER} onClick={() => void session.signIn()}>
        {t("short")}
        <span className="sr-only"> {t("with_github")}</span>
      </button>
    ) : (
      <Panel trigger={t("short")}>
        <p>{t("unavailable")}</p>
        <p className="mt-2 text-muted">{t("demo")}</p>
      </Panel>
    );
  }
  const isProblem = PROBLEMS.includes(status);
  return (
    <>
      <Panel
        key={status}
        isOpenFirst={status === "sign_out_failed"}
        trigger={
          <>
            {isProblem ? (
              <TriangleAlert aria-hidden className="size-5 text-warn md:size-4" />
            ) : (
              <CircleUser aria-hidden className="size-5 md:hidden" />
            )}
            <span className="sr-only md:not-sr-only">{t("account")}</span>
          </>
        }
      >
        <p>{t(`status.${status}`)}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {status === "unreachable" && (
            <button
              type="button"
              className={`${BUTTON} bg-primary text-on-primary`}
              onClick={() => void session.check()}
            >
              {t("retry")}
            </button>
          )}
          <button
            type="button"
            className={`${BUTTON} border border-control`}
            onClick={() => void session.signOut()}
          >
            {t("sign_out")}
          </button>
        </div>
      </Panel>
      <span role="status" className="sr-only">
        {isProblem && t(`status.${status}`)}
      </span>
    </>
  );
}

function Panel(props: { trigger: ReactNode; isOpenFirst?: boolean; children: ReactNode }) {
  return (
    <Popover.Root defaultOpen={props.isOpenFirst}>
      <Popover.Trigger className={TRIGGER}>
        {props.trigger}
        <span className="hidden md:inline">
          <Chevron />
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={16}
          className={`${PANEL} w-80 max-w-[calc(100vw-32px)]`}
        >
          <div className="p-3">{props.children}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
