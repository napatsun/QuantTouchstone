/** Which column of the file is which (spec 07, section 10.1). Only names are compared, never values. */

export const COLUMNS = {
  trades: ["symbol", "side", "entry_time", "exit_time", "quantity", "entry_price", "exit_price", "fees"],
  equity: ["date", "equity", "net_flow"],
} as const;
export type Format = keyof typeof COLUMNS;
export type Column = (typeof COLUMNS)[Format][number];
export const FORMATS: Format[] = ["trades", "equity"];
export const OPTIONAL: Column = "net_flow";
/** The name in the file of each standard name. "" is none. */
export type Mapping = Partial<Record<Column, string>>;

const plain = (name: string) => name.toLowerCase().replace(/[\s_]/g, "");

/** The one column with this name. None if there are several, unless one is written exactly like it. */
function find(header: string[], column: Column): string {
  const same = header.filter((name) => plain(name) === plain(column));
  return same.includes(column) ? column : same.length === 1 ? same[0]! : "";
}

export const matched = (header: string[], format: Format): Mapping =>
  Object.fromEntries(COLUMNS[format].map((column) => [column, find(header, column)]));

/** Null: the names fit both formats or none, so somebody has to say it. */
export function formatOf(header: string[]): Format | null {
  const names = new Set(header.map(plain));
  const fits = FORMATS.filter((format) =>
    COLUMNS[format].every((column) => column === OPTIONAL || names.has(plain(column))),
  );
  return fits.length === 1 ? fits[0]! : null;
}

/** The names of another file, as far as this one has them too. */
export const kept = (header: string[], format: Format, before: Mapping): Mapping => {
  const own = matched(header, format);
  return Object.fromEntries(
    COLUMNS[format].map((column) => {
      const name = before[column] ?? "";
      return [column, own[column] || (header.includes(name) ? name : "")];
    }),
  );
};

/** The API always uses a column with exactly this name, also when nobody chose it. */
export const mustUseFlow = (header: string[]): boolean => header.includes(OPTIONAL);

export type ColumnIssue = "missing" | "same" | "repeated";

export function columnIssues(
  header: string[],
  format: Format,
  mapping: Mapping,
): Partial<Record<Column, ColumnIssue>> {
  const chosen = COLUMNS[format].map((column) => mapping[column] ?? "");
  const found: Partial<Record<Column, ColumnIssue>> = {};
  COLUMNS[format].forEach((column, at) => {
    const name = chosen[at]!;
    if (name === "") {
      if (column !== OPTIONAL || mustUseFlow(header)) {
        found[column] = "missing";
      }
    } else if (header.filter((one) => one === name).length > 1) {
      found[column] = "repeated";
    } else if (chosen.filter((one) => one === name).length > 1) {
      found[column] = "same";
    }
  });
  return found;
}
