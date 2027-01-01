/** The `X-Demo-Session` of this browser (spec 05, section 1; spec 11, section 6). */

import { inBrowser } from "../browser-storage";

const NAME = "X-Demo-Session";
const DAY = 24 * 60 * 60 * 1000; // as long as the API keeps the work of a demo
const FORM = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) (\d+)$/;

let memory = ""; // for a browser that stores nothing

function read(): string {
  try {
    return inBrowser.getItem(NAME) ?? memory;
  } catch {
    return memory;
  }
}

/** For a day from now. Call it after the demo made a job or a family. */
export function keepDemoSession(id: string): void {
  memory = `${id} ${Date.now() + DAY}`;
  try {
    inBrowser.setItem(NAME, memory);
  } catch {
    // It lasts until the page is closed.
  }
}

export function demoSession(): string {
  const [, id, until] = FORM.exec(read()) ?? [];
  if (id !== undefined && Number(until) > Date.now()) {
    return id;
  }
  const made = crypto.randomUUID();
  keepDemoSession(made);
  return made;
}
