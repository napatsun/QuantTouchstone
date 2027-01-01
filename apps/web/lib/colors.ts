/** The colors for color blindness (spec 09, section 2). Kept as `colors` in localStorage. */

import { inBrowser } from "./browser-storage";

const NAME = "colors";
const OTHER = "blue-orange";
export type Colors = "normal" | typeof OTHER;

/**
 * Runs before the page is drawn, so that no wrong color is seen. The same on every page: the CSP
 * allows it by its hash. Any other value, or no storage, leaves the normal colors.
 */
export const COLORS_SCRIPT = `try{if(localStorage.getItem("${NAME}")==="${OTHER}")document.documentElement.dataset.colors="${OTHER}"}catch{}`;

const listeners = new Set<() => void>();

function show(colors: Colors): void {
  if (colors === OTHER) {
    document.documentElement.dataset.colors = OTHER;
  } else {
    delete document.documentElement.dataset.colors;
  }
  listeners.forEach((listener) => listener());
}

/** Another tab changed it. */
function onStorage({ key, newValue }: StorageEvent): void {
  if (key === NAME || key === null) {
    show(newValue === OTHER ? OTHER : "normal");
  }
}

export const colors = {
  /** For a page that the browser builds itself, like our 404: there the script does not run. */
  restore(): void {
    try {
      show(inBrowser.getItem(NAME) === OTHER ? OTHER : "normal");
    } catch {
      // The normal colors are already there.
    }
  },
  now: (): Colors => (document.documentElement.dataset.colors === OTHER ? OTHER : "normal"),
  choose(next: Colors): void {
    try {
      if (next === OTHER) {
        inBrowser.setItem(NAME, OTHER);
      } else {
        inBrowser.removeItem(NAME);
      }
    } catch {
      // It lasts until the page is closed.
    }
    show(next);
  },
  subscribe(listener: () => void): () => void {
    if (listeners.size === 0) {
      window.addEventListener("storage", onStorage);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        window.removeEventListener("storage", onStorage);
      }
    };
  },
};
