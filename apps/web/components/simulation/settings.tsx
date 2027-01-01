"use client";

import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { DropdownMenu } from "radix-ui";
import { useState } from "react";

import { exampleOf, HORIZONS, type Model, type Shape } from "../../lib/simulation/settings";
import type { Now, Store } from "../../lib/simulation/store";
import { AssetField, AssetRow, useAssetName } from "../backtest/asset";
import { FIELD, ROW, Select } from "../backtest/parts";
import { Choices } from "../choice";
import { PANEL } from "../menu";

const MODELS: Model[] = ["gbm", "bootstrap"];
const SHAPES: Shape[] = ["bands", "lines", "table"];
const NOTE = "target-note";

type Props = {
  store: Store;
  now: Now;
  /** The last close, once it is known. */
  close: number | null;
  isDemo: boolean;
};

/** The field is the owner of its text until somebody leaves it or presses Enter. */
function useTarget({ store, now, close, isDemo }: Props) {
  const t = useTranslations("simulation");
  const [draft, setDraft] = useState<string | null>(null);
  const { text, issue, asset } = now;
  const isExample = isDemo && close !== null && Number(text.replaceAll(",", "")) === exampleOf(close);
  const note =
    asset === null
      ? t("fields.first")
      : issue !== null
        ? t(`issues.${issue}`)
        : text === ""
          ? now.work.state === "idle" || now.work.state === "stopped" ? t("fields.add") : null
          : isExample
            ? t("fields.example")
            : null;
  const commit = () => {
    if (draft !== null) {
      store.setTarget(draft);
      setDraft(null);
    }
  };
  return {
    note: note !== null && (
      <p id={NOTE} className={`text-sm ${issue === null ? "text-muted" : "text-loss"}`}>
        {note}
      </p>
    ),
    input: {
      id: "target",
      value: draft ?? text,
      disabled: asset === null,
      inputMode: "decimal",
      autoComplete: "off",
      maxLength: 24,
      "aria-invalid": issue === null ? undefined : true,
      "aria-describedby": note === null ? undefined : NOTE,
      onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
      onBlur: commit,
      onKeyDown: (event: { key: string }) => event.key === "Enter" && commit(),
    } as const,
  };
}

/** Like the select of the browser, but each choice says what it is. */
function ShapeMenu({ value, onChoose }: { value: Shape; onChoose: (value: Shape) => void }) {
  const t = useTranslations("simulation");
  return (
    <div className="w-37.5">
      <p id="shape-label" className="mb-1.5 font-bold">
        {t("fields.shape")}
      </p>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          id="shape"
          aria-labelledby="shape-label shape"
          className={`${FIELD} group flex items-center justify-between gap-2 text-left`}
        >
          {t(`shapes.${value}`)}
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted group-data-[state=open]:rotate-180" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} loop className={`${PANEL} w-71`}>
            <DropdownMenu.RadioGroup value={value}>
              {SHAPES.map((shape) => (
                <DropdownMenu.RadioItem
                  key={shape}
                  value={shape}
                  onSelect={() => onChoose(shape)}
                  className="group flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-control px-3 py-2 data-highlighted:bg-strip"
                >
                  <span>
                    <span className="block group-data-[state=checked]:font-bold">{t(`shapes.${shape}`)}</span>
                    <span className="block text-sm text-muted">{t(`shapes.${shape}_about`)}</span>
                  </span>
                  <DropdownMenu.ItemIndicator>
                    <Check aria-hidden className="size-4" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

const ALIGNED = "[&_fieldset>div]:mt-1.5";

/** One row above the chart. Not for a phone. */
export function SettingsRow(props: Props) {
  const t = useTranslations("simulation");
  const { store, now } = props;
  const target = useTarget(props);
  const shown = useAssetName(now.asset);
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-3 max-xl:gap-x-4">
      <div className="max-w-67.5 grow basis-50">
        <AssetField asset={now.asset} shown={shown} onChoose={store.chooseAsset} />
      </div>
      {/* The note may be longer than the field is wide. */}
      <div className="relative w-30 pb-7">
        <label htmlFor="target" className="mb-1.5 block font-bold">
          {t("fields.target")}
        </label>
        <input {...target.input} className={FIELD} />
        <div className="absolute top-full left-0 -mt-6 w-max">{target.note}</div>
      </div>
      <div className={ALIGNED}>
        <Choices
          legend={t("fields.horizon")}
          value={String(now.horizon)}
          choices={HORIZONS.map((days) => ({ value: String(days), text: String(days) }))}
          onChoose={(value) => store.chooseHorizon(Number(value))}
        />
      </div>
      <div className={ALIGNED}>
        <Choices
          legend={t("fields.model")}
          value={now.model}
          choices={MODELS.map((value) => ({ value, text: t(`models.${value}`) }))}
          onChoose={store.chooseModel}
        />
      </div>
      <div className="ml-auto">
        <ShapeMenu value={now.shape} onChoose={store.chooseShape} />
      </div>
    </div>
  );
}

/** On a phone, right below the chart. */
export function HorizonButtons({ store, now }: Pick<Props, "store" | "now">) {
  const t = useTranslations("simulation.fields");
  return (
    <Choices
      legend={t("horizon")}
      isLegendHidden
      isWide
      value={String(now.horizon)}
      choices={HORIZONS.map((days) => ({ value: String(days), text: t("days", { days }) }))}
      onChoose={(value) => store.chooseHorizon(Number(value))}
    />
  );
}

/** The other settings on a phone: one row for each. */
export function SettingsRows(props: Props) {
  const t = useTranslations("simulation");
  const { store, now } = props;
  const target = useTarget(props);
  const shown = useAssetName(now.asset);
  return (
    <div>
      <AssetRow asset={now.asset} shown={shown} onChoose={store.chooseAsset} />
      <div className="border-b border-line-soft">
        <div className={`${ROW} border-b-0`}>
          <label htmlFor="target" className="shrink-0 text-muted">
            {t("fields.target")}
          </label>
          <input
            {...target.input}
            placeholder={t("fields.no_target")}
            className="min-h-11 w-full min-w-0 grow bg-transparent text-right font-bold outline-none placeholder:font-normal placeholder:text-muted"
          />
        </div>
        {target.note && <div className="-mt-1 pb-2.5 text-right">{target.note}</div>}
      </div>
      <Select
        id="model"
        label={t("fields.model")}
        value={now.model}
        options={MODELS.map((value) => ({ value, text: t(`models.${value}`) }))}
        shown={t(`models.${now.model}`)}
        isRow
        onChoose={(value) => store.chooseModel(value as Model)}
      />
    </div>
  );
}
