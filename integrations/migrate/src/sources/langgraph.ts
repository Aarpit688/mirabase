/**
 * LangGraph stores and LangMem memories: the rows of a LangGraph `BaseStore` (`{ namespace, key, value,
 * created_at, updated_at, expires_at? }`, or `prefix` as a dotted string, as the Postgres and SQLite stores keep
 * it), alone, as JSON Lines, or as `{ items }` from a search.
 *
 * - A value with text content (`{ content: "…" }`, or LangMem's `{ kind: "Memory", content: { content: "…" } }`)
 *   becomes a memory.
 * - Any other value (a structured profile, a list) becomes a file `/imports/langgraph/<namespace>/<key>.md` holding
 *   the value as a JSON block, so it is kept whole.
 *
 * The owner is the label after `memories` in the namespace (LangMem's `("memories", "{user_id}")`), else its last
 * label. Rows that have expired are left out.
 */
import { compact, type Fields, fileItem, finish, instant, isObject, type Plan, type PlanItem, SkipLog, segment, statement, text } from "../plan.js";

function namespaceOf(row: Fields): string[] | undefined {
  if (Array.isArray(row.namespace) && row.namespace.every((label) => typeof label === "string")) return row.namespace as string[];
  if (typeof row.prefix === "string") return row.prefix.split(".");
  if (typeof row.namespace === "string") return row.namespace.split(".");
  return undefined;
}

function valueOf(row: Fields): unknown {
  if (typeof row.value !== "string") return row.value;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

function contentOf(value: unknown): string | undefined {
  if (typeof value === "string") return text(value);
  if (!isObject(value)) return undefined;
  if (typeof value.content === "string") return text(value.content);
  if (isObject(value.content) && typeof value.content.content === "string") return text(value.content.content);
  return undefined;
}

export function planLanggraph(root: unknown, options: { now?: Date | undefined } = {}): Plan {
  const rows = Array.isArray(root) ? root : isObject(root) && Array.isArray(root.items) ? root.items : undefined;
  if (rows === undefined) throw new Error("Not a LangGraph store dump: expected rows with namespace, key and value.");
  const now = (options.now ?? new Date()).toISOString();
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  for (const row of rows) {
    if (!isObject(row)) {
      skipped.add("not_an_object");
      continue;
    }
    const namespace = namespaceOf(row);
    const key = typeof row.key === "string" ? row.key : undefined;
    if (namespace === undefined || key === undefined || !("value" in row)) {
      skipped.add("unknown_row");
      continue;
    }
    const expires = instant(row.expires_at);
    if (expires !== undefined && expires < now) {
      skipped.add("expired");
      continue;
    }
    const memoriesAt = namespace.indexOf("memories");
    const owner = memoriesAt !== -1 && namespace[memoriesAt + 1] !== undefined ? namespace[memoriesAt + 1] : namespace[namespace.length - 1];
    const id = `${namespace.join(".")}/${key}`;
    const value = valueOf(row);
    const meta = compact({
      source_namespace: namespace.join("."),
      source_created_at: instant(row.created_at),
      source_updated_at: instant(row.updated_at),
      source_kind: isObject(value) ? text(value.kind) : undefined,
    });
    const body = contentOf(value);
    if (body !== undefined) {
      items.push(statement("langgraph", id, body.trim(), { owner, occurredAt: instant(row.created_at), label: "LangGraph memory", meta }));
      continue;
    }
    if (value === null || value === undefined) {
      skipped.add("empty");
      continue;
    }
    const path = `/imports/langgraph/${namespace.map(segment).join("/")}/${segment(key)}.md`;
    const document = `# ${key}\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;
    items.push(fileItem("langgraph", path, document, { owner, sourceId: id, occurredAt: instant(row.updated_at) ?? instant(row.created_at), meta }));
  }
  return finish("langgraph", items, skipped, []);
}
