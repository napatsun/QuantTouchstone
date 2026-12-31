/** The texts of the API: a key with arguments (spec 07, section 10.5). */

import { digitsFor } from "../audit/report";
import { withMinus } from "../audit/texts";
import { digitsToSee } from "./result";

type Args = Record<string, number | string>;

const SLOT = /\{(\w+), number, ::(percent )?(\.0+)\}/g;

/** The API has costs in bps and the texts have them in percent, so they become a share here. */
export const withShares = (args: Args): Args =>
  Object.fromEntries(
    Object.entries(args).map(([name, value]) => [
      name,
      name.endsWith("_bps") && typeof value === "number" ? value / 10_000 : value,
    ]),
  );

/** More digits where a value would look like 0, or like enough, and is not. */
export const withDigits = (text: string, args: Args): string =>
  text.replace(SLOT, (all, name: string, unit: string | undefined, zeros: string) => {
    const value = args[name];
    if (typeof value !== "number") {
      return all;
    }
    const scale = unit === undefined ? 1 : 100;
    const usual = zeros.length - 1;
    const limit = name === "dsr" && typeof args.dsr_required === "number" ? args.dsr_required : null;
    const digits = Math.max(
      digitsToSee(value * scale, usual),
      limit === null ? usual : digitsFor(value * scale, limit * scale, usual),
    );
    // What the visitor typed is shown as it is.
    const rest = name === "extra_cost_bps" ? "####" : "";
    return `{${name}, number, ::${unit ?? ""}.${"0".repeat(digits)}${rest}}`;
  });

/** The minus of the other numbers, and none before a 0. */
export const cleaned = (text: string): string =>
  withMinus(text).replace(/−(?=0(?:\.0+)?(?![.\d]))/g, "");
