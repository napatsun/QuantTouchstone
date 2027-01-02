import type { Locator, Page } from "@playwright/test";

import { expect, type Given, journey } from "./system";

/** What is shown of the stock that was chosen. Its option says the same to a screen reader. */
async function expectDetails(page: Page, chosen: Locator): Promise<void> {
  const details = page.locator("[data-reading]");
  await expect(chosen).toHaveAttribute("aria-selected", "true");
  const parts = ((await chosen.getAttribute("aria-label")) ?? "").split(/, |(?<=^DM\d+) /);
  expect(parts[0]).toMatch(/^DM\d+$/);
  expect(parts.length).toBeGreaterThanOrEqual(5); // with the change, the name, the group and the price
  for (const part of parts) {
    await expect(details).toContainText(part);
  }
}

async function expectSortedTable({ page, t, isMobile, press }: Pick<Given, "page" | "t" | "isMobile" | "press">) {
  await page.getByLabel(t("markets.view"), { exact: true }).selectOption(t("markets.views.table"));
  const table = page.getByRole("table", { name: t("markets.table.caption") });
  const head = (name: "symbol" | "change") =>
    table.getByRole("columnheader", { name: t(`markets.table.columns.${name}`), exact: true });
  const symbols = async () =>
    (await table.getByRole("rowheader").allInnerTexts()).map((text) => text.trim().split(/\s/)[0]!);
  const changes = async () =>
    (await table.getByRole("row").locator(`td:nth-of-type(${isMobile ? 1 : 4})`).allInnerTexts())
      .map((text) => /([+−]?)([\d.]+)%/.exec(text))
      .filter((found) => found !== null)
      .map(([, sign, size]) => (sign === "−" ? -1 : 1) * Number(size));

  await press(head("symbol").getByRole("button"));
  await expect(head("symbol")).toHaveAttribute("aria-sort", "ascending");
  const first = await symbols();
  expect(first.length).toBeGreaterThan(50);
  expect(first).toEqual([...first].sort());
  await press(head("symbol").getByRole("button"));
  await expect(head("symbol")).toHaveAttribute("aria-sort", "descending");
  expect(await symbols()).toEqual([...first].reverse());

  await press(head("change").getByRole("button"));
  await expect(head("change")).toHaveAttribute("aria-sort", "descending");
  const sizes = await changes();
  expect(sizes.length).toBeGreaterThan(50);
  expect(sizes).toEqual([...sizes].sort((one, next) => next - one));
}

const mapOf = ({ page, t }: Pick<Given, "page" | "t">) => page.getByRole("listbox", { name: t("markets.map.about") });

journey("a cell of the map is chosen with the mouse, and the table is sorted", [["desktop", "th", "light"]],
  async ({ page, t, isMobile, open, press }) => {
    await open("/markets");
    const cell = mapOf({ page, t }).getByRole("option").nth(3);
    await cell.hover();
    await expectDetails(page, cell);
    await expectSortedTable({ page, t, isMobile, press });
  },
);

journey("a cell of the map is chosen with a finger, and the table is sorted", [["phone", "th", "dark"]],
  async ({ page, t, isMobile, open, press }) => {
    await open("/markets");
    const cell = page.getByRole("region", { name: t("markets.map.label") }).getByRole("option").nth(3);
    await press(cell);
    await expectDetails(page, cell);
    await expectSortedTable({ page, t, isMobile, press });
  },
);

journey("a cell of the map is chosen with the keyboard, and the table is sorted", [["desktop", "en", "dark"]],
  async ({ page, t, isMobile, open }) => {
    await open("/markets");
    const map = mapOf({ page, t });
    await expect(map).toBeVisible();
    await page.getByLabel(t("markets.view"), { exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(map).toBeFocused();
    const chosen = map.locator("[aria-selected=true]");
    for (const key of ["ArrowRight", "ArrowRight", "ArrowDown"]) {
      const before = await map.getAttribute("aria-activedescendant");
      await page.keyboard.press(key);
      await expect(map).not.toHaveAttribute("aria-activedescendant", before ?? "none");
      await expectDetails(page, chosen);
    }
    await page.keyboard.press("Escape");
    await expect(chosen).toHaveCount(0);
    const press = async (target: Locator) => {
      await target.focus();
      await page.keyboard.press("Enter");
    };
    await expectSortedTable({ page, t, isMobile, press });
  },
);
