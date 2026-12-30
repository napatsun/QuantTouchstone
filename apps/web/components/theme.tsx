"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { ThemeProvider, useTheme } from "next-themes";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";

import { colors, COLORS_SCRIPT } from "../lib/colors";
import { ChoiceMenu } from "./menu";

const THEMES = { light: Sun, dark: Moon, system: Monitor };
export type Theme = keyof typeof THEMES;

export const THEME_NAMES = ["light", "dark", "system"] as const satisfies Theme[];

/** The scripts that prevent a flash are the same on every page, so the CSP allows them by hash. */
export function Themes({ nonce, children }: { nonce?: string; children: ReactNode }) {
  useEffect(() => colors.restore(), []);
  return (
    <ThemeProvider attribute="data-theme" defaultTheme="system" nonce={nonce}>
      <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: COLORS_SCRIPT }} />
      {children}
    </ThemeProvider>
  );
}

const never = () => () => undefined;

/** The theme that was chosen. The pages are static: it is known only after the page was loaded. */
export function useChosenTheme() {
  const { theme, setTheme } = useTheme();
  const isLoaded = useSyncExternalStore(never, () => true, () => false);
  return { theme: isLoaded ? (theme as Theme) : undefined, setTheme };
}

export function ThemeMenu() {
  const t = useTranslations("shell.theme");
  const { theme, setTheme } = useChosenTheme();
  return (
    <ChoiceMenu
      label={theme && t("chosen", { name: t(theme) })}
      trigger={
        <>
          {/* What one sees. CSS chooses it before the page is drawn, so it never changes on loading. */}
          <Sun aria-hidden className="size-[23px] md:hidden dark:hidden" />
          <Moon aria-hidden className="hidden size-[23px] max-md:dark:block" />
          <span className="sr-only md:not-sr-only">{t("label")}</span>
        </>
      }
      value={theme}
      onChoose={setTheme}
      choices={THEME_NAMES.map((value) => {
        const Icon = THEMES[value];
        return { value, text: t(value), icon: <Icon aria-hidden className="size-5" /> };
      })}
    />
  );
}
