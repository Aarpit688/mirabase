/**
 * Reading export files from disk, shared by every source: one JSON document, or JSON Lines (one JSON value per
 * line, as `.jsonl` or `.ndjson`). An error names the file, and the line for JSON Lines, and never quotes what the
 * file holds. A large JSON array is read one element at a time, so its size is not bounded by the longest string
 * Node.js can hold.
 */
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";

/** Files larger than this are read element by element. */
export const LARGE_FILE_BYTES = 64 * 1024 * 1024;

const decoder = () => new TextDecoder("utf-8", { fatal: true });

function decode(file: string, bytes: Uint8Array): string {
  try {
    return decoder().decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) throw new Error(`${file}: expected valid UTF-8 JSON.`);
    throw error;
  }
}

function tooLarge(file: string, error: unknown): Error {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (error instanceof RangeError || code === "ERR_STRING_TOO_LONG") {
    return new Error(`${file} is too large to read as one JSON document; convert it to JSON Lines.`);
  }
  return error instanceof Error ? error : new Error(String(error));
}

function skipBom(buffer: Uint8Array): number {
  return buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0;
}

function isSpace(byte: number | undefined): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

/**
 * The elements of a top-level JSON array, parsed one at a time from the bytes. When the document is not an array,
 * yields the whole document once. Throws on malformed input, without quoting it.
 */
export function* splitTopLevelArray(buffer: Uint8Array): Generator<unknown> {
  let at = skipBom(buffer);
  while (isSpace(buffer[at])) at += 1;
  if (buffer[at] !== 0x5b) {
    yield JSON.parse(decoder().decode(buffer.subarray(at)));
    return;
  }
  at += 1;
  const text = decoder();
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  let expectValue = true;
  for (; at < buffer.length; at += 1) {
    const byte = buffer[at] as number;
    if (inString) {
      if (escaped) escaped = false;
      else if (byte === 0x5c) escaped = true;
      else if (byte === 0x22) inString = false;
      continue;
    }
    if (start === -1) {
      if (isSpace(byte)) continue;
      if (byte === 0x5d && depth === 0) {
        // The closing bracket: only space may follow.
        for (let rest = at + 1; rest < buffer.length; rest += 1) if (!isSpace(buffer[rest])) throw new SyntaxError("Unexpected data after the JSON array.");
        return;
      }
      if (byte === 0x2c && !expectValue) {
        expectValue = true;
        continue;
      }
      if (!expectValue) throw new SyntaxError("Expected a comma between array elements.");
      start = at;
      expectValue = false;
    }
    if (byte === 0x22) inString = true;
    else if (byte === 0x7b || byte === 0x5b) depth += 1;
    else if (byte === 0x7d || byte === 0x5d) {
      if (depth === 0) {
        // The end of the array right after a scalar element.
        yield JSON.parse(text.decode(buffer.subarray(start, at)));
        start = -1;
        at -= 1;
        continue;
      }
      depth -= 1;
      if (depth === 0) {
        yield JSON.parse(text.decode(buffer.subarray(start, at + 1)));
        start = -1;
      }
    } else if (byte === 0x2c && depth === 0) {
      yield JSON.parse(text.decode(buffer.subarray(start, at)));
      start = -1;
      expectValue = true;
    }
  }
  throw new SyntaxError("The JSON array is not closed.");
}

export function readJson(file: string): unknown {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    throw tooLarge(file, error);
  }
  return parseJsonBytes(file, bytes);
}

/** One JSON document from bytes; a large one is split if it is an array. */
export function parseJsonBytes(file: string, bytes: Uint8Array): unknown {
  if (bytes.length > LARGE_FILE_BYTES) {
    try {
      const values = [...splitTopLevelArray(bytes)];
      let first = skipBom(bytes);
      while (isSpace(bytes[first])) first += 1;
      return bytes[first] === 0x5b ? values : values[0];
    } catch (error) {
      if (error instanceof TypeError) throw new Error(`${file}: expected valid UTF-8 JSON.`);
      if (error instanceof SyntaxError) throw new Error(`${file}: expected valid UTF-8 JSON.`);
      throw tooLarge(file, error);
    }
  }
  const body = decode(file, bytes);
  try {
    return JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`${file}: expected valid UTF-8 JSON.`);
    throw tooLarge(file, error);
  }
}

/** The values of a JSON Lines file, in order, read line by line from its bytes. Blank lines are passed over. */
export function readJsonLines(file: string): unknown[] {
  return parseJsonLinesBytes(file, readFileSync(file));
}

export function parseJsonLinesBytes(file: string, bytes: Uint8Array): unknown[] {
  const values: unknown[] = [];
  const text = decoder();
  let start = skipBom(bytes);
  let line = 0;
  while (start <= bytes.length) {
    let end = bytes.indexOf(0x0a, start);
    if (end === -1) end = bytes.length;
    line += 1;
    const slice = bytes.subarray(start, end);
    let body: string;
    try {
      body = text.decode(slice);
    } catch {
      throw new Error(`${file}: expected valid UTF-8 JSON.`);
    }
    if (body.trim() !== "") {
      try {
        values.push(JSON.parse(body));
      } catch {
        throw new Error(`${file}: line ${String(line)} is not valid JSON. A JSON Lines file has one JSON value per line.`);
      }
    }
    start = end + 1;
  }
  return values;
}

export function isJsonLines(file: string): boolean {
  const extension = extname(file).toLowerCase();
  return extension === ".jsonl" || extension === ".ndjson";
}

/** A `.jsonl` or `.ndjson` file as the array of its lines; any other file as one JSON document. */
export function readExport(file: string): unknown {
  if (!statSync(file).isFile()) throw new Error(`${file} is not a file.`);
  return isJsonLines(file) ? readJsonLines(file) : readJson(file);
}

/** Bytes as one JSON document or JSON Lines, by the name they came under. */
export function parseExportBytes(name: string, bytes: Uint8Array): unknown {
  return isJsonLines(name) ? parseJsonLinesBytes(name, bytes) : parseJsonBytes(name, bytes);
}

/** A JSON (or JSON Lines) entry of a folder or archive, parsed; errors name the bundle and the entry. */
export function readBundleJson(bundle: { readonly path: string; read(name: string, maxBytes?: number): Uint8Array }, name: string): unknown {
  const where = `${bundle.path}: ${name}`;
  return parseExportBytes(where, bundle.read(name));
}
