import type { Locator, Page } from "@playwright/test";

import { expect, journey } from "./system";
import { verdictOf } from "./trade-check";

/** One can see where the focus is: it has a frame, and nothing lies over it. */
const seen = (page: Page) =>
  page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => null)));
    const own = document.activeElement;
    if (own === null || own === document.body) {
      return "nothing has the focus";
    }
    const what = `${own.tagName} "${(own.getAttribute("aria-label") ?? own.textContent ?? "").trim().slice(0, 40)}"`;
    const box = own.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      return `${what} has no size`;
    }
    const hasFrame = (one: Element | null): boolean => {
      if (one === null) {
        return false;
      }
      const { outlineStyle, outlineWidth } = getComputedStyle(one);
      return (outlineStyle !== "none" && parseFloat(outlineWidth) >= 2) || hasFrame(one.parentElement);
    };
    if (!own.matches(":focus-visible") || !hasFrame(own)) {
      return `${what} has no frame`;
    }
    const [x, y] = [box.left + box.width / 2, box.top + Math.min(box.height, innerHeight) / 2];
    const top = document.elementFromPoint(x, y);
    return top !== null && (own.contains(top) || top.contains(own)) ? null : `${what} is covered or not on the screen`;
  });

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let presses = 0; presses < 60; presses++) {
    await page.keyboard.press("Tab");
    expect(await seen(page)).toBeNull();
    if (await target.evaluate((one) => one === document.activeElement)) {
      return;
    }
  }
  throw new Error(`the keyboard does not reach ${target}`);
}

journey(
  "the sample file is checked with the keyboard alone",
  [
    ["desktop", "th", "light"],
    ["desktop", "en", "dark"],
  ],
  async ({ page, t, open }) => {
    await open("/check");
    await tabTo(page, page.getByRole("link", { name: t("shell.skip") }));
    await page.keyboard.press("Enter");
    await tabTo(page, page.getByRole("button", { name: t("check.pick.sample") }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: t("check.columns.title") })).toBeVisible();

    await tabTo(page, page.getByLabel(t("check.values.tried")));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("1");
    await tabTo(page, page.getByRole("button", { name: t("check.send.button") }));
    await page.keyboard.press("Enter");
    await expect(verdictOf(page)).toHaveText("Looks like a real edge.");

    // The focus is at the start of the result, not lost: the next one is in it.
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await tabTo(page, page.getByRole("button", { name: t("check.result.method.see") }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: t("check.result.method.title") })).toBeFocused();
  },
);
