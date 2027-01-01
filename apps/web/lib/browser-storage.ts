/**
 * Everything that this site keeps in a browser. Nothing else in the code may open a storage or write a
 * cookie: a test looks for it. The names here are those of the table in spec 11, section 6, and each
 * has a row on /privacy. To keep something new, add it here, there and on the page.
 *
 * These only open the storage. A browser can refuse that, so a caller catches it, as before.
 */

/** The rows of the table on /privacy, in their order. */
export const ROWS = ["look", "language", "demo_id", "jobs", "demo_view", "session", "sign_in"] as const;
type Place = "localStorage" | "sessionStorage" | "cookie";
type Entry = { place: Place; row: (typeof ROWS)[number] };

/** `<id>` stands for the id of a report. */
export const STORED = {
  theme: { place: "localStorage", row: "look" }, // next-themes writes it
  colors: { place: "localStorage", row: "look" },
  NEXT_LOCALE: { place: "cookie", row: "language" },
  "X-Demo-Session": { place: "localStorage", row: "demo_id" },
  "backtest-job:demo": { place: "sessionStorage", row: "jobs" },
  "backtest-job:mine": { place: "sessionStorage", row: "jobs" },
  "audit-job-<id>:demo": { place: "sessionStorage", row: "jobs" },
  "audit-job-<id>:mine": { place: "sessionStorage", row: "jobs" },
  "simulation-job:demo": { place: "sessionStorage", row: "jobs" },
  "simulation-job:mine": { place: "sessionStorage", row: "jobs" },
  mode: { place: "sessionStorage", row: "demo_view" },
  // Auth.js writes these. In `hosted` they start with `__Secure-` or `__Host-`.
  "authjs.session-token": { place: "cookie", row: "session" },
  "authjs.csrf-token": { place: "cookie", row: "sign_in" },
  "authjs.callback-url": { place: "cookie", row: "sign_in" },
  "authjs.state": { place: "cookie", row: "sign_in" },
  "authjs.pkce.code_verifier": { place: "cookie", row: "sign_in" },
} as const satisfies Record<string, Entry>;

type Filled<Name> = Name extends `${infer Start}<id>${infer End}` ? `${Start}${string}${End}` : Name;
type In<P extends Place> = {
  [Name in keyof typeof STORED]: (typeof STORED)[Name]["place"] extends P ? Filled<Name> : never;
}[keyof typeof STORED];

const box = <Name extends string>(open: () => Storage) => ({
  getItem: (name: Name) => open().getItem(name),
  setItem: (name: Name, value: string) => open().setItem(name, value),
  /** Also of a name that only `names` knows. */
  removeItem: (name: string) => open().removeItem(name),
  names: () => Object.keys(open()),
});

/** Until somebody deletes it. */
export const inBrowser = box<In<"localStorage">>(() => localStorage);
/** Until the tab is closed. */
export const inTab = box<In<"sessionStorage">>(() => sessionStorage);

/** `rest` is the value and everything after it. */
export function writeCookie(name: In<"cookie">, rest: string): void {
  document.cookie = `${name}=${rest}`;
}
