/**
 * What an owner who is signed in looks at in this tab. Only `demo` is written down: a tab without a
 * choice shows the data of the owner (spec 11, section 6).
 */

export type Choice = "mine" | "demo";
const NAME = "mode";

let chosen: Choice | undefined;
const listeners = new Set<() => void>();

function read(): Choice {
  try {
    return sessionStorage.getItem(NAME) === "demo" ? "demo" : "mine";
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
        sessionStorage.setItem(NAME, next);
      } else {
        sessionStorage.removeItem(NAME);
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
