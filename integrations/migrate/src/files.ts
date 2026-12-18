/**
 * Reading export files from disk, shared by every source: one JSON document, or JSON Lines (one JSON value per
 * line, as `.jsonl` or `.ndjson`). An error names the file, and the line for JSON Lines, and never quotes what the
 * file holds.
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";

function decode(file: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file));
  } catch (error) {
    if (error instanceof TypeError) throw new Error(`${file}: expected valid UTF-8 JSON.`);
    throw error;
  }
}

export function readJson(file: string): unknown {
  const body = decode(file);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${file}: expected valid UTF-8 JSON.`);
  }
}

/** The values of a JSON Lines file, in order. Blank lines are passed over. */
export function readJsonLines(file: string): unknown[] {
  const values: unknown[] = [];
  decode(file)
    .split("\n")
    .forEach((line, index) => {
      if (line.trim() === "") return;
      try {
        values.push(JSON.parse(line));
      } catch {
        throw new Error(`${file}: line ${String(index + 1)} is not valid JSON. A JSON Lines file has one JSON value per line.`);
      }
    });
  return values;
}

export function isJsonLines(file: string): boolean {
  const extension = extname(file).toLowerCase();
  return extension === ".jsonl" || extension === ".ndjson";
}

/** A `.jsonl` or `.ndjson` file as the array of its lines; any other file as one JSON document. */
export function readExport(file: string): unknown {
  return isJsonLines(file) ? readJsonLines(file) : readJson(file);
}
