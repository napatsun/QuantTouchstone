"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { ThemeProvider, useTheme } from "next-themes";
import type { ReactNode } from "react";

import { ChoiceMenu } from "./menu";

const THEMES = { light: Sun, dark: Moon, system: Monitor };
type Theme = keyof typeof THEMES;

/** The script that prevents a flash is the same on every page, so the CSP allows it by its hash. */
export function Themes({ nonce, children }: { nonce?: string; children: ReactNode }) {
  return (
    <ThemeProvider attribute="data-theme" defaultTheme="system" nonce={nonce}>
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
      choices={(["light", "dark", "system"] as const).map((value) => {
        const Icon = THEMES[value];
        return { value, text: t(value), icon: <Icon aria-hidden className="size-5" /> };
      })}
    />
  );
}
