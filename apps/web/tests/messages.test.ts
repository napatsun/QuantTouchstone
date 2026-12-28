import { expect, it } from "vitest";

import { login as english } from "../messages/en.json";
import { login as thai } from "../messages/th.json";

const names = (texts: object, prefix = ""): string[] =>
  Object.entries(texts).flatMap(([name, value]) =>
    typeof value === "string" ? [prefix + name] : names(value as object, `${prefix}${name}.`),
  );

it("has every text of the login in both languages", () => {
  expect(names(english).sort()).toEqual(names(thai).sort());
});
