import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig.json leaves JSX to Next.js, but here nothing else compiles it.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    coverage: {
      provider: "v8",
      include: ["app/**/*.{ts,tsx}", "components/**", "i18n/*.ts", "lib/**", "scripts/**", "proxy.ts"],
      reporter: ["text", "text-summary"],
      thresholds: { statements: 70, branches: 70, functions: 70, lines: 70 },
    },
  },
});
