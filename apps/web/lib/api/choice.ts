/**
 * What an owner who is signed in looks at in this tab. Only `demo` is written down: a tab without a
 * choice shows the data of the owner (spec 11, section 6).
 */

import { inTab } from "../browser-storage";

export type Choice = "mine" | "demo";
const NAME = "mode";

let chosen: Choice | undefined;
const listeners = new Set<() => void>();

function read(): Choice {
  try {
    return inTab.getItem(NAME) === "demo" ? "demo" : "mine";
  } catch {
    return "mine";
  }
}

export const choice = {
  now: (): Choice => (chosen ??= read()),
  choose(next: Choice): void {
    chosen = next;
    try {
      if (next === "demo") {
        inTab.setItem(NAME, next);
      } else {
        inTab.removeItem(NAME);
      }
    } catch {
      // It lasts until the page is closed.
    }
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
