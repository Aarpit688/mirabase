/**
 * Hindsight: a version 1 transfer archive (the ZIP its document or bank export produces), pages saved from its
 * memory list API (`{ items, total, limit, offset }`), and documents saved from its document API.
 *
 * An archive keeps the text each document was retained from. By default every document becomes one text Entry
 * with that text, and Mirabase extracts its own knowledge and memories from it, each tied to the sentence it came
 * from. With `facts: true` the facts Hindsight extracted are imported as memories instead and the documents are
 * left out, so the same evidence is not stored twice. Everything is filed under the bank it came from.
 *
 * Before anything is planned the manifest is checked against the archive: schema version, document count and fact
 * count. A page set must hold every row its `total` promises. Only `manifest.json` and `documents/*.json` are
 * read. Bank configuration, directives, webhooks, mental models, pages, observations, operation queues,
 * attachments and history are counted from the manifest and the entry names and reported as left out; none of it
 * is opened, and nothing in an archive is ever run.
 *
 * Shapes follow Hindsight's transfer schema and OpenAPI document at commit 0f6f5c64 (read 2026-12-18).
 */
import { type Fields, instant, isObject, keyOf, type Plan, type PlanItem, SkipLog, statement, text, unique } from "../plan.js";
import { ZIP_LIMITS, ZipArchive, type ZipLimits } from "../zip.js";

export const HINDSIGHT_SCHEMA_VERSION = 1;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const DOCUMENT_ENTRY = /^documents\/[^/]+\.json$/u;

/** What is taken from a transfer archive: its manifest, its documents and the names of its other entries. */
export interface HindsightArchive {
  readonly manifest: unknown;
  readonly documents: readonly unknown[];
  /** Names of every entry in the archive, to count what is left out. Nothing but the two above is opened. */
  readonly entries?: readonly string[];
}

export interface HindsightOptions {
  /** Import the facts Hindsight extracted as memories, instead of the original documents. */
  readonly facts?: boolean | undefined;
  /** The bank that memory list pages came from: the list itself does not say. */
  readonly bank?: string | undefined;
  /** False to read one page of a list on its own, without requiring the other pages. Default true. */
  readonly requireCompleteList?: boolean | undefined;
}

function parseEntry(archive: ZipArchive, name: string, maxBytes?: number): unknown {
  const bytes = archive.read(name, maxBytes);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`${name} in the archive is not valid UTF-8 JSON.`);
  }
}

/** True when the file starts like a ZIP archive. */
export function looksLikeZip(firstBytes: Uint8Array): boolean {
  return firstBytes.length >= 4 && firstBytes[0] === 0x50 && firstBytes[1] === 0x4b && (firstBytes[2] === 0x03 || firstBytes[2] === 0x05) && (firstBytes[3] === 0x04 || firstBytes[3] === 0x06);
}

/** Opens a transfer archive on disk and reads its manifest and documents, within the limits. Nothing is extracted. */
export function readHindsightArchive(path: string, limits: ZipLimits = ZIP_LIMITS): HindsightArchive {
  const archive = ZipArchive.open(path, limits);
  try {
    if (!archive.has("manifest.json")) {
      throw new Error("Not a Hindsight transfer archive: manifest.json is missing. Pass the .zip that Hindsight's document or bank export produced.");
    }
    const manifest = parseEntry(archive, "manifest.json", MAX_MANIFEST_BYTES);
    const entries = archive.names();
    const documents = entries
      .filter((name) => DOCUMENT_ENTRY.test(name))
      .sort()
      .map((name) => parseEntry(archive, name));
    return { manifest, documents, entries };
  } finally {
    archive.close();
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

function isArchive(root: unknown): root is Fields & HindsightArchive {
  return isObject(root) && isObject(root.manifest) && Array.isArray(root.documents);
}

function isListPage(root: unknown): root is Fields & { items: unknown[] } {
  return isObject(root) && Array.isArray(root.items) && typeof root.total === "number";
}

function isDocument(root: unknown): root is Fields {
  return isObject(root) && typeof root.id === "string" && "original_text" in root;
}

function originalOf(document: Fields): { body: string; fromChunks: boolean } | undefined {
  const original = text(document.original_text);
  if (original !== undefined) return { body: original, fromChunks: false };
  if (!Array.isArray(document.chunks)) return undefined;
  const chunks = document.chunks
    .filter(isObject)
    .map((chunk) => ({ index: typeof chunk.chunk_index === "number" ? chunk.chunk_index : 0, body: text(chunk.chunk_text) }))
    .filter((chunk): chunk is { index: number; body: string } => chunk.body !== undefined)
    .sort((left, right) => left.index - right.index);
  return chunks.length === 0 ? undefined : { body: chunks.map((chunk) => chunk.body).join("\n\n"), fromChunks: true };
}

function documentItem(bank: string | undefined, document: Fields, body: string): PlanItem {
  const id = document.id as string;
  const occurredAt = instant(document.created_at);
  return {
    type: "text",
    key: keyOf("hindsight", "text", `${bank ?? ""}\u0000${id}`, body),
    title: Array.from(id).slice(0, 200).join(""),
    text: body,
    sourceId: id,
    ...(occurredAt === undefined ? {} : { occurredAt }),
    ...(bank === undefined ? {} : { owner: bank }),
  };
}

function factItem(bank: string | undefined, id: string, fact: Fields, body: string): PlanItem {
  return statement("hindsight", `${bank ?? ""}\u0000${id}`, body.trim(), {
    owner: bank,
    occurredAt: instant(fact.occurred_start) ?? instant(fact.mentioned_at) ?? instant(fact.event_date) ?? instant(fact.date),
    label: "Hindsight fact",
  });
}

/** The counts the manifest declares must be the counts the archive holds, or nothing is imported. */
function checkArchive(root: HindsightArchive): { manifest: Fields; bank: string; documents: Fields[]; facts: number } {
  const manifest = root.manifest as Fields;
  const version = manifest.schema_version ?? HINDSIGHT_SCHEMA_VERSION;
  if (version !== HINDSIGHT_SCHEMA_VERSION) {
    throw new Error(`Unsupported Hindsight transfer archive: schema version ${String(version)}. This importer reads version ${String(HINDSIGHT_SCHEMA_VERSION)}.`);
  }
  const bank = text(manifest.source_bank_id);
  if (bank === undefined) throw new Error("Not a Hindsight transfer archive: the manifest has no source_bank_id.");
  const documents: Fields[] = [];
  let facts = 0;
  const seen = new Set<string>();
  root.documents.forEach((document, index) => {
    const where = `Document ${String(index)} in the archive`;
    if (!isObject(document) || typeof document.id !== "string" || document.id === "") throw new Error(`${where} is not a Hindsight document: it has no id.`);
    if (seen.has(document.id)) throw new Error(`${where} repeats the id of an earlier document.`);
    seen.add(document.id);
    const list = document.facts ?? [];
    if (!Array.isArray(list) || !list.every((fact) => isObject(fact) && typeof fact.text === "string" && typeof fact.fact_type === "string")) {
      throw new Error(`${where} has facts that are not Hindsight facts (each needs text and fact_type).`);
    }
    facts += list.length;
    documents.push(document);
  });
  const declaredDocuments = count(manifest.document_count);
  const declaredFacts = count(manifest.fact_count);
  if (declaredDocuments !== documents.length) {
    throw new Error(`The archive is incomplete: its manifest lists ${String(declaredDocuments)} documents and it holds ${String(documents.length)}. Export it again; nothing was imported.`);
  }
  if (declaredFacts !== facts) {
    throw new Error(`The archive is incomplete: its manifest lists ${String(declaredFacts)} facts and its documents hold ${String(facts)}. Export it again; nothing was imported.`);
  }
  return { manifest, bank, documents, facts };
}

function planArchive(root: HindsightArchive, options: HindsightOptions, items: PlanItem[], skipped: SkipLog, notes: string[]): void {
  const { manifest, bank, documents, facts } = checkArchive(root);
  let fromChunks = 0;
  for (const document of documents) {
    const list = (document.facts ?? []) as Fields[];
    if (options.facts === true) {
      skipped.add("original_document");
      list.forEach((fact, index) => {
        const body = text(fact.text);
        if (body === undefined) return skipped.add("empty");
        if (fact.fact_type === "observation") return skipped.add("observation");
        items.push(factItem(bank, text(fact.source_id) ?? `${document.id as string}#${String(index)}`, fact, body));
      });
      continue;
    }
    skipped.add("extracted_fact", list.length);
    const original = originalOf(document);
    if (original === undefined) {
      skipped.add("document_without_text");
      continue;
    }
    if (original.fromChunks) fromChunks += 1;
    items.push(documentItem(bank, document, original.body));
  }
  // Counted from the manifest and the entry names. None of these entries is opened.
  skipped.add("observation", count(manifest.observation_count));
  skipped.add("mental_model", count(manifest.mental_model_count));
  skipped.add("knowledge_page", count(manifest.knowledge_page_count));
  skipped.add("directive", count(manifest.directive_count));
  skipped.add("webhook", count(manifest.webhook_count));
  skipped.add("attachment", count(manifest.attachment_count));
  skipped.add("operation", count(manifest.operation_count));
  skipped.add("invalidated_memory", count(manifest.invalidated_memory_count));
  const entries = root.entries ?? [];
  if (entries.includes("banks.json")) skipped.add("bank_configuration");
  skipped.add("history_file", entries.filter((name) => name.startsWith("history/") || name === "mental_model_history.json").length);

  notes.push(
    options.facts === true
      ? `Bank ${bank}: ${String(facts)} facts from ${String(documents.length)} documents, checked against the manifest. The original documents were left out because --facts was given.`
      : `Bank ${bank}: ${String(documents.length)} documents, checked against the manifest. Their original text is imported and Mirabase extracts its own knowledge and memories from it; pass --facts to import Hindsight's ${String(facts)} extracted facts instead.`,
  );
  if (fromChunks > 0) notes.push(`${String(fromChunks)} documents had no original text and were rebuilt from their stored chunks.`);
  if (items.length === 0 && documents.length === 0) notes.push("The archive carries no documents. Export the bank with its data, not its configuration alone.");
  notes.push("Bank configuration, directives, webhooks, tools and prompts in the archive were not opened and are never run. Embeddings, attachments and history are not imported.");
}

function planPages(pages: readonly (Fields & { items: unknown[] })[], options: HindsightOptions, items: PlanItem[], skipped: SkipLog, notes: string[]): void {
  const rows = new Map<string, Fields>();
  const totals = new Set<number>();
  for (const page of pages) {
    totals.add(page.total as number);
    if (typeof page.limit === "number" && page.items.length > page.limit) throw new Error("Not a Hindsight memory list: a page holds more items than its limit.");
    page.items.forEach((row) => {
      if (!isObject(row)) throw new Error("Not a Hindsight memory list: an item is not an object.");
      if (!("text" in row) && "text_length" in row) {
        throw new Error("This is Hindsight's document list, which carries no text. Export a transfer archive, or save each document from the document API.");
      }
      if (typeof row.id !== "string" || typeof row.text !== "string") throw new Error("Not a Hindsight memory list: each item needs id and text.");
      rows.set(row.id, row);
    });
  }
  if (totals.size > 1) throw new Error("The memory list pages disagree on the total: the bank changed between requests. Save all pages again; nothing was imported.");
  const [total] = totals;
  if (options.requireCompleteList !== false && total !== undefined && rows.size !== total) {
    throw new Error(`The memory list is incomplete: the pages hold ${String(rows.size)} of ${String(total)} memories. Save every page (raise offset by limit until total is reached) and pass them together; nothing was imported.`);
  }
  for (const [id, row] of rows) {
    const body = text(row.text);
    if (body === undefined) skipped.add("empty");
    else if (typeof row.state === "string" && row.state !== "valid") skipped.add("invalidated_memory");
    else if (row.fact_type === "observation") skipped.add("observation");
    else items.push(factItem(options.bank, id, row, body));
  }
  notes.push(`Memory list${options.bank === undefined ? "" : ` of bank ${options.bank}`}: ${String(rows.size)} rows, checked against its total. The list carries facts, not the documents they came from; import a transfer archive to keep the original text.`);
}

/**
 * Reads a transfer archive (as {@link readHindsightArchive} returns it), a memory list page, a document, or an
 * array of these. Pages in one call are read as one list.
 */
export function planHindsight(root: unknown, options: HindsightOptions = {}): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  const pages: (Fields & { items: unknown[] })[] = [];
  const parts = Array.isArray(root) ? root : [root];
  if (parts.length === 0) throw new Error("Not a Hindsight export: the file is empty.");
  for (const part of parts) {
    if (isArchive(part)) planArchive(part, options, items, skipped, notes);
    else if (isListPage(part)) pages.push(part);
    else if (isDocument(part)) {
      const bank = text(part.bank_id) ?? options.bank;
      const original = originalOf(part);
      if (original === undefined) skipped.add("document_without_text");
      else items.push(documentItem(bank, part, original.body));
    } else if (isObject(part) && "bank" in part && ("directives" in part || "mental_models" in part)) {
      throw new Error("This is Hindsight's template export, which carries a bank's configuration and no data. Export the bank or its documents as a transfer archive (.zip).");
    } else {
      throw new Error("Not a Hindsight export: expected a transfer archive (.zip), a memory list page ({ items, total, limit, offset }) or a document with original_text.");
    }
  }
  if (pages.length > 0) planPages(pages, options, items, skipped, notes);
  return { source: "hindsight", items: unique(items, skipped), skipped: skipped.list(), notes };
}
