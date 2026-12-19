/**
 * Supermemory: saved list responses. `{ memories: [...] }` rows that are the latest version, not forgotten and not
 * past `forgetAfter` become memories (static ones are preferences; inferred ones carry `source_kind: "inferred"`).
 * `{ documents: [...] }` rows with content become text Entries. Chunks are left out. The owner is the row's
 * `namespace`, else its first container tag. Times are read from `system` (v5) or the row (v3), and flat string
 * `metadata` is carried as `supermemory_<key>`.
 *
 * The deprecated v3 `POST /v3/documents/list` names its list of documents `memories`: rows with a title, type or
 * status and no `memory` field are read as documents.
 */
import { compact, type Fields, finish, instant, isObject, type Meta, type Plan, type PlanItem, SkipLog, statement, strings, text, textItem } from "../plan.js";

/** Flat string metadata as `supermemory_<key>` provenance. */
function flatMeta(row: Fields): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObject(row.metadata)) return out;
  for (const [key, value] of Object.entries(row.metadata)) {
    const name = key.toLowerCase().replace(/[^a-z0-9_.-]+/gu, "_").replace(/^_+|_+$/gu, "");
    const flat = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
    if (name !== "" && flat !== undefined && flat.trim() !== "") out[`supermemory_${name}`.slice(0, 64)] = flat;
  }
  return out;
}

function timesOf(row: Fields): { created: string | undefined; updated: string | undefined } {
  const system = isObject(row.system) ? row.system : {};
  return { created: instant(system.createdAt) ?? instant(row.createdAt), updated: instant(system.updatedAt) ?? instant(row.updatedAt) };
}

/** A v3 document listed under `memories`: it has document fields and no `memory`. */
function isDocumentRow(row: Fields): boolean {
  return row.memory === undefined && (typeof row.title === "string" || typeof row.type === "string" || typeof row.status === "string");
}

function ownerOf(row: Fields, root: Fields): string | undefined {
  return text(row.namespace) ?? strings(row.containerTags)[0] ?? text(root.namespace) ?? strings(root.containerTags)[0];
}

export function planSupermemory(root: unknown, options: { now?: Date | undefined } = {}): Plan {
  if (!isObject(root) && !Array.isArray(root)) throw new Error("Not a Supermemory response: expected `{ memories }` or `{ documents }`.");
  const holder: Fields = Array.isArray(root) ? { memories: root } : root;
  if (!Array.isArray(holder.memories) && !Array.isArray(holder.documents) && !Array.isArray(holder.chunks)) {
    throw new Error("Not a Supermemory response: expected `{ memories }` or `{ documents }`.");
  }
  const now = (options.now ?? new Date()).toISOString();
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  const documents: unknown[] = [...(Array.isArray(holder.documents) ? holder.documents : [])];
  for (const row of Array.isArray(holder.memories) ? holder.memories : []) {
    if (!isObject(row)) {
      skipped.add("not_an_object");
      continue;
    }
    if (isDocumentRow(row)) {
      documents.push(row);
      continue;
    }
    const body = text(row.memory) ?? text(row.content);
    if (body === undefined) {
      skipped.add("empty");
      continue;
    }
    if (row.isLatest === false) {
      skipped.add("not_latest");
      continue;
    }
    if (row.isForgotten === true) {
      skipped.add("forgotten");
      continue;
    }
    const forgetAfter = instant(row.forgetAfter);
    if (forgetAfter !== undefined && forgetAfter < now) {
      skipped.add("expired");
      continue;
    }
    const { created, updated } = timesOf(row);
    const meta: Meta = compact({
      ...flatMeta(row),
      source_kind: row.isInference === true ? "inferred" : row.isStatic === true ? "static" : undefined,
      source_created_at: created,
      source_updated_at: updated,
      source_categories: strings(row.containerTags),
      source_version: typeof row.version === "number" ? String(row.version) : undefined,
    });
    items.push(
      statement("supermemory", text(row.id), body.trim(), {
        owner: ownerOf(row, holder),
        memoryKind: row.isStatic === true ? "preference" : "decision",
        occurredAt: created,
        label: "Supermemory memory",
        meta,
      }),
    );
  }
  let withoutContent = 0;
  for (const row of documents) {
    if (!isObject(row)) {
      skipped.add("not_an_object");
      continue;
    }
    const body = text(row.content);
    if (body === undefined) {
      skipped.add("document_without_text");
      withoutContent += 1;
      continue;
    }
    const { created, updated } = timesOf(row);
    const summary = text(row.summary);
    items.push(
      textItem("supermemory", text(row.id) ?? text(row.customId), text(row.title) ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join(""), body, {
        owner: ownerOf(row, holder),
        occurredAt: created,
        meta: compact({
          ...flatMeta(row),
          source_url: text(row.url),
          source_kind: text(row.type),
          source_summary: summary !== undefined && Buffer.byteLength(summary, "utf8") <= 256 ? summary : undefined,
          source_created_at: created,
          source_updated_at: updated,
          source_categories: strings(row.containerTags),
        }),
      }),
    );
  }
  if (withoutContent > 0) notes.push("Some documents were listed without their content: list them again with content included (v5: `\"include\": {\"content\": true}`, v3: `\"includeContent\": true`).");
  if (Array.isArray(holder.chunks)) skipped.add("chunk", holder.chunks.length);
  const pagination = isObject(holder.pagination) ? holder.pagination : undefined;
  const nextCursor = typeof pagination?.nextCursor === "string" && pagination.nextCursor !== "";
  if (nextCursor || pagination?.hasMore === true || (typeof pagination?.currentPage === "number" && typeof pagination.totalPages === "number" && pagination.currentPage < pagination.totalPages)) {
    notes.push("The file is one page of a longer list (its `pagination` says there is more): export the other pages too.");
  }
  return finish("supermemory", items, skipped, notes);
}
