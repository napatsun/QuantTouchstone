/**
 * The pages of the menu (spec 09, sections 4 and 5). Set `isReady` in the change that adds a page:
 * its link, its tab and the menu of its group follow from it.
 */
export type Page = {
  name: PageName;
  path: string;
  isReady: boolean;
  /** It has no simulated data: only what the visitor brought, like a file of their own trades, or text. */
  hidesDemoStrip?: true;
  /** It shows its own steps where the tabs of the group would be. */
  hasSteps?: true;
  /** What it shows is only in the memory of the page, so another language must not load a new one. */
  keepsMemory?: true;
};
export type Group = { name: GroupName; pages: [Page, ...Page[]] };
export type GroupName = "markets" | "lab" | "portfolio" | "assistant" | "tools";
type PageName =
  | ("markets" | "backtest" | "audit" | "monte_carlo" | "portfolio")
  | ("assistant" | "check" | "status" | "settings" | "privacy");

export const GROUPS: Group[] = [
  { name: "markets", pages: [{ name: "markets", path: "/markets", isReady: true }] },
  {
    name: "lab",
    pages: [
      { name: "backtest", path: "/lab/backtest", isReady: true },
      { name: "audit", path: "/lab/audit", isReady: true },
      { name: "monte_carlo", path: "/lab/monte-carlo", isReady: true, keepsMemory: true },
    ],
  },
  { name: "portfolio", pages: [{ name: "portfolio", path: "/portfolio", isReady: false }] },
  { name: "assistant", pages: [{ name: "assistant", path: "/assistant", isReady: false }] },
  {
    name: "tools",
    pages: [
      { name: "check", path: "/check", isReady: true, hidesDemoStrip: true, hasSteps: true },
      { name: "status", path: "/status", isReady: true },
      { name: "settings", path: "/settings", isReady: true },
    ],
  },
];

export const FOOTER: Page[] = [
  { name: "status", path: "/status", isReady: true },
  { name: "settings", path: "/settings", isReady: true },
  { name: "privacy", path: "/privacy", isReady: true, hidesDemoStrip: true },
];

export const readyPages = (pages: Page[]): Page[] => pages.filter(({ isReady }) => isReady);

/** Where the menu goes: the first page that exists, else the address of the first one to come. */
export const groupPath = ({ pages }: Group): string => (readyPages(pages)[0] ?? pages[0]).path;

export const isUnder = (path: string, page: string): boolean =>
  path === page || path.startsWith(`${page}/`);

export const hidesDemoStrip = (path: string, groups = GROUPS): boolean =>
  [...groups.flatMap(({ pages }) => pages), ...FOOTER].some(
    (page) => page.hidesDemoStrip && isUnder(path, page.path),
  );

export const hasSteps = (path: string): boolean =>
  GROUPS.some(({ pages }) => pages.some((page) => page.hasSteps && isUnder(path, page.path)));

export const keepsMemory = (path: string): boolean =>
  GROUPS.some(({ pages }) => pages.some((page) => page.keepsMemory && isUnder(path, page.path)));

/** The first page has a frame of its own. That of the tools is denser (spec 09, section 4). */
export const frameOf = (path: string): "home" | "tool" => (path === "/" ? "home" : "tool");

export const groupOf = (path: string, groups = GROUPS): Group | undefined =>
  groups.find(({ pages }) => pages.some((page) => isUnder(path, page.path)));
