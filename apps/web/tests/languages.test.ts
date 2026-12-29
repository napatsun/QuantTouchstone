import { afterEach, expect, it, vi } from "vitest";

import { chooseLanguage, withoutLanguage } from "../i18n/languages";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["http:", ""],
  ["https:", "; Secure"],
])("stores the choice for a year and stays on the page: %s", (protocol, end) => {
  const document = { cookie: "" };
  const places: string[] = [];
  vi.stubGlobal("document", document);
  vi.stubGlobal("location", {
    protocol,
    pathname: "/th/lab/backtest",
    search: "?a=1&b=2",
    hash: "#c",
    assign: (place: string) => places.push(place),
  });
  chooseLanguage("en");
  expect(document.cookie).toBe(`NEXT_LOCALE=en; Path=/; Max-Age=31536000; SameSite=Lax${end}`);
  expect(places).toEqual(["/en/lab/backtest?a=1&b=2#c"]);
});

it("finds the page behind the language", () => {
  const paths = ["/th", "/en/", "/en/x", "/thx", "/x/th"];
  expect(paths.map(withoutLanguage)).toEqual(["/", "/", "/x", "/thx", "/x/th"]);
});
