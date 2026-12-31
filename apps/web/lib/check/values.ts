/** What is typed, as text until it is sent. Null: it cannot be used. */

export type Values = { capital: string; tried: string; cost: string };
export type Field = keyof Values;

const WHOLE = /^(\d+|\d{1,3}(,\d{3})+)$/;
const NUMBER = /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/;
export const MAX_COST = 5; // percent

const clean = (text: string, form: RegExp): string | null => {
  const trimmed = text.trim();
  return form.test(trimmed) ? trimmed.replaceAll(",", "") : null;
};

export function capitalOf(text: string): string | null {
  const found = clean(text, NUMBER);
  return found !== null && Number(found) > 0 && Number.isFinite(Number(found)) ? found : null;
}

export function triedOf(text: string): string | null {
  const found = clean(text, WHOLE);
  const count = Number(found);
  return found !== null && count >= 1 && Number.isSafeInteger(count) ? String(count) : null;
}

/** 0.05% is 5 bps. The point is moved in the text, so nothing is rounded. Empty is no cost. */
export function bpsOf(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") {
    return "0";
  }
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) {
    return null;
  }
  const [whole = "", part = ""] = trimmed.split(".");
  const digits = part.padEnd(2, "0");
  const before = (whole + digits.slice(0, 2)).replace(/^0+(?=\d)/, "");
  const after = digits.slice(2).replace(/0+$/, "");
  const isTooHigh = Number(before) > MAX_COST * 100 || (Number(before) === MAX_COST * 100 && after !== "");
  return isTooHigh ? null : before + (after === "" ? "" : `.${after}`);
}
