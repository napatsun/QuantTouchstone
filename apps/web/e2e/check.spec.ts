import { expect, journey } from "./system";
import { check, chooseFile, csv, openSample, tradesFile, verdictOf } from "./trade-check";

const ROWS: Parameters<typeof journey>[1] = [
  ["desktop", "th", "light"],
  ["phone", "en", "dark"],
];
const LUCK = "Could be luck.";

journey("the number of tries changes the verdict, and the result survives another language, not a reload", ROWS,
  async ({ page, t, other, language, open, press }) => {
    const step = { page, t, press };
    await open("/check");
    await openSample(step);
    await expect(page.getByLabel(t("check.values.tried"))).toHaveValue("5");
    await check(step, 5);
    await expect(verdictOf(page)).toHaveText(LUCK);

    // Back with the button of the browser. What was typed is still there.
    await page.goBack();
    await expect(page.getByLabel(t("check.values.tried"))).toHaveValue("5");
    await expect(page.getByLabel(t("check.values.capital"))).toHaveValue("10,000");
    await check(step, 1);
    await expect(verdictOf(page)).not.toHaveText(LUCK);
    await expect(verdictOf(page)).toHaveText("Looks like a real edge.");

    const names = { th: "ไทย", en: "English" };
    const next = language === "th" ? "en" : "th";
    await press(page.getByRole("button", { name: t("shell.language", { name: names[language] }) }));
    await press(page.getByRole("menuitemradio", { name: names[next] }));
    await expect(page).toHaveURL(new RegExp(`/${next}/check$`));
    await expect(page.getByText(other("tradecheck.verdicts.EVIDENCE_FOUND.meaning"))).toBeVisible();
    await expect(verdictOf(page)).toHaveText("Looks like a real edge.");

    // As the page Privacy says.
    await page.reload();
    await expect(page.getByRole("button", { name: other("check.pick.sample") })).toBeVisible();
    await expect(verdictOf(page)).toHaveCount(0);
  },
);

journey("a file without the right columns cannot be sent", ROWS, async ({ page, t, open, press }) => {
  await open("/check");
  await chooseFile({ page, t, press }, csv("wrong.csv", ["fruit,color", "apple,red", "banana,yellow"]));
  await expect(page.getByRole("heading", { name: t("check.columns.title") })).toBeVisible();
  // Its columns say nothing, so the page asks what it is.
  await press(page.getByRole("radio", { name: t("check.formats.trades") }));
  const send = page.getByRole("button", { name: t("check.send.button") });
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText(t("check.columns.issues.missing")).first()).toBeVisible();
  await expect(verdictOf(page)).toHaveCount(0);
});

journey("a file with too few trades gets no verdict about luck", ROWS, async ({ page, t, open, press }) => {
  await open("/check");
  const step = { page, t, press };
  await chooseFile(step, tradesFile(6));
  await page.getByLabel(t("check.values.capital")).fill("10,000");
  await check(step, 1);
  await expect(verdictOf(page)).toHaveText("Not enough data");
  await expect(page.getByText(t("tradecheck.verdicts.INCONCLUSIVE.meaning")).first()).toBeVisible();
});

journey("a file with the value of the account gets a result", ROWS, async ({ page, t, open, press }) => {
  await open("/check");
  await press(page.getByRole("button", { name: t("check.pick.kinds.try") }));
  await expect(page.getByRole("heading", { name: t("check.columns.title") })).toBeVisible();
  await check({ page, t, press }, 1);
  await expect(page.getByText(t("check.result.costs.not_enough_data")).first()).toBeVisible();
});
