/** Dates and numbers as in spec 09, section 8. A value that is missing is `NoValue`, not a number. */

import type { Language } from "../i18n/languages";

const LOCALES: Record<Language, string> = { th: "th-TH-u-ca-gregory-nu-latn", en: "en-US" };

/** 22 ธ.ค. 2026 or 22 Dec 2026, always of the Gregorian calendar. */
function day(when: Date, language: Language, timeZone: string): string {
  const parts = new Intl.DateTimeFormat(LOCALES[language], {
    ...({ day: "numeric", month: "short", year: "numeric" } as const),
    timeZone,
  }).formatToParts(when);
  const part = (type: string) => parts.find((one) => one.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")}`;
}

/** Of a day without a time, like `as_of`: the same day in every time zone. */
export const formatDate = (date: string, language: Language): string =>
  day(new Date(`${date}T00:00:00Z`), language, "UTC");

/** 21:30 น. or 21:30 ICT: the time in Thailand, wherever the browser is. */
export function formatTime(instant: string, language: Language): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    ...({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const),
    timeZone: "Asia/Bangkok",
  }).format(new Date(instant));
  return `${time} ${language === "th" ? "น." : "ICT"}`;
}

export const formatDateTime = (instant: string, language: Language): string =>
  `${day(new Date(instant), language, "Asia/Bangkok")} ${formatTime(instant, language)}`;

/** Making one is slow, and the map of the market needs thousands of numbers. */
const formats = new Map<string, Intl.NumberFormat>();

export function formatNumber(value: number, digits: number, more: Intl.NumberFormatOptions = {}): string {
  const options: Intl.NumberFormatOptions = {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "negative", // no minus before a zero
    ...more,
  };
  const name = JSON.stringify(options);
  const format = formats.get(name) ?? new Intl.NumberFormat("en-US", options);
  formats.set(name, format);
  return format.format(value).replace("-", "−");
}

/** +1.25% of 0.0125, which is how the API sends it. */
export const formatChange = (share: number): string =>
  formatNumber(share, 2, { style: "percent", signDisplay: "exceptZero" });

/** 243.5 พันล้านดอลลาร์ or $243.5B. */
export function formatMarketCap(dollars: number, language: Language): string {
  const [unit, digits, thai, english] =
    dollars >= 1e12
      ? ([1e12, 2, "ล้านล้าน", "T"] as const)
      : dollars >= 1e9
        ? ([1e9, 1, "พันล้าน", "B"] as const)
        : ([1e6, 1, "ล้าน", "M"] as const);
  const number = formatNumber(dollars / unit, digits);
  return language === "th" ? `${number} ${thai}ดอลลาร์` : `$${number}${english}`;
}

/** +265.9% of 2.659, on the first page. */
export const formatGain = (share: number, digits = 1): string =>
  formatNumber(share, digits, { style: "percent", signDisplay: "exceptZero" });

/** 365.9: money that was 100 at the start. */
export const formatMoney = (amount: number): string => formatNumber(amount, 1);

export const formatPrice = (price: number): string =>
  formatNumber(price, price !== 0 && Math.abs(price) < 1 ? 4 : 2);

export const formatSharpe = (sharpe: number, digits = 2): string => formatNumber(sharpe, digits);

/** +0.04 or −0.07, in a table where the sign is the first thing to see. */
export const formatSignedSharpe = (sharpe: number): string =>
  formatNumber(sharpe, 2, { signDisplay: "exceptZero" });

/** 16.3% or −29.2%: a share that is no gain. */
export const formatShare = (share: number, digits = 1): string => formatNumber(share, digits, { style: "percent" });

export const formatCount = (count: number): string => formatNumber(count, 0);

/** 1,234,567 with every digit that the number has: nothing is rounded before somebody approves it. */
export const formatExact = (value: number): string =>
  formatNumber(value, 0, { maximumFractionDigits: 20 });

/** As short as it is exact: 2, 2.5 or 0.1. */
export const formatPlain = (value: number): string => String(value).replace("-", "−");

/** มี.ค. 2022 or Mar 2022, at an end of a small chart. */
export const formatMonth = (date: string, language: Language): string =>
  formatDate(date, language).replace(/^\S+ /, "");

export const formatPValue = (p: number): string => (p < 0.001 ? "< 0.001" : formatNumber(p, 3));
