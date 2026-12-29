"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { ThemeProvider, useTheme } from "next-themes";
import { type ReactNode, useEffect } from "react";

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

export function ThemeMenu() {
  const t = useTranslations("shell.theme");
  const { theme, setTheme } = useTheme();
  return (
    <ChoiceMenu
      trigger={t("label")}
      value={theme as Theme | undefined}
      onChoose={setTheme}
      choices={THEME_NAMES.map((value) => {
        const Icon = THEMES[value];
        return { value, text: t(value), icon: <Icon aria-hidden className="size-5" /> };
      })}
    />
  );
}
