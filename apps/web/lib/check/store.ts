/**
 * The work on /check: the file, what was typed and the result. It is only in the memory of the page
 * (spec 11, section 6): nothing of it goes to a storage of the browser, an address or the console.
 * It outlives a visit to another page of the site and a change of the language, but not a reload.
 */

import { onSignOut } from "../login/signed-out";
import { api, type Api, unwrap } from "../api/client";
import { Problem } from "../api/problem";
import type { components } from "../api/schema";
import {
  type Column,
  columnIssues,
  COLUMNS,
  type Format,
  formatOf,
  kept,
  type Mapping,
  matched,
} from "./columns";
import { MAX_BYTES, type Preview, readPreview, type Unreadable } from "./csv";
import { bpsOf, capitalOf, type Field, triedOf, type Values } from "./values";

export type Result = components["schemas"]["TradeCheck"];
export type Step = 1 | 2 | 3;
export type FileProblem = Unreadable | "FILE_TOO_LARGE" | "NOT_READ" | "ONE_FILE" | "SAMPLE";
export type CsvProblem = { code: string; row: number | null; column: string | null };
export type Sending =
  | { state: "idle" | "busy" }
  /** The file is wrong, and `count` is the number of all problems. */
  | { state: "invalid"; problems: CsvProblem[]; count: number }
  | { state: "problem"; problem: Problem; as: Sender };
/** As whom a file is sent. It changes nothing in the result, only whether the API takes it. */
export type Sender = "demo" | "mine";

export type Chosen = Preview & { name: string; bytes: ArrayBuffer; isSample: boolean };
export type Work = {
  step: Step;
  file: Chosen | null;
  fileProblem: FileProblem | null;
  isReading: boolean;
  format: Format | null;
  /** The names did not say it, so the page asks. */
  asksFormat: boolean;
  mapping: Mapping;
  /** Those of the sample never get into the fields of an own file. */
  own: Values;
  sample: Values;
  sending: Sending;
  result: Result | null;
};

const EMPTY: Values = { capital: "", tried: "", cost: "0" };
const SAMPLE: Values = { capital: "10,000", tried: "5", cost: "0" };
const START: Work = {
  step: 1,
  file: null,
  fileProblem: null,
  isReading: false,
  format: null,
  asksFormat: false,
  mapping: {},
  own: EMPTY,
  sample: SAMPLE,
  sending: { state: "idle" },
  result: null,
};

export const valuesOf = ({ file, own, sample }: Work): Values => (file?.isSample ? sample : own);
/** The last step that can be opened. */
export const lastStep = ({ file, result }: Work): Step => (file === null ? 1 : result === null ? 2 : 3);

export type Blocker = { field: Column | Field | "format"; issue: string };

/** What is missing before the file can be sent, in the order of the page. */
export function blockers(work: Work): Blocker[] {
  const { file, format, mapping } = work;
  if (file === null) {
    return [];
  }
  if (format === null) {
    return [{ field: "format", issue: "format" }];
  }
  const issues = columnIssues(file.header, format, mapping);
  const values = valuesOf(work);
  const found: Blocker[] = COLUMNS[format].flatMap((column) =>
    issues[column] === undefined ? [] : [{ field: column, issue: issues[column] }],
  );
  const check = (field: Field, isGood: boolean) => {
    if (!isGood) {
      found.push({ field, issue: values[field].trim() === "" ? `${field}_empty` : `${field}_wrong` });
    }
  };
  if (format === "trades") {
    check("capital", capitalOf(values.capital) !== null);
  }
  check("tried", triedOf(values.tried) !== null);
  if (format === "trades") {
    check("cost", bpsOf(values.cost) !== null);
  }
  return found;
}

/** The fields of spec 05, section 4.4. The name of the file stays here. */
export function formOf(work: Work): FormData {
  const { file, format, mapping } = work;
  const values = valuesOf(work);
  const form = new FormData();
  form.set("file", new Blob([file!.bytes], { type: "text/csv" }), "file.csv");
  form.set("format", format!);
  const names = COLUMNS[format!].filter((column) => (mapping[column] ?? "") !== "");
  form.set("columns", JSON.stringify(Object.fromEntries(names.map((column) => [column, mapping[column]]))));
  form.set("n_tried", triedOf(values.tried)!);
  if (format === "trades") {
    form.set("initial_capital", capitalOf(values.capital)!);
    form.set("extra_cost_bps", bpsOf(values.cost)!);
  }
  return form;
}

const post = (client: Api, form: FormData, signal: AbortSignal) =>
  unwrap(
    client.POST("/api/v1/tradecheck", {
      body: form as never,
      bodySerializer: (body: unknown) => body as FormData,
      signal,
    }),
  );

function invalidOf({ code, details }: Problem): Sending | null {
  if (code !== "CSV_INVALID" || !Array.isArray(details.problems)) {
    return null;
  }
  const problems = details.problems as CsvProblem[];
  return { state: "invalid", problems, count: Number(details.count ?? problems.length) };
}

export function createWork() {
  let work = START;
  let reading = 0;
  let sent: AbortController | null = null;
  const listeners = new Set<() => void>();

  function set(change: Partial<Work>): void {
    work = { ...work, ...change };
    listeners.forEach((listener) => listener());
  }
  /** Every change ends what is on its way, so an answer always belongs to what one sees. */
  function change(next: Partial<Work>): void {
    sent?.abort();
    sent = null;
    set({ sending: { state: "idle" }, result: null, ...next });
  }

  /** Returns whether the file can be looked at. The one before stays if it cannot. */
  async function read(size: number, name: string, bytes: () => Promise<ArrayBuffer>, isSample: boolean) {
    const turn = ++reading;
    change({ fileProblem: null, isReading: true, step: work.step === 3 ? 2 : work.step });
    const refuse = (fileProblem: FileProblem) => {
      if (turn === reading) {
        set({ fileProblem, isReading: false });
      }
      return false;
    };
    if (size > MAX_BYTES) {
      return refuse("FILE_TOO_LARGE");
    }
    let content: ArrayBuffer;
    try {
      content = await bytes();
    } catch {
      return refuse(isSample ? "SAMPLE" : "NOT_READ");
    }
    if (turn !== reading) {
      return false; // another file was chosen since then
    }
    const preview = readPreview(content);
    if (typeof preview === "string") {
      return refuse(preview);
    }
    const found = formatOf(preview.header);
    const isSameKind = work.file !== null && work.file.isSample === isSample;
    const format = found ?? (isSameKind ? work.format : null);
    change({
      file: { ...preview, name, bytes: content, isSample },
      isReading: false,
      format,
      asksFormat: found === null,
      mapping: format === null ? {} : kept(preview.header, format, isSameKind ? work.mapping : {}),
      ...(isSample ? { sample: SAMPLE } : {}),
    });
    return true;
  }

  return {
    now: (): Work => work,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show: (step: Step) => set({ step: Math.min(step, lastStep(work)) as Step }),
    choose(files: ArrayLike<File>): Promise<boolean> {
      const [file] = Array.from(files);
      if (file === undefined || files.length !== 1) {
        if (files.length > 1) {
          set({ fileProblem: "ONE_FILE" });
        }
        return Promise.resolve(false);
      }
      return read(file.size, file.name, () => file.arrayBuffer(), false);
    },
    chooseSample(format: Format): Promise<boolean> {
      const name = `${format}.csv`;
      const load = async () => {
        const answer = await fetch(`/samples/${name}`);
        if (!answer.ok) {
          throw new Error("no sample");
        }
        return answer.arrayBuffer();
      };
      return read(0, name, load, true);
    },
    setFormat(format: Format): void {
      change({ format, mapping: work.file === null ? {} : matched(work.file.header, format) });
    },
    setColumn: (column: Column, name: string) =>
      change({ mapping: { ...work.mapping, [column]: name } }),
    setValue(field: Field, text: string): void {
      const values = { ...valuesOf(work), [field]: text };
      change(work.file?.isSample ? { sample: values } : { own: values });
    },
    /** Never sent again by itself. Nothing is stored, so whoever is here may do that. */
    async send(as: Sender): Promise<boolean> {
      if (work.file === null || work.sending.state === "busy" || blockers(work).length > 0) {
        return false;
      }
      const own = new AbortController();
      sent = own;
      set({ sending: { state: "busy" }, result: null });
      try {
        const { data } = await post(api[as], formOf(work), own.signal);
        if (sent !== own) {
          return false;
        }
        set({ sending: { state: "idle" }, result: data });
        return true;
      } catch (error) {
        if (sent === own) {
          // Anything else ended it on the way, like a login that was checked again.
          const problem = error instanceof Problem ? error : new Problem("unsure");
          set({ sending: invalidOf(problem) ?? { state: "problem", problem, as } });
        }
        return false;
      }
    },
    /** Forgets the file, the result and what was typed. */
    clear(): void {
      reading++;
      change(START);
    },
  };
}

export const work = createWork();
onSignOut(work.clear);
