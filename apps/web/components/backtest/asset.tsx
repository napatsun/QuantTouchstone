"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { components } from "../../lib/api/schema";
import { useAnswer } from "../../lib/api/use-answer";
import type { Asset } from "../../lib/backtest/form";
import { useProblemText } from "../states";
import { FIELD, LINK, ROW, RowTexts, useLater } from "./parts";

type Found = components["schemas"]["Found"];
export const SEARCH_MS = 300;
const LIST = "asset-list";

const useName = () => {
  const language = useLocale();
  return ({ symbol, name_en, name_th }: Pick<Found, "symbol" | "name_en" | "name_th">) =>
    `${symbol} ${(language === "th" ? name_th : null) ?? name_en}`;
};

/** The symbol at once, and its name when that has come. */
export function useAssetName(asset: Asset | null): string | null {
  const answer = useAnswer(
    ["instrument", asset?.id],
    (api, signal) =>
      api.GET("/api/v1/instruments/{instrument_id}", {
        params: { path: { instrument_id: asset?.id ?? 0 } },
        signal,
      }),
    { isOff: asset === null },
  );
  const name = useName();
  return answer.state === "ready" ? name(answer.data.data) : (asset?.symbol ?? null);
}

type Props = {
  asset: Asset | null;
  shown: string | null;
  onChoose: (asset: Asset) => void;
};

/** The combobox of ARIA: the keys move in the list while the field keeps the focus. */
function useSearch({ onChoose, onClose }: { onChoose: (asset: Asset) => void; onClose: () => void }) {
  const [t, states] = [useTranslations("backtest.asset"), useTranslations("backtest.run")];
  const [name, problemText] = [useName(), useProblemText()];
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const asked = useLater(text.trim(), SEARCH_MS);
  const answer = useAnswer(
    ["search", asked],
    (api, signal) =>
      api.GET("/api/v1/instruments/search", {
        params: { query: { q: asked } },
        signal,
      }),
    { isOff: asked === "" },
  );
  const isEmpty = text.trim() === "";
  const isWaiting =
    !isEmpty && (asked !== text.trim() || answer.state === "loading" || answer.state === "waking");
  const items = !isEmpty && !isWaiting && answer.state === "ready" ? answer.data.data.items : [];

  function choose(found: Found | undefined) {
    if (found !== undefined) {
      onChoose({ id: found.id, symbol: found.symbol });
      setText("");
      onClose();
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by !== undefined && items.length > 0) {
      event.preventDefault();
      setActive((active + by + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(items[active]);
    }
  }

  let status = t("hint");
  if (isWaiting) {
    status = t("searching");
  } else if (!isEmpty && answer.state === "problem") {
    status = problemText(answer.problem);
  } else if (!isEmpty) {
    status = items.length === 0 ? t("none", { text: text.trim() }) : t("found", { count: items.length });
  }
  return {
    text,
    setText(next: string) {
      setText(next);
      setActive(0);
    },
    onKeyDown,
    field: {
      "aria-autocomplete": "list",
      "aria-activedescendant": items[active] && `asset-${items[active].id}`,
      autoComplete: "off",
      maxLength: 50,
    } as const,
    list: (
      <>
        <p role="status" className="px-3.5 py-2.5 text-sm text-muted">
          {status}
        </p>
        {!isEmpty && answer.state === "problem" && (
          <button type="button" className={`${LINK} mx-3.5 mb-2.5`} onClick={answer.retry}>
            {states("retry")}
          </button>
        )}
        <ul id={LIST} role="listbox" aria-label={t("label")}>
          {items.map((found, place) => (
            <li
              key={found.id}
              id={`asset-${found.id}`}
              ref={place === active ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined}
              role="option"
              aria-selected={place === active}
              onClick={() => choose(found)}
              className="flex min-h-11 cursor-pointer items-center px-3.5 py-1.5 hover:bg-strip aria-selected:bg-pick aria-selected:font-bold aria-selected:text-pick-ink"
            >
              {name(found)}
            </li>
          ))}
        </ul>
      </>
    ),
  };
}

export function AssetField({ asset, shown, onChoose }: Props) {
  const t = useTranslations("backtest.asset");
  const [isOpen, setIsOpen] = useState(false);
  const search = useSearch({ onChoose, onClose: () => setIsOpen(false) });
  const close = () => {
    setIsOpen(false);
    search.setText("");
  };
  return (
    <div>
      <label htmlFor="asset" className="mb-1.5 block font-bold">
        {t("label")}
      </label>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-3.5 left-3.5 size-4 text-muted" />
        <input
          id="asset"
          role="combobox"
          aria-controls={LIST}
          {...search.field}
          aria-expanded={isOpen}
          value={isOpen ? search.text : (shown ?? "")}
          placeholder={isOpen && asset !== null ? (shown ?? undefined) : t("choose")}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          onBlur={close}
          onChange={(event) => {
            setIsOpen(true);
            search.setText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              close();
            } else if (isOpen) {
              search.onKeyDown(event);
            } else if (event.key === "ArrowDown") {
              setIsOpen(true);
            }
          }}
          className={`${FIELD} truncate pr-9 pl-10`}
        />
        <ChevronDown aria-hidden className="pointer-events-none absolute top-3.5 right-3 size-4 text-muted" />
        <div
          hidden={!isOpen}
          // The field keeps the focus.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-field border border-line bg-raised shadow-menu"
        >
          {search.list}
        </div>
      </div>
    </div>
  );
}

/** A panel over the whole phone. The dialog of the browser keeps the focus inside, and Escape closes it. */
function Panel({ onChoose, onClose }: { onChoose: (asset: Asset) => void; onClose: () => void }) {
  const t = useTranslations("backtest.asset");
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const search = useSearch({ onChoose, onClose });
  useEffect(() => {
    const open = dialog.current;
    open?.showModal(); // it would leave the focus on the first button
    field.current?.focus();
    return () => open?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="asset-title"
      onCancel={onClose}
      className="m-0 size-full max-h-none max-w-none overscroll-contain bg-bg text-text"
    >
      <div className="sticky top-0 border-b border-line bg-bg px-6 pt-3 pb-4">
        <div className="flex items-center justify-between">
          <h2 id="asset-title" className="text-lg font-bold">
            {t("choose")}
          </h2>
          <button
            type="button"
            aria-label={t("close")}
            onClick={onClose}
            className="-mr-3 flex size-11 items-center justify-center"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <div className="relative mt-1">
          <Search aria-hidden className="pointer-events-none absolute top-3.5 left-3.5 size-4 text-muted" />
          <input
            ref={field}
            role="combobox"
            aria-controls={LIST}
            {...search.field}
            aria-label={t("label")}
            aria-expanded
            value={search.text}
            onChange={(event) => search.setText(event.target.value)}
            onKeyDown={search.onKeyDown}
            className={`${FIELD} pl-10`}
          />
        </div>
      </div>
      <div className="px-2.5 pb-6">{search.list}</div>
    </dialog>
  );
}

export function AssetRow({ shown, onChoose }: Props) {
  const t = useTranslations("backtest.asset");
  const [isOpen, setIsOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={row}
        type="button"
        id="asset"
        aria-haspopup="dialog"
        className={ROW}
        onClick={() => setIsOpen(true)}
      >
        <RowTexts name={t("label")} value={shown ?? t("choose")} />
      </button>
      {isOpen && (
        <Panel
          onChoose={onChoose}
          onClose={() => {
            flushSync(() => setIsOpen(false));
            row.current?.focus();
          }}
        />
      )}
    </>
  );
}
