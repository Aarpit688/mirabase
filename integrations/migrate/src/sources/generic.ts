/**
 * The generic format: the way in from any system without its own reader. A JSON array or JSON Lines, one row each:
 *
 * - a message: `{ role, content, session_id, user_id?, timestamp? | created_at?, id? }`. Messages are grouped into
 *   conversations by user and `session_id`, in file order: two users who share a session id get two conversations.
 * - a memory: `{ text | memory | content, id?, user_id? | owner?, kind?, tags? | categories?, created_at?, metadata? }`.
 *   `kind` is `preference`, `decision` or `progress`; a memory over 2,000 characters becomes a text Entry.
 * - a document: `{ type: "document", title?, text, id?, user_id?, created_at?, metadata? }`, a text Entry.
 *
 * A folder: every `.md` and `.txt` file becomes a file under `/imports/<folder name>/<relative path>`.
 */
import { type Bundle, textOf } from "../inputs.js";
import {
  compact,
  conversation,
  type Fields,
  fileItem,
  finish,
  instant,
  isObject,
  type Meta,
  type Plan,
  type PlanItem,
  type PlanMessage,
  safePath,
  SkipLog,
  segment,
  statement,
  strings,
  text,
  textItem,
} from "../plan.js";

const KINDS = new Set(["preference", "decision", "progress"]);

function rowsOf(root: unknown): unknown[] {
  if (Array.isArray(root)) return root;
  if (isObject(root)) {
    for (const name of ["items", "rows", "memories", "messages", "documents", "data"]) if (Array.isArray(root[name])) return root[name] as unknown[];
    return [root];
  }
  throw new Error("Not a generic export: expected a JSON array or JSON Lines of messages, memories and documents.");
}

function metaOf(row: Fields): Meta {
  const extra: Record<string, string> = {};
  if (isObject(row.metadata)) {
    for (const [key, value] of Object.entries(row.metadata)) if (typeof value === "string" && /^[a-z0-9_.-]{1,64}$/u.test(key)) extra[key] = value;
  }
  return compact({
    ...extra,
    source_categories: [...strings(row.tags), ...strings(row.categories)],
    source_created_at: instant(row.created_at),
    source_updated_at: instant(row.updated_at),
    source_session: text(row.session_id),
  });
}

function ownerOf(row: Fields): string | undefined {
  return text(row.user_id) ?? text(row.owner);
}

function idOf(row: Fields): string | undefined {
  return typeof row.id === "number" ? String(row.id) : text(row.id);
}

export function planGeneric(root: unknown, options: { name?: string | undefined } = {}): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const sessions = new Map<string, { session: string; owner: string | undefined; messages: PlanMessage[] }>();
  rowsOf(root).forEach((row, index) => {
    if (!isObject(row)) return skipped.add("not_an_object");
    const role = text(row.role);
    if (role !== undefined && typeof row.content === "string") {
      const content = text(row.content);
      if (content === undefined) return skipped.add("empty");
      const session = text(row.session_id) ?? text(row.conversation_id) ?? options.name ?? "default";
      const owner = ownerOf(row);
      // Keyed by the user as well: a session id such as "1" is not unique across users.
      const group = `${owner ?? ""}\u0000${session}`;
      const entry = sessions.get(group) ?? { session, owner, messages: [] };
      const timestamp = instant(row.timestamp) ?? instant(row.created_at);
      const id = idOf(row);
      entry.messages.push({ role, content, ...(timestamp === undefined ? {} : { timestamp }), ...(id === undefined ? {} : { id }) });
      sessions.set(group, entry);
      return;
    }
    if (row.type === "document") {
      const body = text(row.text) ?? text(row.content);
      if (body === undefined) return skipped.add("empty");
      const title = text(row.title) ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join("");
      items.push(textItem("generic", idOf(row), title, body, { owner: ownerOf(row), occurredAt: instant(row.created_at), meta: metaOf(row) }));
      return;
    }
    const body = text(row.text) ?? text(row.memory) ?? text(row.content);
    if (body === undefined) return skipped.add(role === undefined ? "unknown_row" : "empty");
    const kind = text(row.kind);
    items.push(
      statement("generic", idOf(row), body.trim(), {
        owner: ownerOf(row),
        memoryKind: kind !== undefined && KINDS.has(kind) ? kind : "decision",
        occurredAt: instant(row.created_at),
        label: "Imported memory",
        meta: metaOf(row),
        legacyId: `row-${String(index)}`,
      }),
    );
  });
  const owners = new Map<string, number>();
  for (const { session } of sessions.values()) owners.set(session, (owners.get(session) ?? 0) + 1);
  for (const { session, owner, messages } of sessions.values()) {
    // A session id that only one user has keeps its plain name, as earlier versions wrote it.
    const shared = (owners.get(session) ?? 0) > 1 && owner !== undefined;
    items.push(...conversation("generic", shared ? `generic-${owner}-${session}` : `generic-${session}`, messages, { owner, title: `Conversation ${session}` }));
  }
  return finish("generic", items, skipped, []);
}

const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** A folder of Markdown and text files. */
export function planGenericFolder(bundle: Bundle): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const folder = segment(bundle.name);
  for (const name of bundle.names()) {
    const lower = name.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".txt")) {
      skipped.add("not_text");
      continue;
    }
    if ((bundle.size(name) ?? 0) > MAX_FILE_BYTES) {
      skipped.add("too_large");
      continue;
    }
    const body = textOf(bundle.read(name, MAX_FILE_BYTES));
    if (body === undefined) {
      skipped.add("not_text");
      continue;
    }
    if (body.trim() === "") {
      skipped.add("empty");
      continue;
    }
    items.push(fileItem("generic", `/imports/${folder}/${safePath(name)}`, body, { sourceId: name }));
  }
  return finish("generic", items, skipped, []);
}
