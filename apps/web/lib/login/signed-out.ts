/** Somebody signed out, here or in another tab. What they brought into the page must go too. */

const listeners = new Set<() => void>();

export function onSignOut(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const tellSignOut = (): void => listeners.forEach((listener) => listener());
