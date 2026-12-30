"use client";

import { CircleUser, TriangleAlert, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { Popover } from "radix-ui";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";

import { choice } from "../lib/api/choice";
import { session } from "../lib/login/session";
import { Button } from "./button";
import { Choices } from "./choice";
import { Chevron, PANEL, TRIGGER } from "./menu";

const PROBLEMS = ["refused", "unreachable", "sign_out_failed"];

const useLogin = () => ({
  status: useSyncExternalStore(session.subscribe, session.status, () => "checking" as const),
  isOpen: useSyncExternalStore(session.subscribe, session.isLoginOpen, () => false),
});

/** An icon on a phone, and its name for a screen reader. */
const Login = ({ children }: { children: ReactNode }) => (
  <>
    <User aria-hidden className="size-[23px] md:hidden" />
    <span className="sr-only md:not-sr-only">{children}</span>
  </>
);

/** The state of the login and nothing else: no data of the market is asked for or shown here. */
export function Account() {
  const t = useTranslations("login");
  const { status, isOpen } = useLogin();
  useEffect(() => session.start(), []);

  if (status === "checking") {
    return (
      <button type="button" disabled className={TRIGGER}>
        <Login>{t("short")}</Login>
      </button>
    );
  }
  if (status === "signed_out" || status === "expired") {
    return isOpen ? (
      <button type="button" className={TRIGGER} onClick={() => void session.signIn()}>
        <Login>{t("short")}</Login>
        <span className="sr-only"> {t("with_github")}</span>
      </button>
    ) : (
      <Panel trigger={<Login>{t("short")}</Login>}>
        <AccountDetails />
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
              <TriangleAlert aria-hidden className="size-[23px] text-warn md:size-4" />
            ) : (
              <CircleUser aria-hidden className="size-[23px] md:hidden" />
            )}
            <span className="sr-only md:not-sr-only">{t("account")}</span>
          </>
        }
      >
        <AccountDetails />
      </Panel>
      <span role="status" className="sr-only">
        {isProblem && t(`status.${status}`)}
      </span>
    </>
  );
}

/** What the login is, and what can be done about it. In the panel of the top bar and in /settings. */
export function AccountDetails() {
  const t = useTranslations("login");
  const { status, isOpen } = useLogin();
  const chosen = useSyncExternalStore(choice.subscribe, choice.now, () => "mine" as const);
  const isOut = status === "signed_out" || status === "expired";
  const hasChoice = status === "accepted" || status === "refused" || status === "unreachable";
  return (
    <>
      <p>{t(isOut && !isOpen ? "unavailable" : `status.${status}`)}</p>
      {isOut && <p className="mt-2 text-muted">{t("demo")}</p>}
      {hasChoice && (
        <div className="mt-4">
          <Choices
            legend={t("view.label")}
            value={chosen}
            onChoose={choice.choose}
            choices={(["mine", "demo"] as const).map((value) => ({ value, text: t(`view.${value}`) }))}
          />
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2 empty:hidden">
        {status === "unreachable" && (
          <Button kind="work" onClick={() => void session.check()}>
            {t("retry")}
          </Button>
        )}
        {isOut && isOpen && (
          <Button kind="work" onClick={() => void session.signIn()}>
            {t("short")} {t("with_github")}
          </Button>
        )}
        {!isOut && status !== "checking" && (
          <Button kind="other" onClick={() => void session.signOut()}>
            {t("sign_out")}
          </Button>
        )}
      </div>
    </>
  );
}

function Panel(props: { trigger: ReactNode; isOpenFirst?: boolean; children: ReactNode }) {
  return (
    <Popover.Root defaultOpen={props.isOpenFirst}>
      <Popover.Trigger className={TRIGGER}>
        {props.trigger}
        <Chevron />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={useTranslations("login")("account")}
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
