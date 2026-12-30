"use client";

import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";

export const TRIGGER =
  "group flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-muted hover:text-text data-[state=open]:text-text md:gap-2";
export const PANEL = "z-30 rounded-card border border-line bg-raised p-1.5 text-text shadow-menu";

/** Not on a phone, where the top bar has icons only. */
export const Chevron = () => (
  <ChevronDown
    aria-hidden
    className="hidden size-3.5 shrink-0 group-data-[state=open]:rotate-180 md:block"
  />
);

type Choice<Value extends string> = { value: Value; text: string; icon: ReactNode; lang?: string };

/** A menu with one choice out of a few. `modal` would add a style that the CSP does not allow. */
export function ChoiceMenu<Value extends string>(props: {
  label?: string;
  trigger: ReactNode;
  value: Value | undefined;
  choices: Choice<Value>[];
  onChoose: (value: Value) => void;
}) {
  const { label, trigger, value, choices, onChoose } = props;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className={TRIGGER} aria-label={label}>
        {trigger}
        <Chevron />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} loop className={`${PANEL} min-w-44`}>
          <DropdownMenu.RadioGroup value={value ?? ""}>
            {choices.map((choice) => (
              <DropdownMenu.RadioItem
                key={choice.value}
                value={choice.value}
                lang={choice.lang}
                onSelect={() => onChoose(choice.value)}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-3 data-highlighted:bg-strip data-[state=checked]:font-bold"
              >
                {choice.icon}
                {choice.text}
                <DropdownMenu.ItemIndicator className="ml-auto pl-3">
                  <Check aria-hidden className="size-4" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
