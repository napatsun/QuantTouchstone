import { writeCookie } from "../lib/browser-storage";

export const LANGUAGES = ["th", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Has only `th` or `en`, and is written only when somebody chooses a language (spec 11, section 6). */
export const COOKIE = "NEXT_LOCALE";
const YEAR = 365 * 24 * 60 * 60;

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGES.some((language) => language === value);

/** The language that was chosen, else the first one of the browser that exists here, else Thai. */
export function firstLanguage(chosen: string | undefined, accepted: string | null): Language {
  if (isLanguage(chosen)) {
    return chosen;
  }
  const wanted = (accepted ?? "")
    .split(",")
    .map((part) => {
      const [name = "", ...options] = part.trim().toLowerCase().split(";");
      const quality = options.map((option) => /^\s*q=([\d.]+)$/.exec(option)?.[1]).find(Boolean);
      return { language: name.split("-")[0], quality: Number(quality ?? 1) };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality)
    .map(({ language }) => language);
  return wanted.find(isLanguage) ?? "th";
}

/** `/th/x` is `/x`. */
export const withoutLanguage = (path: string): string => path.replace(/^\/(th|en)(?=\/|$)/, "") || "/";

export const inLanguage = (language: Language, path: string): string =>
  `/${language}${path === "/" ? "" : path}`;

function remember(language: Language): void {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  writeCookie(COOKIE, `${language}; Path=/; Max-Age=${YEAR}; SameSite=Lax${secure}`);
}
const here = (language: Language): string =>
  inLanguage(language, withoutLanguage(location.pathname)) + location.search + location.hash;

/** Loads a new page, so that `lang` and everything else is of the new language. */
export function chooseLanguage(language: Language): void {
  remember(language);
  location.assign(here(language));
}

/** The same without a new page, for work that is only in the memory of this one. */
export function moveToLanguage(language: Language, replace: (address: string) => void): void {
  remember(language);
  replace(here(language));
}
