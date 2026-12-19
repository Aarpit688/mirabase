/**
 * Cognee: what its migration export writes, in either of its two formats.
 *
 * - Open Memory Protocol (a folder with `manifest.json` carrying `protocol_version` and `memories.jsonl`, or the
 *   inline single JSON file): one text Entry per memory, with its title, body, time and tags. This is also what a
 *   COGX 1.0 bundle (`format="cogx"`, whose manifest carries both `protocol_version` and `cogx_version: "1.0"`)
 *   holds; the graph it adds under `cognee/graph/` is derived and counted. Memories named in `tombstones.jsonl` are
 *   left out, and so are revisions a later one supersedes (`links` with `rel: "supersedes"`: with a `rev`, that
 *   revision of the target; without one, the target as a whole).
 * - COGX 0.x record archive (a folder or ZIP whose `manifest.json` carries `cogx_version` and no
 *   `protocol_version`): `memories.jsonl` become
 *   memories, `episodes.jsonl` conversations, `facts.jsonl` memories (facts no longer true are left out unless
 *   `includeHistory`), `documents.jsonl` text Entries and `memory_blocks.jsonl` files. Entities and raw graph
 *   nodes are derived and counted.
 *
 * Field names follow Cognee's migration module (read 2026-12-19).
 */
import { readBundleJson } from "../files.js";
import { type Bundle, entryBase } from "../inputs.js";
import {
  compact,
  conversation,
  type Fields,
  fileItem,
  finish,
  instant,
  isObject,
  type Plan,
  type PlanItem,
  type PlanMessage,
  SkipLog,
  segment,
  statement,
  strings,
  text,
  textItem,
} from "../plan.js";

export interface CogneeOptions {
  readonly includeHistory?: boolean | undefined;
}

function rows(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** Open Memory Protocol: memories, tombstones and the memories others supersede. */
function planOmp(memories: readonly unknown[], tombstones: readonly unknown[], skipped: SkipLog, items: PlanItem[]): void {
  const pair = (id: string, rev: string) => `${id}\u0000${rev}`;
  const retired = new Set<string>();
  const retiredRevisions = new Set<string>();
  for (const tombstone of rows(tombstones)) {
    const id = text(tombstone.identifier);
    const rev = text(tombstone.rev);
    if (id === undefined) continue;
    if (rev === undefined) retired.add(id);
    else retiredRevisions.add(pair(id, rev));
  }
  // Every revision names the revisions it replaces as `{ rel: "supersedes", target: <its own identifier>, rev }`:
  // that retires those revisions, not the memory. A link without `rev` from another memory retires the target.
  const superseded = new Set<string>();
  const supersededRevisions = new Set<string>();
  for (const memory of rows(memories)) {
    for (const link of rows(memory.links)) {
      if (link.rel !== "supersedes" || typeof link.target !== "string") continue;
      const rev = text(link.rev);
      if (rev !== undefined) supersededRevisions.add(pair(link.target, rev));
      else if (link.target !== text(memory.identifier)) superseded.add(link.target);
    }
  }
  for (const memory of memories) {
    if (!isObject(memory)) {
      skipped.add("not_an_object");
      continue;
    }
    const id = text(memory.identifier);
    const rev = text(memory.rev);
    if (id !== undefined && (retired.has(id) || (rev !== undefined && retiredRevisions.has(pair(id, rev))))) {
      skipped.add("tombstone");
      continue;
    }
    if (id !== undefined && (superseded.has(id) || (rev !== undefined && supersededRevisions.has(pair(id, rev))))) {
      skipped.add("superseded");
      continue;
    }
    const body = text(memory.body);
    if (body === undefined) {
      skipped.add("empty");
      continue;
    }
    const created = instant(memory.created_at);
    items.push(
      textItem("cognee", id, text(memory.title) ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join(""), body, {
        occurredAt: created,
        meta: compact({ source_categories: strings(memory.tags), source_created_at: created, source_updated_at: instant(memory.updated_at), source_kind: "omp_memory" }),
      }),
    );
  }
}

function scopeOf(record: Fields): Fields {
  return isObject(record.scope) ? record.scope : {};
}

/** COGX records of one kind. */
function planCogx(kind: string, records: readonly unknown[], options: CogneeOptions, skipped: SkipLog, items: PlanItem[]): void {
  for (const record of records) {
    if (!isObject(record)) {
      skipped.add("not_an_object");
      continue;
    }
    const id = text(record.external_id);
    const scope = scopeOf(record);
    const owner = text(scope.user_id);
    const created = instant(record.created_at);
    const meta = compact({
      source_categories: [...strings(record.tags), ...strings(record.categories)],
      source_created_at: created,
      source_updated_at: instant(record.updated_at),
      source_session: text(scope.session_id),
      source_agent: text(scope.agent_id),
      source_app: text(record.external_system),
    });
    if (kind === "memory") {
      const body = text(record.content);
      if (body === undefined) skipped.add("empty");
      else items.push(statement("cognee", id, body.trim(), { owner, occurredAt: created, label: "Cognee memory", meta }));
    } else if (kind === "fact") {
      const body = text(record.fact_text);
      if (body === undefined) {
        skipped.add("empty");
        continue;
      }
      const ended = instant(record.invalid_at) ?? instant(record.valid_to);
      const factMeta = { ...meta, ...compact({ source_kind: text(record.predicate) }) };
      if (ended !== undefined) {
        if (options.includeHistory !== true) skipped.add("fact_no_longer_valid");
        else items.push(textItem("cognee", id === undefined ? undefined : `history\u0000${id}`, `Earlier fact (ended ${ended.slice(0, 10)})`, body.trim(), { owner, sourceId: id, occurredAt: instant(record.valid_at) ?? created, meta: factMeta }));
        continue;
      }
      items.push(statement("cognee", id, body.trim(), { owner, occurredAt: instant(record.valid_at) ?? created, label: "Cognee fact", meta: factMeta }));
    } else if (kind === "episode") {
      const messages: PlanMessage[] = [];
      for (const turn of rows(record.turns)) {
        const role = text(turn.role);
        const content = text(turn.content);
        if (role === undefined || content === undefined) {
          skipped.add("no_text");
          continue;
        }
        const timestamp = instant(turn.occurred_at);
        messages.push({ role, content, ...(timestamp === undefined ? {} : { timestamp }) });
      }
      if (id === undefined || messages.length === 0) {
        skipped.add("empty_thread");
        continue;
      }
      items.push(...conversation("cognee", `cognee-${id}`, messages, { owner, title: text(record.title) ?? `Cognee episode ${id}`, meta, occurredAt: created }));
    } else if (kind === "document") {
      const body = text(record.content);
      if (body === undefined) skipped.add("empty");
      else items.push(textItem("cognee", id, text(record.title) ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join(""), body, { owner, occurredAt: created, meta }));
    } else if (kind === "memory_block") {
      const label = text(record.label);
      const value = text(record.value);
      if (label === undefined || value === undefined) skipped.add("empty_block");
      else items.push(fileItem("cognee", `/imports/cognee/${segment(owner ?? "blocks")}/${segment(label)}.md`, value.endsWith("\n") ? value : `${value}\n`, { owner, sourceId: id, meta }));
    } else skipped.add("graph_node");
  }
}

const COGX_FILES: Record<string, string> = {
  "memories.jsonl": "memory",
  "facts.jsonl": "fact",
  "episodes.jsonl": "episode",
  "documents.jsonl": "document",
  "memory_blocks.jsonl": "memory_block",
  "entities.jsonl": "entity",
  "nodes.jsonl": "node",
};

/** A Cognee export folder or archive. */
export function planCogneeFolder(bundle: Bundle, options: CogneeOptions = {}): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const names = bundle.names();
  const manifestName = names.find((name) => entryBase(name) === "manifest.json");
  if (manifestName === undefined) throw new Error(`${bundle.path} has no manifest.json: pass the folder Cognee's export wrote.`);
  const manifest = readBundleJson(bundle, manifestName);
  if (!isObject(manifest)) throw new Error(`${bundle.path}: manifest.json is not an object.`);
  const folder = manifestName.slice(0, manifestName.length - "manifest.json".length);
  const read = (name: string): unknown[] => {
    const value = readBundleJson(bundle, name);
    return Array.isArray(value) ? value : [value];
  };
  // A COGX 1.0 bundle carries protocol_version as well as cogx_version: it is read as Open Memory Protocol.
  if (manifest.protocol_version === undefined && manifest.cogx_version !== undefined) {
    for (const name of names) {
      const kind = COGX_FILES[entryBase(name)];
      if (kind !== undefined) planCogx(kind, read(name), options, skipped, items);
    }
  } else if (manifest.protocol_version !== undefined) {
    const listed = rows(manifest.files);
    const of = (kind: string, fallback: string) => {
      const paths = listed.filter((entry) => entry.kind === kind && typeof entry.path === "string").map((entry) => `${folder}${entry.path as string}`);
      const chosen = paths.length > 0 ? paths : names.includes(`${folder}${fallback}`) ? [`${folder}${fallback}`] : [];
      for (const path of chosen) if (!names.includes(path)) throw new Error(`The manifest lists ${path}, which is not in ${bundle.path}. Export it again; nothing was imported.`);
      return chosen.flatMap(read);
    };
    planOmp(of("memories", "memories.jsonl"), of("tombstones", "tombstones.jsonl"), skipped, items);
    // The graph a COGX 1.0 bundle adds is derived from the memories: counted from the manifest, never imported.
    for (const entry of rows(manifest["cognee.files"])) {
      const path = typeof entry.path === "string" ? `${folder}${entry.path}` : undefined;
      const count = typeof entry.count === "number" && Number.isInteger(entry.count) && entry.count > 0 ? entry.count : path !== undefined && names.includes(path) ? read(path).length : 0;
      skipped.add("cognee_graph", count);
    }
  } else {
    throw new Error(`${bundle.path}: manifest.json names neither protocol_version nor cogx_version.`);
  }
  return finish("cognee", items, skipped, []);
}

/** The inline Open Memory Protocol file. */
export function planCognee(root: unknown, options: CogneeOptions = {}): Plan {
  void options;
  if (!isObject(root)) throw new Error("Not a Cognee export: expected the inline Open Memory Protocol file, or pass the export folder.");
  const manifest = isObject(root.manifest) ? root.manifest : root;
  if (manifest.protocol_version === undefined) throw new Error("Not a Cognee export: the file names no protocol_version. Pass the export folder for a COGX archive.");
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  planOmp(Array.isArray(root.memories) ? root.memories : [], Array.isArray(root.tombstones) ? root.tombstones : [], skipped, items);
  return finish("cognee", items, skipped, []);
}
