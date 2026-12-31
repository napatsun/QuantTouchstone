/**
 * The steps in the history of the browser. An entry has the number of its step and nothing else, and
 * the address stays the same (spec 11, section 6).
 *
 * Going back from one step to another is no navigation, so the router of Next.js does not hear of it.
 * It would open the language that the page had then.
 */

import { withoutLanguage } from "../../i18n/languages";
import { type Step, work } from "./store";

type State = { check?: unknown } | null;
const stepOf = (state: State): Step | null =>
  state?.check === 1 || state?.check === 2 || state?.check === 3 ? state.check : null;

let isOpen = false;
let onPop: (event: PopStateEvent) => void = () => undefined;
// The listeners of this event run in the order in which they came. The menu of every page brings this
// file along, so it is here before the router starts to listen.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => onPop(event));
}
/** The step before the page was taken away to come back in another language. */
let moved: Step | null = null;

const mark = (step: Step) => window.history.replaceState({ ...window.history.state, check: step }, "");
// With the state of the router in it, Next.js leaves the entry alone.
const push = (step: Step) => window.history.pushState({ ...window.history.state, check: step }, "");

/** Opens a step that can be opened. */
export function goTo(step: Step): void {
  const before = work.now().step;
  work.show(step);
  const now = work.now().step;
  if (isOpen && now !== before) {
    push(now);
  }
}

/** Forgets the work. An older entry with a later step opens the first one then. */
export function startAgain(): void {
  work.clear();
  if (isOpen) {
    mark(1);
  }
}

/** The same work follows in another language. */
export const willMove = (): void => {
  if (isOpen) {
    moved = work.now().step;
  }
};

/** Call it when the page opens. Returns how to stop. */
export function openHistory(): () => void {
  isOpen = true;
  const router: object = window.history.state ?? {};
  const address = window.location.pathname + window.location.search;
  const known = stepOf(window.history.state as State);
  if (moved !== null) {
    mark(moved);
    if (work.now().step > moved) {
      push(work.now().step);
    }
    moved = null;
  } else if (known !== null) {
    work.show(known);
    mark(work.now().step);
  } else {
    // Back from the result goes to the columns, also after a visit to another page.
    const { step } = work.now();
    mark(1);
    for (let one = 2; one <= step; one++) {
      push(one as Step);
    }
  }

  onPop = (event) => {
    const step = stepOf(event.state as State);
    if (step === null || withoutLanguage(window.location.pathname) !== withoutLanguage(address.split("?")[0]!)) {
      return; // another page
    }
    event.stopImmediatePropagation();
    work.show(step);
    window.history.replaceState({ ...router, check: work.now().step }, "", address);
  };
  return () => {
    isOpen = false;
    onPop = () => undefined;
  };
}
