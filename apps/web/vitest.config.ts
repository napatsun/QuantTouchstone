import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig.json leaves JSX to Next.js, but here nothing else compiles it.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    // Those in `e2e` need a browser and the whole system: `make e2e`.
    include: ["tests/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["app/**/*.{ts,tsx}", "components/**", "i18n/*.ts", "lib/**", "scripts/**", "proxy.ts"],
      reporter: ["text", "text-summary"],
      thresholds: { statements: 70, branches: 70, functions: 70, lines: 70 },
    },
  },
});
