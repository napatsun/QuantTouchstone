/** The result on the summary page of CI. A test that needed a second attempt is named first. */

import { appendFileSync } from "node:fs";

import type { FullResult, Reporter, Suite, TestCase } from "@playwright/test/reporter";

const LIMITED = "rate limited"; // the same as in system.ts

const nameOf = (test: TestCase): string => test.titlePath().filter(Boolean).join(" › ");

export default class Summary implements Reporter {
  private all: Suite | undefined;
  private readonly began = Date.now();

  onBegin(_config: unknown, suite: Suite): void {
    this.all = suite;
  }

  /** Too many requests is never luck, so a second attempt does not make it good. */
  async onEnd(result: FullResult): Promise<{ status: FullResult["status"] }> {
    const tests = this.all?.allTests() ?? [];
    const of = (outcome: ReturnType<TestCase["outcome"]>) => tests.filter((test) => test.outcome() === outcome);
    const limited = tests.filter((test) =>
      test.results.some(({ annotations }) => annotations.some(({ type }) => type === LIMITED)),
    );
    const list = (title: string, some: TestCase[]) =>
      some.length === 0 ? [] : [`**${title}: ${some.length}**`, "", ...some.map((test) => `- ${nameOf(test)}`), ""];
    const slowest = [...tests]
      .sort((one, other) => secondsOf(other) - secondsOf(one))
      .slice(0, 5)
      .map((test) => `${nameOf(test)} ${secondsOf(test).toFixed(1)} s`);
    const lines = [
      "### End-to-end tests",
      "",
      ...list("PASSED ONLY WHEN TRIED AGAIN", of("flaky")),
      ...list("TOO MANY REQUESTS (429)", limited),
      ...list("Failed", of("unexpected")),
      "| Tests | Passed at once | Tried again | Failed | Time |",
      "|---|---|---|---|---|",
      `| ${tests.length} | ${of("expected").length} | ${of("flaky").length} | ${of("unexpected").length} | ${((Date.now() - this.began) / 1000).toFixed(0)} s |`,
      "",
      `Slowest: ${slowest.join(", ")}`,
      "",
    ].join("\n");
    console.log(`\n${lines}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines}\n`);
    }
    return { status: limited.length > 0 ? "failed" : result.status };
  }
}

const secondsOf = (test: TestCase): number => test.results.reduce((all, { duration }) => all + duration, 0) / 1000;
