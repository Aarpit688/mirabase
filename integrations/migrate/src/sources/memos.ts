/**
 * MemOS: `textual_memory.json` (what a MemCube's textual memory dumps: `{ nodes, edges }`, a list of
 * `{ id, memory, metadata }`, or, for preference memory, `{ <collection>: [{ id, payload }] }`), a MemCube dump folder,
 * and saved MemOS Cloud `get/memory` responses (`memory_detail_list`, `preference_detail_list`,
 * `profile_detail_list`, `event_detail_list`, `skill_detail_list`, `tool_memory_detail_list`; field names as in
 * MemOS's Get Memory reference, read 2026-12-19).
 *
 * By `metadata.memory_type`: long-term and user memories become memories, preference memories become preference
 * memories, tool, skill and raw-file memories become text Entries. Working memory, outer memory and context entries
 * are short-lived and left out, and so are archived and deleted memories.
 *
 * In a MemCube folder only `textual_memory.json` is opened. Its `config.json`, model caches (`*.pickle`) and
 * adapters (`*.adapter`, `*.safetensors`) are listed as left out and never opened.
 */
import { readBundleJson } from "../files.js";
import { type Bundle, entryBase } from "../inputs.js";
import { compact, type Fields, finish, instant, isObject, type Plan, type PlanItem, SkipLog, statement, strings, text, textItem } from "../plan.js";

const MEMORY_TYPES = new Set(["LongTermMemory", "UserMemory"]);
const ENTRY_TYPES = new Set(["ToolSchemaMemory", "ToolTrajectoryMemory", "SkillMemory", "RawFileMemory"]);
const LEFT_OUT: Record<string, string> = { WorkingMemory: "working_memory", OuterMemory: "outer_memory", Context: "context_memory" };

function nodesOf(root: unknown): unknown[] | undefined {
  if (Array.isArray(root)) return root;
  if (isObject(root) && Array.isArray(root.nodes)) return root.nodes;
  return undefined;
}

/** A vector-store row (`{ id, payload }`, as preference memory dumps it) as a node: the payload's text and fields. */
function hoist(row: Fields): Fields {
  if (!isObject(row.payload) || typeof row.memory === "string") return row;
  const payload = row.payload;
  const metadata = isObject(payload.metadata) ? payload.metadata : payload;
  return { id: row.id, memory: payload.memory ?? payload.preference ?? payload.content, metadata: { memory_type: "PreferenceMemory", ...metadata } };
}

/** A preference memory dump: an object whose every value is a list of `{ id, payload }` or `{ id, memory }` rows. */
function preferenceCollections(root: unknown): unknown[] | undefined {
  if (!isObject(root)) return undefined;
  const lists = Object.values(root);
  if (lists.length === 0 || !lists.every(Array.isArray)) return undefined;
  const rows = (lists as unknown[][]).flat();
  const shaped = (row: unknown) => isObject(row) && (typeof row.id === "string" || typeof row.id === "number") && (isObject(row.payload) || typeof row.memory === "string");
  return rows.length > 0 && rows.every(shaped) ? rows : undefined;
}

function node(raw: Fields, items: PlanItem[], skipped: SkipLog): void {
  const row = hoist(raw);
  const metadata = isObject(row.metadata) ? row.metadata : {};
  const body = text(row.memory);
  if (body === undefined) return skipped.add("empty");
  const status = text(metadata.status);
  if (status === "archived" || status === "deleted") return skipped.add("archived");
  const type = text(metadata.memory_type) ?? "LongTermMemory";
  const leftOut = LEFT_OUT[type];
  if (leftOut !== undefined) return skipped.add(leftOut);
  const id = typeof row.id === "number" ? String(row.id) : text(row.id);
  const owner = text(metadata.user_id);
  const occurredAt = instant(metadata.created_at);
  const meta = compact({
    source_kind: type,
    source_session: text(metadata.session_id),
    source_categories: strings(metadata.tags),
    source_created_at: occurredAt,
    source_updated_at: instant(metadata.updated_at),
  });
  if (ENTRY_TYPES.has(type)) {
    const title = text(metadata.key) ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join("");
    items.push(textItem("memos", id, title, body, { owner, occurredAt, meta }));
    return;
  }
  const preference = type === "PreferenceMemory" || text(metadata.preference_type) !== undefined;
  if (!preference && !MEMORY_TYPES.has(type)) return skipped.add("unknown_row");
  items.push(statement("memos", id, body.trim(), { owner, memoryKind: preference ? "preference" : "decision", occurredAt, label: "MemOS memory", meta }));
}

function cloud(root: Fields, items: PlanItem[], skipped: SkipLog, notes: string[]): boolean {
  const data = isObject(root.data) ? root.data : root;
  let read = false;
  const list = (name: string): Fields[] => {
    const value = data[name];
    if (!Array.isArray(value)) return [];
    read = true;
    return value.filter((row): row is Fields => {
      if (!isObject(row)) skipped.add("not_an_object");
      return isObject(row);
    });
  };
  const idOf = (row: Fields) => text(row.id) ?? text(row.memory_id);
  const ownerOf = (row: Fields) => text(row.user_id);
  const timesOf = (row: Fields) => {
    const created = instant(row.create_time) ?? instant(row.created_at);
    return { created, meta: { source_created_at: created, source_updated_at: instant(row.update_time) ?? instant(row.updated_at) } };
  };
  const archived = (row: Fields) => {
    const status = text(row.status);
    if (status === undefined || status === "activated") return false;
    skipped.add("archived");
    return true;
  };
  for (const row of list("memory_detail_list")) {
    const key = text(row.memory_key);
    const value = text(row.memory_value) ?? text(row.memory);
    if (value === undefined) {
      skipped.add("empty");
      continue;
    }
    if (archived(row)) continue;
    // Working memory is short-lived, as in a MemCube dump.
    const type = text(row.memory_type);
    const leftOut = type === undefined ? undefined : LEFT_OUT[type];
    if (leftOut !== undefined) {
      skipped.add(leftOut);
      continue;
    }
    const body = key === undefined ? value : `${key}: ${value}`;
    const { created, meta } = timesOf(row);
    items.push(
      statement("memos", idOf(row), body.trim(), {
        owner: ownerOf(row),
        occurredAt: created,
        label: "MemOS memory",
        meta: compact({ source_kind: type ?? "memory", source_categories: strings(row.tags), source_session: text(row.conversation_id), ...meta }),
      }),
    );
  }
  for (const row of list("preference_detail_list")) {
    const body = text(row.preference) ?? text(row.memory_value) ?? text(row.memory) ?? text(row.content);
    if (body === undefined) {
      skipped.add("empty");
      continue;
    }
    if (archived(row)) continue;
    const { created, meta } = timesOf(row);
    items.push(
      statement("memos", idOf(row), body.trim(), {
        owner: ownerOf(row),
        memoryKind: "preference",
        occurredAt: created,
        label: "MemOS preference",
        meta: compact({ source_kind: text(row.preference_type) ?? "preference", source_session: text(row.conversation_id), ...meta }),
      }),
    );
  }
  for (const row of list("profile_detail_list")) {
    // A profile is a set of named properties: one memory each (`name: Yusuf`).
    const properties = isObject(row.properties) ? Object.entries(row.properties) : [];
    const lines = properties.flatMap(([name, value]) => (typeof value === "string" && value.trim() !== "" ? [`${name}: ${value}`] : typeof value === "number" || typeof value === "boolean" ? [`${name}: ${String(value)}`] : []));
    if (lines.length === 0) {
      skipped.add("empty");
      continue;
    }
    if (archived(row)) continue;
    const { created, meta } = timesOf(row);
    const id = idOf(row);
    for (const [index, line] of lines.entries()) {
      items.push(
        statement("memos", id === undefined ? undefined : `${id}#${(properties[index] as [string, unknown])[0]}`, line, {
          owner: ownerOf(row),
          memoryKind: "preference",
          occurredAt: created,
          label: "MemOS profile",
          sourceId: id,
          meta: compact({ source_kind: "profile", ...meta }),
        }),
      );
    }
  }
  for (const row of list("event_detail_list")) {
    const body = text(row.event_value) ?? text(row.memory_value) ?? text(row.memory) ?? text(row.content);
    if (body === undefined) {
      skipped.add("empty");
      continue;
    }
    if (archived(row)) continue;
    const { created, meta } = timesOf(row);
    items.push(
      textItem("memos", idOf(row), text(row.event_key) ?? text(row.memory_key) ?? "MemOS event", body, {
        owner: ownerOf(row),
        occurredAt: instant(row.event_time) ?? created,
        meta: compact({ source_kind: text(row.event_type) ?? "event", source_location: text(row.event_location), source_session: text(row.conversation_id), ...meta }),
      }),
    );
  }
  for (const [name, field, title] of [
    ["skill_detail_list", "skill_value", "MemOS skill"],
    ["tool_memory_detail_list", "tool_value", "MemOS tool memory"],
  ] as const) {
    for (const row of list(name)) {
      const body = text(row[field]) ?? text(row.memory_value) ?? text(row.memory) ?? text(row.content);
      if (body === undefined) {
        skipped.add("empty");
        continue;
      }
      if (archived(row)) continue;
      const { created, meta } = timesOf(row);
      const kind = name === "skill_detail_list" ? text(row.skill_type) : text(row.tool_type);
      items.push(
        textItem("memos", idOf(row), text(row.memory_key) ?? (kind === undefined ? title : `${title}: ${kind}`), body, {
          owner: ownerOf(row),
          occurredAt: created,
          meta: compact({ source_kind: kind ?? name.replace("_detail_list", ""), source_url: text(row.skill_url), source_categories: strings(row.tags), ...meta }),
        }),
      );
    }
  }
  // get/memory pages each category by `page` and `size` (10 by default, at most 50).
  if (typeof data.current === "number" && typeof data.pages === "number" && data.current < data.pages) {
    notes.push(`The file is page ${String(data.current)} of ${String(data.pages)} of a longer list: save the other pages too (raise \`page\` until it reaches \`pages\`).`);
  }
  return read;
}

export function planMemos(root: unknown): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  const nodes = nodesOf(root) ?? preferenceCollections(root);
  if (nodes !== undefined) {
    for (const row of nodes) {
      if (!isObject(row)) skipped.add("not_an_object");
      else node(row, items, skipped);
    }
    if (isObject(root) && Array.isArray(root.edges) && root.edges.length > 0) skipped.add("graph_relation", root.edges.length);
  } else if (!(isObject(root) && cloud(root, items, skipped, notes))) {
    throw new Error("Not a MemOS export: expected textual_memory.json ({ nodes, edges }, or a preference memory's collections) or a saved MemOS Cloud response.");
  }
  return finish("memos", items, skipped, notes);
}

/** A MemCube dump folder: only `textual_memory.json` is opened. */
export function planMemosFolder(bundle: Bundle): Plan {
  const names = bundle.names();
  const textual = names.filter((name) => entryBase(name) === "textual_memory.json");
  if (textual.length === 0) throw new Error(`${bundle.path} holds no textual_memory.json: pass a MemCube dump folder or the file itself.`);
  const plans = textual.map((name) => planMemos(readBundleJson(bundle, name)));
  const skipped = new SkipLog();
  for (const plan of plans) for (const { reason, count } of plan.skipped) skipped.add(reason, count);
  for (const name of names) {
    if (textual.includes(name)) continue;
    const base = entryBase(name).toLowerCase();
    if (base.endsWith(".pickle") || base.endsWith(".adapter") || base.endsWith(".safetensors") || base.endsWith(".bin") || base.endsWith(".pt")) skipped.add("binary_cache");
    else skipped.add("settings_file");
  }
  return finish(
    "memos",
    plans.flatMap((plan) => plan.items),
    skipped,
    plans.flatMap((plan) => plan.notes),
  );
}
