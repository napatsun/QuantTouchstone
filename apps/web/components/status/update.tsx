"use client";

import { useLocale, useTranslations } from "next-intl";

import { formatDateTime, formatTime } from "../../lib/format";
import {
  canPress,
  followed,
  REPORTS,
  RESULTS,
  RETRY,
  shownUpdate,
  type State,
  type Unused,
  type Update,
  waitsUntil,
} from "../../lib/status/updates";
import { LINK, SMALL } from "../backtest/parts";
import { useProblemText } from "../states";
import { Command } from "./command";
import { NOTICES } from "./notices";
import { spaced, Words } from "./texts";

/** As in docs/runbooks/schedule.md. A test compares them. */
export const COMMANDS = {
  timer: ["uv run qts schedule update"],
  email: ["uv run --env-file .env qts schedule copy-env"],
  reports: ["uv run --env-file .env qts ingest sec", "uv run --env-file .env qts valuations"],
};

/** A code that is not in `known` has a text that names it. */
const isKnown = <T extends string>(known: Record<T, unknown>, code: string): code is T => Object.hasOwn(known, code);

/** One failed look is no news: the next one is a few seconds later. */
const TROUBLES = 2;

/** Its words never change, so it stays where it is. What happens is said next to it. */
export function UpdateButton(props: { state: State; press: () => void; about: string }) {
  const t = useTranslations("status.update");
  const { state } = props;
  if (state.latest?.blocked_by === "not_supported") {
    return null;
  }
  // Until the first answer there is only the room for it.
  const isLoading = state.latest === null && state.problem === null;
  return (
    <button
      type="button"
      aria-disabled={!canPress(state) || undefined}
      aria-describedby={props.about}
      onClick={props.press}
      className={`${SMALL} shrink-0 whitespace-nowrap max-md:min-h-11 aria-disabled:cursor-not-allowed aria-disabled:text-text aria-disabled:opacity-45 ${isLoading ? "invisible" : ""}`}
    >
      {t("button")}
    </button>
  );
}

type Message = {
  /** In bold, before the text. */
  title?: string;
  text?: string;
  isWarning?: boolean;
  /** After the first, in grey. */
  more?: string[];
  commands?: readonly string[];
  hasPointer?: boolean;
  requestId?: string | null;
  canLook?: boolean;
};

function useTime(now: number): (instant: string) => string {
  const language = useLocale();
  const day = (instant: string) => formatDateTime(instant, language).replace(formatTime(instant, language), "");
  const today = day(new Date(now).toISOString());
  return (instant) => (day(instant) === today ? formatTime(instant, language) : formatDateTime(instant, language));
}

function useUnusedText(): (unused: Unused) => string {
  const t = useTranslations("status.update.unused");
  return ({ kind, count }) => t(kind, { count });
}

function useResult(now: number, hasNotices: boolean): (update: Update) => Message {
  const t = useTranslations("status.update");
  const time = useTime(now);
  return (update) => {
    const { result, reports, retry_at: until, retry_reason: reason, missing_sources: missing } = update;
    if (update.state === "not_started") {
      return { title: t("results.not_started.title"), text: t("results.not_started.text"), isWarning: true };
    }
    const code = String(result);
    if (!isKnown(RESULTS, code)) {
      return { title: t("results.unknown.title"), text: t("results.unknown.text", { code }) };
    }
    const more: string[] = [];
    if (reports !== null && reports !== "not_needed" && code !== "complete") {
      more.push(isKnown(REPORTS, reports) ? t(`reports.${reports}`) : t("reports.unknown", { code: reports }));
    }
    if (until !== null && reason !== null && reason !== "not_published") {
      more.push(
        isKnown(RETRY, reason)
          ? t(`retry.${reason}`, { time: time(until) })
          : t("retry.unknown", { time: time(until), code: reason }),
      );
    }
    const commands = reports === "not_set_up" ? COMMANDS.email : undefined;
    if (code === "not_published") {
      const isOver = until === null || Date.parse(until) <= now;
      return {
        title: missing === null ? t("results.not_published.title_plain") : t("results.not_published.title", { count: missing }),
        text: isOver ? t("results.not_published.text_now") : t("results.not_published.text", { time: time(until) }),
        more,
        commands,
      };
    }
    if (code === "incomplete") {
      return { title: t("results.incomplete.title"), isWarning: true, more, commands, hasPointer: hasNotices };
    }
    return { title: t(`results.${code}.title`), text: t(`results.${code}.text`), isWarning: RESULTS[code], more, commands };
  };
}

/** What is said now. There is one main thing, and maybe more about it. */
function useMessage(state: State, unused: Unused | null, hasNotices: boolean): Message | null {
  const t = useTranslations("status.update");
  const problemText = useProblemText();
  const time = useTime(state.now);
  const resultOf = useResult(state.now, hasNotices);
  const unusedText = useUnusedText();
  const { latest, follow, said, problem } = state;
  const isBlocked = latest !== null && latest.blocked_by !== null && latest.blocked_by !== "update_running";

  function duration(): string {
    const seconds = latest?.report_seconds ?? null;
    if (seconds === null) {
      return t("duration.unknown");
    }
    return seconds < 60 ? t("duration.short") : t("duration.minutes", { minutes: Math.round(seconds / 60) });
  }

  function main(): Message | null {
    const run = followed(state);
    const isTrouble = state.troubles >= TROUBLES;
    if (follow === null || follow.kind === "other") {
      if (state.isSending) {
        return { text: t("sending") };
      }
      const shown = shownUpdate(state);
      const other = follow !== null && follow.quiet === 0 ? t(isTrouble ? "trouble" : "other_running") : null;
      if (shown !== null) {
        const result = resultOf(shown);
        return other === null ? result : { ...result, more: [...(result.more ?? []), other] };
      }
      return other === null ? null : { text: other };
    }
    if (isTrouble) {
      return { text: t("trouble") };
    }
    if (follow.kind === "unsure") {
      return { text: t("checking") };
    }
    if (run === null) {
      return { text: t("sending") };
    }
    return run.state === "running" && run.started_at !== null
      ? { title: t("running", { time: time(run.started_at) }), more: [duration()] }
      : { text: t("requested", { time: time(run.asked_at) }) };
  }

  function blocked(): Message | null {
    const code = String(latest?.blocked_by);
    if (!isBlocked || code === "not_supported") {
      return null;
    }
    if (code === "timer_too_old") {
      return { text: t("blocked.timer_too_old"), isWarning: true, commands: COMMANDS.timer };
    }
    return code === "timer_not_installed" || code === "other_database"
      ? { text: t(`blocked.${code}`), isWarning: true }
      : { text: t("blocked.unknown", { code }), isWarning: true };
  }

  function answered(): Message | null {
    if (said === null) {
      return null;
    }
    switch (said.kind) {
      case "other_ended":
        return { text: t("said.other_ended") };
      case "rate_limited":
        return { text: t("said.rate_limited", { seconds: said.seconds }), isWarning: true };
      case "refused":
        return { text: t("blocked.unknown", { code: said.code }), isWarning: true };
      case "other":
        return {
          text: t("said.other", { text: problemText(said.problem) }),
          isWarning: true,
          requestId: said.problem.requestId,
        };
      default:
        return { text: t(`said.${said.kind}`), isWarning: true };
    }
  }

  if (latest?.blocked_by === "not_supported") {
    return null;
  }
  const found: Message | null =
    main() ??
    blocked() ??
    answered() ??
    (latest === null && problem !== null
      ? {
          text: t("no_look", { text: problemText(problem) }),
          isWarning: true,
          requestId: problem.requestId,
          canLook: true,
        }
      : null);
  const more = [...(found?.more ?? [])];
  const until = waitsUntil(state);
  if (until !== null && follow === null && !state.isSending && !isBlocked && shownUpdate(state)?.result !== "not_published") {
    more.push(t("blocked.too_soon", { time: time(until) }));
  }
  if (unused !== null) {
    more.push(unusedText(unused));
  }
  if (found === null) {
    const [text, ...rest] = more;
    return text === undefined ? null : { text, more: rest, commands: commandsOf(unused) };
  }
  return { ...found, more, commands: found.commands ?? commandsOf(unused) };
}

const commandsOf = (unused: Unused | null) => (unused?.kind === "no_use" ? COMMANDS.reports : undefined);

function Commands({ of: commands }: { of: readonly string[] }) {
  const t = useTranslations("status.update");
  return commands.map((command, at) => (
    <div key={command}>
      <Command label={commands.length === 1 ? t("command") : t("command_of", { number: at + 1 })}>{command}</Command>
    </div>
  ));
}

/** About decisions that are not used yet, under the list of them. */
export function UnusedNote({ unused, isHidden }: { unused: Unused; isHidden: boolean }) {
  const text = useUnusedText();
  const commands = commandsOf(unused);
  return (
    <div className={`mt-3 ${isHidden ? "invisible" : ""}`}>
      <p><Words>{spaced(text(unused))}</Words></p>
      {commands && <Commands of={commands} />}
    </div>
  );
}

/** Next to the button. It takes no room without a text, and is said aloud once for each change. */
export function UpdateMessage(props: {
  id: string;
  state: State;
  unused: Unused | null;
  hasNotices: boolean;
  look: () => void;
  className: string;
}) {
  const t = useTranslations("status.update");
  const problem = useTranslations("states.problem");
  const message = useMessage(props.state, props.unused, props.hasNotices);
  const { title, text, more = [], commands, requestId } = message ?? {};
  const spoken = [title, text, ...more].filter((part) => part !== undefined).map(spaced).join(" ");

  function toNotices() {
    const headline = document.getElementById(NOTICES);
    headline?.scrollIntoView({ block: "center" });
    headline?.focus({ preventScroll: true });
  }
  return (
    <>
      <p role="status" className="sr-only">{spoken}</p>
      {message !== null && (
        <div className={props.className}>
          <div className={`max-w-[640px] ${message.isWarning ? "border-l-3 border-warn pl-3" : ""}`}>
            <div id={props.id}>
              <p>
                {title !== undefined && <strong><Words>{spaced(title)}</Words></strong>}
                {title !== undefined && text !== undefined && " "}
                {text !== undefined && <Words>{spaced(text)}</Words>}
              </p>
              {more.map((line) => (
                <p key={line} className="mt-1 text-muted"><Words>{spaced(line)}</Words></p>
              ))}
            </div>
            {requestId != null && (
              <p className="mt-1 text-sm break-all text-muted">{problem("request_id", { id: requestId })}</p>
            )}
            {message.hasPointer && (
              <button type="button" className={`${LINK} mt-1.5`} onClick={toNotices}>
                <Words>{t("results.incomplete.pointer")}</Words>
              </button>
            )}
            {commands && <Commands of={commands} />}
            {message.canLook && (
              <button type="button" className={`${LINK} mt-1.5`} onClick={props.look}>
                {t("look_again")}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
