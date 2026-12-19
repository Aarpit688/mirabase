/**
 * ChatGPT: the data export (Settings, Data controls, Export data) as its ZIP, the unzipped folder, or its
 * `conversations.json` / `conversations-000.json` shards. The format is not documented by its maker; this follows
 * the shape community parsers of real exports describe.
 *
 * Each conversation becomes one Mirabase conversation (`chatgpt-<id>`) holding the branch that was last shown: the
 * path from `current_node` (else the newest leaf) back to the root. Only what the user and the assistant wrote is
 * kept: system and tool messages, hidden messages, reasoning, code and its output are left out, and citation markers
 * are removed. Custom instructions (about you, about how to answer) become preference memories.
 *
 * Only the conversation files and `export_manifest.json` are opened. Account files (`user.json`,
 * `user_settings.json`, `message_feedback.json`) never are.
 *
 * A `.txt` file is read as a pasted list of saved memories: one memory per line.
 */
import { readBundleJson } from "../files.js";
import { type Bundle, entryBase, textOf } from "../inputs.js";
import { compact, conversation, type Fields, finish, instant, isObject, type Plan, type PlanItem, type PlanMessage, SkipLog, statement, text } from "../plan.js";

const SHARD = /^conversations(?:-\d+)?\.json$/u;
const MARKERS = /[^]*/gu;
const HIGHLIGHT = /[]/gu;

function shardOrder(left: string, right: string): number {
  const number = (name: string) => Number(/-(\d+)\.json$/u.exec(name)?.[1] ?? "-1");
  return number(entryBase(left)) - number(entryBase(right)) || left.localeCompare(right);
}

function partsText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .flatMap((part) => {
      if (typeof part === "string") return [part];
      if (isObject(part) && part.content_type === "text" && typeof part.text === "string") return [part.text];
      return [];
    })
    .join("\n");
}

function clean(value: string): string {
  return value.replace(MARKERS, "").replace(HIGHLIGHT, "").trim();
}

interface Context {
  readonly skipped: SkipLog;
  readonly instructions: Map<string, string>;
}

/** The message a node holds, or why it is not one to keep. */
function messageOf(node: Fields, context: Context): PlanMessage | undefined {
  const message = isObject(node.message) ? node.message : undefined;
  if (message === undefined) return undefined;
  const content = isObject(message.content) ? message.content : {};
  const metadata = isObject(message.metadata) ? message.metadata : {};
  const type = text(content.content_type) ?? "text";
  if (type === "user_editable_context") {
    for (const key of ["user_profile", "user_instructions"]) {
      const value = text(content[key]);
      if (value !== undefined) context.instructions.set(key, value.trim());
    }
    return undefined;
  }
  const data = isObject(metadata.user_context_message_data) ? metadata.user_context_message_data : undefined;
  if (data !== undefined) {
    for (const [key, target] of [
      ["about_user_message", "user_profile"],
      ["about_model_message", "user_instructions"],
    ] as const) {
      const value = text(data[key]);
      if (value !== undefined && !context.instructions.has(target)) context.instructions.set(target, value.trim());
    }
  }
  const author = isObject(message.author) ? text(message.author.role) : undefined;
  if (metadata.is_visually_hidden_from_conversation === true) {
    context.skipped.add("message_hidden");
    return undefined;
  }
  if (author !== "user" && author !== "assistant") {
    context.skipped.add(`message_role_${author ?? "unknown"}`);
    return undefined;
  }
  if (type === "thoughts" || type === "reasoning_recap") {
    context.skipped.add("message_thinking");
    return undefined;
  }
  if (type !== "text" && type !== "multimodal_text") {
    context.skipped.add(`message_${type}`);
    return undefined;
  }
  if (author === "assistant" && typeof message.recipient === "string" && message.recipient !== "all") {
    context.skipped.add("message_tool_call");
    return undefined;
  }
  const body = clean(partsText(content.parts));
  if (body === "") {
    context.skipped.add("no_text");
    return undefined;
  }
  const timestamp = instant(message.create_time);
  const id = text(node.id) ?? text(message.id);
  return { role: author, content: body, ...(timestamp === undefined ? {} : { timestamp }), ...(id === undefined ? {} : { id }) };
}

/** The nodes of the branch last shown, root first. */
function branch(mapping: Fields, current: string | undefined): Fields[] {
  const nodes = new Map<string, Fields>();
  for (const [id, node] of Object.entries(mapping)) if (isObject(node)) nodes.set(text(node.id) ?? id, node);
  let leaf = current !== undefined && nodes.has(current) ? current : undefined;
  if (leaf === undefined) {
    const parents = new Set<string>();
    for (const node of nodes.values()) {
      const parent = text(node.parent);
      if (parent !== undefined) parents.add(parent);
    }
    let newest = -Infinity;
    for (const [id, node] of nodes) {
      if (parents.has(id)) continue;
      const time = isObject(node.message) && typeof node.message.create_time === "number" ? node.message.create_time : 0;
      if (time >= newest) {
        newest = time;
        leaf = id;
      }
    }
  }
  const path: Fields[] = [];
  const seen = new Set<string>();
  while (leaf !== undefined && !seen.has(leaf)) {
    seen.add(leaf);
    const node = nodes.get(leaf);
    if (node === undefined) break;
    path.push(node);
    leaf = text(node.parent);
  }
  return path.reverse();
}

function conversations(root: unknown): unknown[] {
  if (Array.isArray(root)) return root;
  if (isObject(root) && Array.isArray(root.conversations)) return root.conversations;
  if (isObject(root) && isObject(root.mapping)) return [root];
  throw new Error("Not a ChatGPT conversations file: expected a list of conversations with `mapping`.");
}

function planConversations(list: readonly unknown[], items: PlanItem[], context: Context): void {
  for (const raw of list) {
    if (!isObject(raw) || !isObject(raw.mapping)) {
      context.skipped.add(isObject(raw) && Object.keys(raw).length > 0 ? "unknown_row" : "not_an_object");
      continue;
    }
    const id = text(raw.conversation_id) ?? text(raw.id);
    const messages = branch(raw.mapping, text(raw.current_node)).flatMap((node) => {
      const message = messageOf(node, context);
      return message === undefined ? [] : [message];
    });
    if (id === undefined || messages.length === 0) {
      context.skipped.add("empty_thread");
      continue;
    }
    const created = instant(raw.create_time);
    const gizmo = text(raw.gizmo_id);
    items.push(
      ...conversation("chatgpt", `chatgpt-${id}`, messages, {
        title: text(raw.title) ?? `ChatGPT conversation ${id}`,
        occurredAt: created,
        meta: compact({ source_created_at: created, source_updated_at: instant(raw.update_time), source_project: gizmo?.startsWith("g-p-") === true ? gizmo : undefined }),
      }),
    );
  }
}

/** The manifest's promise about conversation shards, checked against what the export holds. */
function checkManifest(bundle: Bundle, shards: readonly string[]): void {
  const manifestName = bundle.names().find((name) => entryBase(name) === "export_manifest.json");
  if (manifestName === undefined) return;
  const manifest = readBundleJson(bundle, manifestName);
  const logical = isObject(manifest) && isObject(manifest.logical_files) ? manifest.logical_files["conversations.json"] : undefined;
  const declared = isObject(logical) && typeof logical.shard_count === "number" ? logical.shard_count : undefined;
  if (declared !== undefined && declared !== shards.length) {
    throw new Error(`The export is incomplete: its manifest lists ${String(declared)} conversation files and it holds ${String(shards.length)}. Download it again; nothing was imported.`);
  }
}

export function planChatgptBundle(bundle: Bundle): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  const context: Context = { skipped, instructions: new Map() };
  const shards = bundle
    .names()
    .filter((name) => SHARD.test(entryBase(name)))
    .sort(shardOrder);
  if (shards.length === 0) throw new Error(`${bundle.path} holds no conversations.json: pass the ChatGPT export (.zip), its folder, or its conversations files.`);
  checkManifest(bundle, shards);
  for (const name of shards) planConversations(conversations(readBundleJson(bundle, name)), items, context);
  for (const [key, value] of context.instructions) {
    items.push(
      statement("chatgpt", `custom-instructions/${key}`, value, {
        memoryKind: "preference",
        label: key === "user_profile" ? "ChatGPT: about me" : "ChatGPT: how to respond",
        meta: { source_kind: key === "user_profile" ? "about_user" : "about_model" },
      }),
    );
  }
  if (shards.length > 1) notes.push(`Read ${String(shards.length)} conversation files.`);
  return finish("chatgpt", items, skipped, notes);
}

/** A pasted list of saved memories: one memory per non-empty line. */
export function planChatgptMemoryList(body: string): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  for (const line of body.split(/\r?\n/u)) {
    const memory = line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/u, "").trim();
    if (memory === "") continue;
    items.push(statement("chatgpt", undefined, memory, { memoryKind: "preference", label: "ChatGPT memory", meta: { source_kind: "saved_memory" } }));
  }
  return finish("chatgpt", items, skipped, []);
}

export function planChatgptText(bytes: Uint8Array, path: string): Plan {
  const body = textOf(bytes);
  if (body === undefined) throw new Error(`${path}: expected UTF-8 text.`);
  return planChatgptMemoryList(body);
}

/** For a parsed conversations file. */
export function planChatgpt(root: unknown): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const context: Context = { skipped, instructions: new Map() };
  planConversations(conversations(root), items, context);
  for (const [key, value] of context.instructions) {
    items.push(statement("chatgpt", `custom-instructions/${key}`, value, { memoryKind: "preference", label: "ChatGPT instructions", meta: { source_kind: key } }));
  }
  return finish("chatgpt", items, skipped, []);
}
