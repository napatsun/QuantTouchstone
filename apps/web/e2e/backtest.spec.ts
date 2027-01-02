import { audit, newGroup, pressRun } from "./lab";
import { expect, type Given, journey } from "./system";

const GATES = [
  "G1_DATA",
  "G2_LOOK_AHEAD",
  "G3_DSR",
  "G5_PERMUTATION",
  "G6_WALK_FORWARD",
  "G7_COST_STRESS",
  "G8_SENSITIVITY",
] as const;

/** Each of the seven says how it ended, and what did not pass says why. */
async function expectGates({ page, t, isMobile, press }: Pick<Given, "page" | "t" | "isMobile" | "press">): Promise<void> {
  let open = 0;
  if (isMobile) {
    const rows = page.getByRole("main").locator("details");
    const shut = ["fail", "skipped"] as const;
    for (const row of await rows.all()) {
      await press(row.locator("summary"));
      const text = await row.locator("summary").innerText();
      if (shut.some((status) => text.includes(t(`report.status.${status}`)))) {
        open += 1;
        await expect(row.getByRole("paragraph")).toHaveCount(3); // what, what it means, what it needs
      }
    }
    for (const gate of GATES) {
      await expect(rows.getByText(t(`report.names.${gate}`)).first()).toBeVisible();
    }
  } else {
    const table = page.getByRole("table").filter({ hasText: t("report.gates.threshold") });
    await expect(table.getByRole("row")).toHaveCount(1 + GATES.length);
    await press(page.getByRole("button", { name: t("report.see_method") }));
    const method = page.getByRole("region", { name: t("report.method.title") });
    for (const gate of GATES) {
      const name = t(`report.names.${gate}`);
      const row = table.getByRole("row").filter({ hasText: name });
      await expect(row).toHaveCount(1);
      const text = await row.innerText();
      if (!text.includes(t("report.status.pass"))) {
        open += 1;
        const reason = method.getByText(name).first().locator("..");
        await expect(reason.getByRole("definition")).toHaveCount(3);
      }
    }
  }
  expect(open, "the gates that did not pass").toBeGreaterThan(0);
}

journey(
  "a hypothesis is run and audited, and another variant is counted, also when the page is loaded again",
  [
    ["desktop", "en", "dark"],
    ["phone", "th", "light"],
  ],
  async ({ page, t, isMobile, open, press }) => {
    const given = { page, t, isMobile, press };
    await open("/lab/backtest");
    await newGroup(given);
    await audit(given);
    await expectGates(given);

    await open("/lab/backtest");
    const runs = (number: number) => page.getByText(t("backtest.table.title", { runs: number }), { exact: true }).first();
    const says = (text: string) => page.getByText(text, { exact: true }).first();
    await expect(runs(1)).toBeVisible();
    await expect(says(t("backtest.count.none"))).toBeVisible();

    const slow = page.getByLabel(t("backtest.strategies.sma_cross.params.slow"), { exact: true });
    const old = Number(await slow.inputValue());
    await slow.fill(String(old + 37));
    await expect(says(t("backtest.count.one", { number: 2 }))).toBeVisible();

    // While it runs the page is loaded again. It goes on with the same job, and sends no other one.
    let sent = 0;
    page.on("request", (request) => {
      sent += request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/backtests" ? 1 : 0;
    });
    await pressRun(given, "only");
    await expect(page.getByRole("button", { name: t("backtest.run.cancel"), exact: true })).toBeVisible();
    await page.reload();
    await expect(runs(2)).toBeVisible();
    await expect(page.getByText(t("backtest.table.new")).first()).toBeVisible();
    expect(sent).toBe(1);

    // The fields start with the latest run that had ended when the page came, so either of the two.
    await slow.fill(String(old + 37));
    await expect(says(t("backtest.count.none"))).toBeVisible();
    await slow.fill(String(old + 74));
    await expect(says(t("backtest.count.one", { number: 3 }))).toBeVisible();
  },
);
