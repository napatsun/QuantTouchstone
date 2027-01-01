import { expect, it } from "vitest";

it("CI trial: fails on purpose", () => {
  expect("trial").toBe("a pass");
});
