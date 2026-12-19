/**
 * Mem0: the list of memories as its API returns it (`get_all`, the v1/v2/v3 list endpoints, or `pull mem0`), and
 * the rows of its vector stores (a Qdrant scroll, pgvector or SQLite rows with a `payload`).
 *
 * Accepted envelopes: a bare array, `{ results }` (with or without `count`/`next` and `relations`), `{ memories }`,
 * `{ items }`, `{ points }` and `{ result: { points } }`. Each memory becomes one Mirabase memory, filed under its
 * user, else `agent:<id>`, `app:<id>` or `run:<id>`, with its categories, dates, agent, app, run and flat metadata
 * carried as provenance.
 *
 * Left out: empty rows, rows that have expired (`expiration_date` in the past) and rows the source marks as replaced
 * (`replaced_by`). Graph `relations` are not imported: Mirabase derives its own from the memories.
 */
import { plural } from "../labels.js";
import { compact, type Fields, finish, instant, isObject, type Meta, type Plan, type PlanItem, SkipLog, statement, strings, text } from "../plan.js";

interface Rows {
  readonly list: unknown[];
  readonly exportJob: boolean;
  readonly paged: boolean;
}

function rowsOf(root: unknown): Rows | undefined {
  if (Array.isArray(root)) return { list: root, exportJob: false, paged: false };
  if (!isObject(root)) return undefined;
  const paged = "count" in root || "next" in root || "page" in root;
  if (isObject(root.result) && Array.isArray(root.result.points)) return { list: root.result.points, exportJob: false, paged: true };
  for (const name of ["results", "memories", "items", "points"]) {
    const value = root[name];
    if (Array.isArray(value)) {
      const exportJob = name === "memories" && value.length > 0 && value.every((row) => isObject(row) && typeof row.content === "string" && row.memory === undefined);
      return { list: value, exportJob, paged };
    }
    // An older envelope nests the list once more.
    if (isObject(value) && Array.isArray(value.results)) return { list: value.results, exportJob: false, paged };
  }
  return undefined;
}

/** A vector-store row (`{ id, payload }`) as an API row: the payload's fields, its `data` as the memory. */
function hoist(row: Fields): Fields {
  if (!isObject(row.payload)) return row;
  const payload = row.payload;
  const metadata: Fields = {};
  const known = new Set([
    "data",
    "memory",
    "user_id",
    "agent_id",
    "app_id",
    "run_id",
    "session_id",
    "actor_id",
    "role",
    "categories",
    "created_at",
    "updated_at",
    "metadata",
    "expiration_date",
    "replaced_by",
    "synthesized",
    "hash",
    "text_lemmatized",
  ]);
  for (const [key, value] of Object.entries(payload)) {
    if (known.has(key) || key.startsWith("embedding")) continue;
    metadata[key] = value;
  }
  const nested = isObject(payload.metadata) ? payload.metadata : {};
  return { ...payload, id: row.id ?? payload.id, memory: payload.memory ?? payload.data, metadata: { ...metadata, ...nested } };
}

function ownerOf(row: Fields): string | undefined {
  const user = text(row.user_id);
  if (user !== undefined) return user;
  const agent = text(row.agent_id);
  if (agent !== undefined) return `agent:${agent}`;
  const app = text(row.app_id);
  if (app !== undefined) return `app:${app}`;
  const run = text(row.run_id) ?? text(row.session_id);
  if (run !== undefined) return `run:${run}`;
  if (isObject(row._entity) && typeof row._entity.id === "string" && typeof row._entity.type === "string") {
    const { type, id } = row._entity;
    return type === "user" ? id : `${type}:${id}`;
  }
  return undefined;
}

function expired(row: Fields, today: string): boolean {
  // Mem0's TypeScript getAll keeps expiration_date in metadata. Its Python get_all promotes it to the row.
  if (!("expiration_date" in row) && isObject(row.metadata)) {
    const nested = text(row.metadata.expiration_date);
    return nested?.length === 10 && nested < today && instant(nested)?.slice(0, 10) === nested;
  }
  const date = text(row.expiration_date);
  return date !== undefined && date.slice(0, 10) < today;
}

const PREFERENCE_CATEGORIES = new Set(["user_preferences", "food", "music", "fashion", "hobbies", "entertainment", "sports", "travel"]);

function memoryKind(categories: readonly string[]): string {
  if (categories.some((category) => PREFERENCE_CATEGORIES.has(category.toLowerCase()) || /prefer|like|dislike|favou?rite/iu.test(category))) return "preference";
  if (categories.some((category) => category.toLowerCase() === "milestones")) return "progress";
  return "decision";
}

function metaKey(key: string): string | undefined {
  const safe = key
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  return safe === "" ? undefined : `mem0_${safe}`.slice(0, 64);
}

function metaOf(row: Fields): Meta {
  const flat: Record<string, string> = {};
  if (isObject(row.metadata)) {
    for (const [key, value] of Object.entries(row.metadata)) {
      if (key === "expiration_date") continue;
      const name = metaKey(key);
      if (name !== undefined && typeof value === "string" && value.trim() !== "" && Buffer.byteLength(value, "utf8") <= 256) flat[name] = value;
    }
  }
  return compact({
    source_agent: text(row.agent_id),
    source_app: text(row.app_id),
    source_session: text(row.run_id) ?? text(row.session_id),
    source_categories: strings(row.categories),
    source_created_at: instant(row.created_at),
    source_updated_at: instant(row.updated_at),
    source_actor: text(row.actor_id),
    source_role: text(row.role),
    ...(row.synthesized === true ? { source_kind: "synthesized" } : {}),
    ...flat,
  });
}

function bodyOf(row: Fields): string | undefined {
  return (
    text(row.memory) ??
    text(row.text) ??
    text(row.content) ??
    text(row.data) ??
    (isObject(row.data) ? text(row.data.memory) : undefined) ??
    (isObject(row.payload) ? text(row.payload.data) : undefined)
  );
}

export interface Mem0Options {
  readonly now?: Date | undefined;
}

export function planMem0(root: unknown, options: Mem0Options = {}): Plan {
  const found = rowsOf(root);
  if (found === undefined) throw new Error("Not a Mem0 memory list: expected an array, or an object with `results`, `memories` or `points`.");
  const today = (options.now ?? new Date()).toISOString().slice(0, 10);
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  let synthesized = 0;
  found.list.forEach((raw, index) => {
    if (!isObject(raw)) return skipped.add("not_an_object");
    const row = hoist(raw);
    const body = bodyOf(row);
    if (body === undefined) return skipped.add("empty");
    if (expired(row, today)) return skipped.add("expired");
    if (text(row.replaced_by) !== undefined) return skipped.add("replaced");
    if (row.synthesized === true) synthesized += 1;
    const id = typeof row.id === "number" ? String(row.id) : text(row.id);
    const categories = strings(row.categories);
    items.push(
      statement("mem0", id, body.trim(), {
        owner: ownerOf(row),
        memoryKind: memoryKind(categories),
        occurredAt: instant(row.created_at),
        label: "Mem0 memory",
        meta: metaOf(row),
        legacyId: `row-${String(index)}`,
      }),
    );
  });
  if (isObject(root) && root.relations !== undefined && root.relations !== null) {
    if (Array.isArray(root.relations)) skipped.add("graph_relation", root.relations.length);
    notes.push("Graph relations in the file were not imported: Mirabase derives its own from the memories.");
  }
  if (found.exportJob) {
    notes.push("This file comes from Mem0's export job, which is written by a model and can be incomplete. `mirabase-migrate pull mem0` reads the full list.");
  }
  if (synthesized > 0) notes.push(`${plural(synthesized, "memory was", "memories were")} synthesized by Mem0 rather than said by the user, and ${synthesized === 1 ? "carries" : "carry"} the provenance key source_kind "synthesized".`);
  if (!found.paged && !found.exportJob && (found.list.length === 20 || found.list.length === 100)) {
    notes.push(`Exactly ${String(found.list.length)} rows: Mem0's get_all returns ${String(found.list.length)} by default. Check the export is complete.`);
  }
  if (isObject(root) && typeof root.count === "number") {
    return { ...finish("mem0", items, skipped, notes), pages: [{ scope: "mem0", what: "memories", total: root.count, rows: found.list.length }] };
  }
  if (isObject(root) && typeof root.next === "string" && root.next !== "") notes.push("The file is one page of a longer list (`next` is set): export the other pages too.");
  // A Qdrant scroll sets next_page_offset while more points remain.
  if (isObject(root) && isObject(root.result) && root.result.next_page_offset !== undefined && root.result.next_page_offset !== null) {
    notes.push("The file is one page of a longer Qdrant scroll (`next_page_offset` is set): scroll again from that offset and pass every page.");
  }
  return finish("mem0", items, skipped, notes);
}
