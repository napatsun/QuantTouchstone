import { expect, journey } from "./system";

journey(
  "prices are simulated, a closer target has a better chance, and the numbers can be seen as a table",
  [
    ["desktop", "th", "dark"],
    ["phone", "en", "light"],
  ],
  async ({ page, t, isMobile, open, press }) => {
    await open("/lab/monte-carlo");
    /** Of reaching this price on the way, in percent. */
    const chanceOf = async (target: string): Promise<number> => {
      const text = page.getByText(t(isMobile ? "simulation.chance.touch_short" : "simulation.chance.touch", { target }));
      await expect(text).toBeVisible();
      const all = await (isMobile ? text : text.locator("..")).innerText();
      return Number(/([\d.]+)%/.exec(all)?.[1]);
    };
    // The demo starts by itself, with an example of a target.
    const field = page.getByLabel(t("simulation.fields.target"), { exact: true });
    await expect(field).not.toHaveValue("");
    const far = await field.inputValue();
    const first = await chanceOf(far);
    expect(first).toBeGreaterThan(0);

    const close = (Number(far) * 0.93).toFixed(2);
    await field.fill(close);
    await field.press("Enter");
    expect(await chanceOf(close)).toBeGreaterThan(first);

    const numbers = page.getByRole("region", { name: t("simulation.table.caption") });
    await expect(numbers).toBeHidden();
    if (isMobile) {
      await press(page.getByText(t("simulation.table.open"), { exact: true }));
      await expect(numbers).toBeVisible();
      await page.getByLabel(t("simulation.fields.model")).selectOption(t("simulation.models.bootstrap"));
    } else {
      const shape = (name: "bands" | "lines") =>
        page.getByRole("button", { name: `${t("simulation.fields.shape")} ${t(`simulation.shapes.${name}`)}` });
      await press(shape("bands"));
      await press(page.getByRole("menuitemradio", { name: t("simulation.shapes.lines_about") }));
      await expect(page.getByRole("status").filter({ hasText: t("states.loading") })).toHaveCount(0);
      await press(shape("lines"));
      await press(page.getByRole("menuitemradio", { name: t("simulation.shapes.table_about") }));
      await expect(numbers).toBeVisible();
      await press(page.getByRole("radio", { name: t("simulation.models.bootstrap") }));
    }
    // The other method is of the same simulation, and its last day is not the same.
    await expect(page.getByText(t("simulation.tails.bootstrap")).first()).toBeVisible();
    await expect(numbers.getByRole("row")).not.toHaveCount(0);
  },
);
