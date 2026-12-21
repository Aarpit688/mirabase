/**
 * Claude Code: what a developer has already written down for it, as files in a Space that every agent can read.
 *
 * Two folders are named on the command line, and each is recognised by what it holds:
 *
 * - The project folder: `CLAUDE.md` and `.claude/CLAUDE.md` (or `AGENTS.md`, which Claude Code reads only when there is
 *   no `CLAUDE.md`), `CLAUDE.local.md`, and the rules in `.claude/rules/**.md`.
 * - The auto-memory folder (`~/.claude/projects/<project>/memory/`): the `MEMORY.md` index and one file per memory.
 *
 * Every file becomes a file at `/imports/claude-code/<project>/<relative path>`, unchanged (front matter included):
 * `CLAUDE.md`, `rules/testing.md`, `memory/MEMORY.md`, `memory/user_role.md`. The project is the project folder's name,
 * or `--name`. `.claude/CLAUDE.md` and `CLAUDE.md` take the same path, so a project that has both is refused.
 *
 * Only these known paths are opened: the project folder is never walked, so a large repository costs nothing, and
 * `settings.json`, credentials and session transcripts (`*.jsonl`) are counted and never read. `@path` imports are not
 * followed: they are listed in a note, so that the user can add those files on purpose.
 *
 * Symbolic links are followed only when they stay inside the folder that was named, and only to a Markdown file. A link
 * that leaves the folder, goes nowhere or points to something else is counted under "Left out", and never read.
 */
import { type Dirent, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { Input } from "../inputs.js";
import { textOf } from "../inputs.js";
import { plural } from "../labels.js";
import { fileItem, finish, type Plan, type PlanItem, safePath, SkipLog, segment } from "../plan.js";
import { checkBlockPaths } from "../run.js";

/** Why a run that names only a memory folder cannot go on: it is named `memory`, and its parent carries the project as an encoded path. */
export const MEMORY_FOLDER_NEEDS_NAME = "A memory folder does not name its project. Add --name <project>, or name the project folder as well.";

const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** Rules and memory folders are small; this stops a folder named by mistake from being read to the end. */
const MAX_FOLDER_ENTRIES = 5_000;
const IMPORTS_SHOWN = 5;
const COLLISION_REMEDY = "Claude Code reads both, but Mirabase can keep only one file at that path. Move or rename one of them, then run the command again.";

type Kind = "instructions" | "local_instructions" | "rule" | "memory_file";

interface Wanted {
  /** The file on disk. */
  readonly file: string;
  /** Where it goes below the project's folder in Mirabase: `CLAUDE.md`, `rules/testing.md`, `memory/MEMORY.md`. */
  readonly relative: string;
  /** Where it is in the folder that was named, for messages: `.claude/CLAUDE.md`. */
  readonly source: string;
  readonly kind: Kind;
}

/** What a path is, after following links that stay inside the folder that was named. */
type Located =
  | { readonly kind: "file" | "dir"; readonly real: string }
  | { readonly kind: "missing" | "other" | "outside" | "broken" };

interface Context {
  /** The real path of the folder that was named: nothing outside it is read. */
  readonly boundary: string;
  readonly skipped: SkipLog;
}

/** Whether `real` is `boundary` or below it; both are real paths. */
function inside(boundary: string, real: string): boolean {
  const path = relative(boundary, real);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/** Resolves every link on the way to `path`, and says whether the result is a file or a folder inside `boundary`. */
function locate(path: string, boundary: string): Located {
  try {
    lstatSync(path);
  } catch {
    return { kind: "missing" };
  }
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    return { kind: "broken" };
  }
  if (!inside(boundary, real)) return { kind: "outside" };
  try {
    const stat = statSync(real);
    return stat.isFile() ? { kind: "file", real } : stat.isDirectory() ? { kind: "dir", real } : { kind: "other" };
  } catch {
    return { kind: "broken" };
  }
}

/** Counts a path that a link kept from being read. */
function refused(found: Located, skipped: SkipLog): void {
  if (found.kind === "outside") skipped.add("link_outside");
  else if (found.kind === "broken") skipped.add("link_broken");
}

/** Whether anything, a link included, is at the path. */
function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The size of a regular file; undefined for anything else and for what is not there. */
function regularSize(path: string): number | undefined {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? stat.size : undefined;
  } catch {
    return undefined;
  }
}

function entriesOf(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

interface Listed {
  /** Its name below the folder, as it is written there: `a/b.md`. */
  readonly name: string;
  /** The file to read: the same file, or what a link inside the folder points to. */
  readonly real: string;
}

/**
 * Every file below a real folder, sorted by name. Links are followed only when they stay inside the boundary: the others
 * are counted, a link to a folder already listed is counted (it would list the same files twice), and `.git` is passed over.
 */
function filesBelow(start: string, ctx: Context): Listed[] {
  const listed: Listed[] = [];
  const seen = new Set<string>([start]);
  const visit = (folder: string, prefix: string): void => {
    for (const entry of entriesOf(folder)) {
      if (entry.name === ".git") continue;
      const path = join(folder, entry.name);
      const name = `${prefix}${entry.name}`;
      let found: Located = { kind: "other" };
      if (entry.isSymbolicLink()) found = locate(path, ctx.boundary);
      else if (entry.isDirectory()) found = { kind: "dir", real: path };
      else if (entry.isFile()) found = { kind: "file", real: path };
      if (found.kind === "dir") {
        // A link to a folder above the one being read would read everything below it, the project included.
        if (found.real !== start && inside(found.real, start)) ctx.skipped.add("link_parent");
        else if (seen.has(found.real)) ctx.skipped.add("link_repeated");
        else {
          seen.add(found.real);
          visit(found.real, `${name}/`);
        }
      } else if (found.kind === "file") {
        listed.push({ name, real: found.real });
        if (listed.length > MAX_FOLDER_ENTRIES) throw new Error(`${start} holds more than ${String(MAX_FOLDER_ENTRIES)} files: it does not look like a Claude Code rules or memory folder.`);
      } else refused(found, ctx.skipped);
    }
  };
  visit(start, "");
  return listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const isMarkdown = (name: string) => name.toLowerCase().endsWith(".md");
const isTranscript = (name: string) => name.toLowerCase().endsWith(".jsonl");
/** Files of `.claude` that hold settings or an account: counted, never opened. */
const isSettings = (name: string) => /^(?:settings[^/]*\.json|\.?credentials[^/]*)$/iu.test(name);

/** What marks a folder as a project: its own instructions, or a `.claude` folder. */
const PROJECT_MARKERS = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", ".claude"];

/**
 * Whether a named folder is the auto-memory folder and not the project: it has a `MEMORY.md` (or is named `memory`) and
 * none of the project's own files. A repository that has a `MEMORY.md` at its root is still a project.
 */
export function isMemoryFolder(path: string): boolean {
  if (PROJECT_MARKERS.some((name) => present(join(path, name)))) return false;
  return present(join(path, "MEMORY.md")) || basename(resolve(path)) === "memory";
}

/** A file at a known path, if it can be read: a Markdown file that is in the folder, or reached by a link that stays in it. */
function known(ctx: Context, path: string, source: string, relativePath: string, kind: Kind): Wanted | undefined {
  const found = locate(path, ctx.boundary);
  if (found.kind === "file") {
    if (isMarkdown(basename(found.real))) return { file: found.real, relative: relativePath, source, kind };
    ctx.skipped.add("not_markdown");
    return undefined;
  }
  refused(found, ctx.skipped);
  return undefined;
}

/** The files of a project folder, found by their place in it. Nothing else of the project is looked at. */
function projectFiles(root: string, ctx: Context): Wanted[] {
  const { skipped } = ctx;
  const found: Wanted[] = [];
  const add = (path: string, source: string, relativePath: string, kind: Kind): void => {
    const wanted = known(ctx, path, source, relativePath, kind);
    if (wanted !== undefined) found.push(wanted);
  };
  // `.claude` is resolved once: a link that leaves the folder, or goes nowhere, is counted once.
  const claude = locate(join(root, ".claude"), ctx.boundary);
  refused(claude, skipped);
  // A `.claude` that is the project folder itself (a link to it) would make the whole project its contents.
  if (claude.kind === "dir" && claude.real === ctx.boundary) skipped.add("link_parent");
  const config = claude.kind === "dir" && claude.real !== ctx.boundary ? claude.real : undefined;

  const instructions = [
    { path: join(root, "CLAUDE.md"), source: "CLAUDE.md" },
    ...(config === undefined ? [] : [{ path: join(config, "CLAUDE.md"), source: ".claude/CLAUDE.md" }]),
  ].filter((candidate) => present(candidate.path));
  for (const candidate of instructions) add(candidate.path, candidate.source, "CLAUDE.md", "instructions");
  if (present(join(root, "AGENTS.md"))) {
    if (instructions.length === 0) add(join(root, "AGENTS.md"), "AGENTS.md", "AGENTS.md", "instructions");
    else skipped.add("agents_not_read");
  }
  if (present(join(root, "CLAUDE.local.md"))) add(join(root, "CLAUDE.local.md"), "CLAUDE.local.md", "CLAUDE.local.md", "local_instructions");

  if (config !== undefined) {
    const rules = locate(join(config, "rules"), ctx.boundary);
    if (rules.kind === "dir" && inside(rules.real, config)) {
      // `.claude/rules` is a link to `.claude` or to a folder above it, the project folder included: it would walk the project.
      skipped.add("link_parent");
    } else if (rules.kind === "dir") {
      for (const { name, real } of filesBelow(rules.real, ctx)) {
        if (isMarkdown(name) && isMarkdown(basename(real))) found.push({ file: real, relative: `rules/${name}`, source: `.claude/rules/${name}`, kind: "rule" });
        else skipped.add("not_markdown");
      }
    } else refused(rules, skipped);
    // What else is in .claude is counted, one entry each, and never opened.
    for (const entry of entriesOf(config)) {
      if (entry.name === "CLAUDE.md" || entry.name === "rules") continue;
      skipped.add(isSettings(entry.name) ? "settings_file" : "other_claude_files");
    }
  }
  // Session transcripts sit next to the memory folder; they are counted if the folder named is the one that holds them.
  for (const entry of entriesOf(root)) if (entry.isFile() && isTranscript(entry.name)) skipped.add("session_transcript");
  return found;
}

/** The files of the auto-memory folder: its Markdown files, under `memory/`. */
function memoryFiles(ctx: Context): Wanted[] {
  const found: Wanted[] = [];
  for (const { name, real } of filesBelow(ctx.boundary, ctx)) {
    if (isMarkdown(name) && isMarkdown(basename(real))) found.push({ file: real, relative: `memory/${name}`, source: `memory/${name}`, kind: "memory_file" });
    else ctx.skipped.add(isTranscript(name) ? "session_transcript" : "not_markdown");
  }
  return found;
}

/** The `@path` imports of a file, outside code. Claude Code expands them when it loads the file; they are only listed here. */
export function importsOf(body: string): string[] {
  const found = new Set<string>();
  let fence: string | undefined;
  for (const line of body.split(/\r?\n/u)) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (mark !== undefined) {
      const kind = mark.charAt(0);
      if (fence === undefined) fence = kind;
      else if (fence === kind) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    for (const match of line.replace(/`[^`]*`/gu, "").matchAll(/(?<![\w@])@([^\s@`"'<>()[\]{}]+)/gu)) {
      const path = (match[1] ?? "").replace(/[.,;:!?]+$/u, "");
      if (path !== "") found.add(`@${path}`);
    }
  }
  return [...found];
}

function countNote(items: readonly PlanItem[]): string {
  const count = (...kinds: string[]) => items.filter((item) => item.type === "file" && kinds.includes(String(item.meta?.source_kind))).length;
  const parts = [plural(count("instructions", "local_instructions"), "instruction file", "instruction files"), plural(count("rule"), "rule", "rules"), plural(count("memory_file"), "memory file", "memory files")];
  return `Found ${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}.`;
}

interface Folder {
  readonly path: string;
  readonly memory: boolean;
}

function readFolder(folder: Folder, project: string): { items: PlanItem[]; skipped: SkipLog; notes: string[] } {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  const base = `/imports/claude-code/${segment(project)}`;
  const ctx: Context = { boundary: realpathSync(folder.path), skipped };
  for (const wanted of folder.memory ? memoryFiles(ctx) : projectFiles(ctx.boundary, ctx)) {
    const size = regularSize(wanted.file);
    if (size === undefined) continue;
    if (size > MAX_FILE_BYTES) {
      skipped.add("too_large");
      continue;
    }
    const body = textOf(readFileSync(wanted.file));
    if (body === undefined) {
      skipped.add("not_text");
      continue;
    }
    if (body.trim() === "") {
      skipped.add("empty");
      continue;
    }
    items.push(fileItem("claude-code", `${base}/${safePath(wanted.relative)}`, body, { sourceId: wanted.source, meta: { source_kind: wanted.kind } }));
    const imports = importsOf(body);
    if (imports.length > 0) {
      const shown = imports.slice(0, IMPORTS_SHOWN).join(", ");
      notes.push(`${wanted.source} has ${plural(imports.length, "@ import", "@ imports")} (${shown}${imports.length > IMPORTS_SHOWN ? ", ..." : ""}). Imports are not followed: add those files to the import on purpose.`);
    }
  }
  // Each source file keeps a path of its own: the run stops here, before anything is sent.
  checkBlockPaths(items, { strict: true, remedy: COLLISION_REMEDY });
  return { items, skipped, notes };
}

/**
 * The plans of the folders named on the command line: at most one project folder and one memory folder. The project's
 * name is `name`, or the project folder's own name; a memory folder alone needs `name`.
 */
export function planClaudeCodeInputs(inputs: readonly Input[], options: { readonly name?: string | undefined } = {}): Plan[] {
  for (const input of inputs) {
    if (input.kind !== "dir") throw new Error(`${input.path} is not a folder. Name the project folder and the memory folder (~/.claude/projects/<project>/memory).`);
  }
  const folders: Folder[] = inputs.map((input) => ({ path: input.path, memory: isMemoryFolder(input.path) }));
  const projects = folders.filter((folder) => !folder.memory);
  const memories = folders.filter((folder) => folder.memory);
  if (projects.length > 1 || memories.length > 1) throw new Error("Name one project folder and one memory folder, at most.");
  const named = options.name?.trim();
  const project = named !== undefined && named !== "" ? named : projects[0] !== undefined ? basename(resolve(projects[0].path)) : undefined;
  if (project === undefined) throw new Error(MEMORY_FOLDER_NEEDS_NAME);

  const plans = folders.map((folder) => {
    const read = readFolder(folder, project);
    return finish("claude-code", read.items, read.skipped, read.notes);
  });
  const items = plans.flatMap((plan) => plan.items);
  if (items.length === 0) {
    const links = plans.flatMap((plan) => plan.skipped).filter((entry) => entry.reason.startsWith("link_")).reduce((total, entry) => total + entry.count, 0);
    const why = links === 0 ? "" : ` ${plural(links, "symbolic link was", "symbolic links were")} left out: a link is followed only to a Markdown file inside the folder.`;
    throw new Error(`${inputs.map((input) => input.path).join(" and ")} ${inputs.length === 1 ? "holds" : "hold"} no CLAUDE.md, AGENTS.md, rules or memory files.${why}`);
  }
  const [first, ...rest] = plans;
  return [{ ...(first as Plan), notes: [countNote(items), ...(first as Plan).notes] }, ...rest];
}
