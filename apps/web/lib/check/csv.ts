/**
 * The header and the first row of a CSV file, only to show them. The API reads the file itself, and
 * only its answer counts (spec 07, section 10.1). A record is a row, as in the API: an empty line is
 * no data, and the header is the first line.
 */

export const MAX_BYTES = 2_000_000;

export type Preview = {
  header: string[];
  /** Empty if there is only a header. */
  first: string[];
  /** Without the header and the empty lines. */
  rows: number;
};
export type Unreadable = "FILE_EMPTY" | "NOT_UTF8";

/** Calls `onRecord` for every record. An empty line has no cells. */
function eachRecord(text: string, onRecord: (cells: string[]) => void): void {
  let cells: string[] = [];
  let cell = "";
  let isQuoted = false;
  let isStart = true; // of a cell: only there a quotation mark opens it
  const endCell = () => {
    cells.push(cell);
    cell = "";
    isStart = true;
  };
  const endRecord = () => {
    if (cells.length > 0 || cell !== "" || !isStart) {
      endCell();
    }
    onRecord(cells);
    cells = [];
  };
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]!;
    if (isQuoted) {
      if (letter !== '"') {
        cell += letter;
      } else if (text[at + 1] === '"') {
        cell += '"';
        at++;
      } else {
        isQuoted = false;
      }
    } else if (letter === '"' && isStart) {
      isQuoted = true;
      isStart = false;
    } else if (letter === ",") {
      endCell();
    } else if (letter === "\n" || letter === "\r") {
      if (letter === "\r" && text[at + 1] === "\n") {
        at++;
      }
      endRecord();
    } else {
      cell += letter;
      isStart = false;
    }
  }
  if (cells.length > 0 || cell !== "" || !isStart) {
    endRecord();
  }
}

export function readPreview(bytes: ArrayBuffer): Preview | Unreadable {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); // without the BOM
  } catch {
    return "NOT_UTF8";
  }
  if (text.trim() === "") {
    return "FILE_EMPTY";
  }
  const found: Preview = { header: [], first: [], rows: 0 };
  let isHeader = true;
  eachRecord(text, (cells) => {
    if (isHeader) {
      found.header = cells.map((cell) => cell.trim());
      isHeader = false;
    } else if (cells.length > 0) {
      found.rows++;
      if (found.rows === 1) {
        found.first = cells.map((cell) => cell.trim());
      }
    }
  });
  return found;
}
