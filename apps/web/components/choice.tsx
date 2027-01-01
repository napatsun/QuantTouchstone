"use client";

import { useId } from "react";

import { BUTTON } from "./button";

/** Buttons for one choice out of a few, all in sight. They are radio buttons for the keyboard. */
export function Choices<Value extends string>(props: {
  legend: string;
  /** Only for a screen reader, where the choices say it all. */
  isLegendHidden?: true;
  hint?: string;
  /** As wide as its place, with choices of the same width. */
  isWide?: true;
  value: Value | undefined;
  choices: { value: Value; text: string; lang?: string }[];
  onChoose: (value: Value) => void;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className={props.isLegendHidden ? "sr-only" : "font-bold"}>{props.legend}</legend>
      {props.hint !== undefined && <p className="text-sm text-muted">{props.hint}</p>}
      <div className={`${props.isLegendHidden ? "" : "mt-2"} ${props.isWide ? "flex" : "inline-flex max-w-full flex-wrap"} overflow-hidden rounded-control border border-control has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-link`}>
        {props.choices.map((choice) => (
          <label
            key={choice.value}
            lang={choice.lang}
            className={`${props.isWide ? "min-h-11 grow basis-0 justify-center" : BUTTON.shape} relative flex cursor-pointer items-center not-first:border-l not-first:border-control hover:text-link has-checked:bg-pick has-checked:font-bold has-checked:text-pick-ink`}
          >
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={props.value === choice.value}
              onChange={() => props.onChoose(choice.value)}
              className="absolute inset-0 cursor-pointer appearance-none outline-none"
            />
            {choice.text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
