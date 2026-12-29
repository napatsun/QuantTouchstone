import { readdirSync } from "node:fs";
import path from "node:path";

/** The address of every file in `public`, such as `/flags/th.svg`. */
export function publicFiles(folder = path.resolve("public")): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => `/${path.relative(folder, file).split(path.sep).join("/")}`)
    .sort();
}
