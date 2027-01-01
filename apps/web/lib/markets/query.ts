/** What the page shows is in its address, so that another language or a link keeps it. */

export const PERIODS = ["1d", "1w", "1m", "ytd"] as const;
export type Period = (typeof PERIODS)[number];
/** `groups` is a view of its own only on a phone. Elsewhere the groups are next to the map. */
export const VIEWS = ["map", "table", "groups"] as const;
export type View = (typeof VIEWS)[number];
export type Query = { period: Period; view: View };
const FIRST: Query = { period: "1d", view: "map" };

const known = <T extends string>(all: readonly T[], value: string | null, first: T): T =>
  all.find((one) => one === value) ?? first;

/** Anything that is not known is the first choice. */
export function readQuery(search: string): Query {
  const asked = new URLSearchParams(search);
  return {
    period: known(PERIODS, asked.get("period"), FIRST.period),
    view: known(VIEWS, asked.get("view"), FIRST.view),
  };
}

/** With everything else that is in `search`. A first choice is left out. */
export function writeQuery(search: string, changes: Partial<Query>): string {
  const next = new URLSearchParams(search);
  for (const [name, value] of Object.entries({ ...readQuery(search), ...changes })) {
    if (value === FIRST[name as keyof Query]) {
      next.delete(name);
    } else {
      next.set(name, value);
    }
  }
  const text = next.toString();
  return text === "" ? "" : `?${text}`;
}
