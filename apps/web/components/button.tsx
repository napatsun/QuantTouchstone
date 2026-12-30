import type { ComponentProps } from "react";

const shape = "min-h-11 px-4";

/** `work` starts something, `other` is second to it. A choice is in choice.tsx (spec 09, section 2). */
export const BUTTON = {
  shape,
  work: `${shape} rounded-control bg-primary font-bold text-on-primary`,
  other: `${shape} rounded-control border border-control font-bold hover:text-link`,
};

export function Button({
  kind,
  className = "",
  ...rest
}: { kind: "work" | "other" } & ComponentProps<"button">) {
  return <button type="button" {...rest} className={`${BUTTON[kind]} ${className}`} />;
}
