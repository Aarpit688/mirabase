/**
 * What the user named on the command line: files, folders and ZIP archives. A folder or an archive is read as a
 * bundle of named entries; nothing is extracted to disk and only the entries a reader asks for are opened.
 */
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

import { ZIP_LIMITS, ZipArchive, type ZipLimits } from "./zip.js";

export interface Input {
  readonly path: string;
  readonly kind: "file" | "dir" | "zip";
}

/** True when the bytes start like a ZIP archive. */
export function looksLikeZip(firstBytes: Uint8Array): boolean {
  return firstBytes.length >= 4 && firstBytes[0] === 0x50 && firstBytes[1] === 0x4b && (firstBytes[2] === 0x03 || firstBytes[2] === 0x05) && (firstBytes[3] === 0x04 || firstBytes[3] === 0x06);
}

export function startsLikeZip(file: string): boolean {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    return looksLikeZip(head.subarray(0, readSync(fd, head, 0, 4, 0)));
  } finally {
    closeSync(fd);
  }
}

function globPattern(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, "\\$&").replaceAll("*", "[^/\\\\]*").replaceAll("?", "[^/\\\\]");
  return new RegExp(`^${escaped}$`, "u");
}

/**
 * The inputs a list of paths names. A path with `*` that does not exist is matched against its folder's listing,
 * because Windows shells do not expand patterns.
 */
export function expandInputs(paths: readonly string[]): Input[] {
  const inputs: Input[] = [];
  for (const path of paths) {
    let matches = [path];
    if (!existsSync(path) && (path.includes("*") || path.includes("?"))) {
      const folder = dirname(path);
      const pattern = globPattern(basename(path));
      const names = existsSync(folder) && statSync(folder).isDirectory() ? readdirSync(folder).filter((name) => pattern.test(name)).sort() : [];
      if (names.length === 0) throw new Error(`${path}: no file matches.`);
      matches = names.map((name) => (folder === "." && !path.startsWith(`.${sep}`) && !path.startsWith("./") ? name : join(folder, name)));
    }
    for (const match of matches) {
      if (!existsSync(match)) throw new Error(`${match}: no such file.`);
      const stat = statSync(match);
      if (stat.isDirectory()) inputs.push({ path: match, kind: "dir" });
      else if (stat.isFile()) inputs.push({ path: match, kind: stat.size >= 4 && startsLikeZip(match) ? "zip" : "file" });
      else throw new Error(`${match}: not a file or folder.`);
    }
  }
  return inputs;
}

/** A folder or an archive: named entries, read on request. */
export interface Bundle {
  /** The folder's or archive's name, without extension. */
  readonly name: string;
  readonly path: string;
  /** Relative entry names with `/` between folders, sorted. */
  names(): string[];
  size(name: string): number | undefined;
  read(name: string, maxBytes?: number): Buffer;
  close(): void;
  /** Dot-folders the bundle passed over without listing what is in them (a folder opened with `openFolderSkippingHidden`), relative, with `/` between folders. */
  hiddenFolders?(): string[];
}

const MAX_FOLDER_ENTRIES = 250_000;
/** Per file read from a folder, unless a reader asks for more. */
const MAX_FOLDER_FILE_BYTES = 1024 * 1024 * 1024;

/**
 * The outermost dot-folder an entry sits in (`notes/.trash/a/b.md` and `notes/./.trash/c.md` → `notes/.trash`), or
 * undefined. Plain `.` and `..` segments (such as `./a.md` in a zip) are not hidden folders.
 */
export function hiddenFolderOf(name: string): string | undefined {
  const parts = name.split("/");
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index] as string;
    if (part === "" || part === "." || part === "..") continue;
    if (part.startsWith(".")) return parts.slice(0, index + 1).filter((segment) => segment !== "" && segment !== ".").join("/");
  }
  return undefined;
}

/** A folder on disk. `.git` and `node_modules` folders and symbolic links are passed over. */
export function openFolder(path: string): Bundle {
  return folderBundle(path, false);
}

/**
 * A folder on disk, as {@link openFolder} opens it, except that every other dot-folder (`.obsidian/`, `.trash/`, …) is
 * passed over too, without being read: {@link Bundle.hiddenFolders} names them. Kept apart from `openFolder` so that
 * its one-argument form (`paths.map(openFolder)`) stays as it was.
 */
export function openFolderSkippingHidden(path: string): Bundle {
  return folderBundle(path, true);
}

function folderBundle(path: string, skipHidden: boolean): Bundle {
  const names: string[] = [];
  const hidden: string[] = [];
  const sizes = new Map<string, number>();
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(folder, entry.name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (skipHidden && entry.name.startsWith(".")) hidden.push(relative(path, full).split(sep).join("/"));
        else walk(full);
      } else if (stat.isFile()) {
        const name = relative(path, full).split(sep).join("/");
        names.push(name);
        sizes.set(name, stat.size);
        if (names.length > MAX_FOLDER_ENTRIES) throw new Error(`${path} holds more than ${String(MAX_FOLDER_ENTRIES)} files.`);
      }
    }
  };
  walk(path);
  names.sort();
  hidden.sort();
  return {
    name: basename(resolve(path)),
    path,
    names: () => [...names],
    hiddenFolders: () => [...hidden],
    size: (name) => sizes.get(name),
    read: (name, maxBytes = MAX_FOLDER_FILE_BYTES) => {
      const size = sizes.get(name);
      if (size === undefined) throw new Error(`${path} has no file ${name}.`);
      if (size > maxBytes) throw new Error(`${join(path, name)} is ${String(size)} bytes, over the limit of ${String(maxBytes)}.`);
      return readFileSync(join(path, ...name.split("/")));
    },
    close: () => undefined,
  };
}

/** A ZIP archive on disk. */
export function openArchive(path: string, limits: ZipLimits = ZIP_LIMITS): Bundle {
  const archive = ZipArchive.open(path, limits);
  const names = archive.names().sort();
  return {
    name: basename(path, extname(path)),
    path,
    names: () => [...names],
    size: (name) => archive.sizeOf(name),
    read: (name, maxBytes) => archive.read(name, maxBytes),
    close: () => archive.close(),
  };
}

export function openBundle(input: Input): Bundle {
  if (input.kind === "dir") return openFolder(input.path);
  if (input.kind === "zip") return openArchive(input.path);
  throw new Error(`${input.path} is a file, not a folder or archive.`);
}

/** Bundle entries as UTF-8 text, or undefined when they are not. */
export function textOf(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** One file as a bundle of one entry, named after its parent folder so separate single-file imports of common names (such as `CLAUDE.md`) do not collide. */
export function fileBundle(path: string): Bundle {
  const name = basename(path);
  const parent = basename(dirname(resolve(path)));
  const size = statSync(path).size;
  return {
    name: parent === "" ? basename(path, extname(path)) : parent,
    path,
    names: () => [name],
    size: (entry) => (entry === name ? size : undefined),
    read: (entry) => {
      if (entry !== name) throw new Error(`${path} has no entry ${entry}.`);
      return readFileSync(path);
    },
    close: () => undefined,
  };
}

/** The base name of an entry (`a/b/conversations.json` → `conversations.json`). */
export function entryBase(name: string): string {
  const slash = name.lastIndexOf("/");
  return slash === -1 ? name : name.slice(slash + 1);
}
