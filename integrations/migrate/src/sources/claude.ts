/**
 * Claude: the claude.ai data export (Settings, Privacy, Export data) as its ZIP files, their folders, or the JSON
 * files in them. The format is not documented by its maker; this follows the shape community parsers of real
 * exports describe.
 *
 * - `conversations.json`: each conversation becomes one Mirabase conversation (`claude-<uuid>`) holding its newest
 *   branch, rebuilt from `parent_message_uuid`. Only the text the user and Claude wrote is kept: reasoning, tool
 *   calls and their results, and prompts claude.ai injected are left out. The text extracted from an attachment
 *   becomes a text Entry.
 * - `projects/*.json` (or `projects.json`): each project's documents become files under
 *   `/imports/claude/projects/<name>/`, its instructions `instructions.md`. Starter projects are left out.
 * - `memories/*.json` (or `memories.json`): memory files become files under `/imports/claude/memory/`; the memory
 *   summaries become text Entries.
 *
 * `users.json` and `login_history.json` hold account data and are never opened.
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
  safePath,
  SkipLog,
  segment,
  text,
  textItem,
} from "../plan.js";

const ROOT = "00000000-0000-4000-8000-000000000000";
const NEVER_OPENED = new Set(["users.json", "login_history.json"]);
const PROJECTS = /(?:^|\/)projects(?:\.json|\/[^/]+\.json)$/iu;
const MEMORIES = /(?:^|\/)memories(?:[^/]*\.json|\/[^/]+\.json)$/iu;
const DROPPED_BLOCKS = new Set(["thinking", "redacted_thinking", "tool_use", "tool_result", "injected_prompt_block", "token_budget"]);

function messageText(message: Fields, skipped: SkipLog): string | undefined {
  if (Array.isArray(message.content) && message.content.length > 0) {
    const parts: string[] = [];
    for (const block of message.content) {
      if (!isObject(block)) continue;
      const type = text(block.type);
      if (type === "text" || type === "voice_note") {
        const value = text(block.text);
        if (value !== undefined) parts.push(value);
      } else if (type !== undefined && DROPPED_BLOCKS.has(type)) skipped.add(type === "thinking" || type === "redacted_thinking" ? "message_thinking" : `message_${type}`);
    }
    const joined = parts.join("\n\n").trim();
    if (joined !== "") return joined;
  }
  return text(message.text)?.trim();
}

/** The messages of the newest branch, root first. */
function newestBranch(list: readonly Fields[]): Fields[] {
  const withParents = list.some((message) => text(message.parent_message_uuid) !== undefined);
  if (!withParents) return [...list];
  const byId = new Map<string, Fields>();
  for (const message of list) {
    const id = text(message.uuid);
    if (id !== undefined) byId.set(id, message);
  }
  const parents = new Set<string>();
  for (const message of list) {
    const parent = text(message.parent_message_uuid);
    if (parent !== undefined) parents.add(parent);
  }
  let leaf: Fields | undefined;
  for (const message of list) {
    const id = text(message.uuid);
    if (id === undefined || parents.has(id)) continue;
    if (leaf === undefined || (text(message.created_at) ?? "") >= (text(leaf.created_at) ?? "")) leaf = message;
  }
  const path: Fields[] = [];
  const seen = new Set<string>();
  while (leaf !== undefined) {
    const id = text(leaf.uuid) ?? "";
    if (seen.has(id)) break;
    seen.add(id);
    path.push(leaf);
    const parent = text(leaf.parent_message_uuid);
    leaf = parent === undefined || parent === ROOT ? undefined : byId.get(parent);
  }
  return path.reverse();
}

function planConversations(root: unknown, items: PlanItem[], skipped: SkipLog): void {
  const list = Array.isArray(root) ? root : isObject(root) && Array.isArray(root.conversations) ? root.conversations : undefined;
  if (list === undefined) throw new Error("Not a Claude conversations file: expected a list of conversations with `chat_messages`.");
  for (const raw of list) {
    if (!isObject(raw)) {
      skipped.add("not_an_object");
      continue;
    }
    const id = text(raw.uuid);
    const rows = (Array.isArray(raw.chat_messages) ? raw.chat_messages : Array.isArray(raw.messages) ? raw.messages : []).filter(isObject);
    if (id === undefined) {
      skipped.add("unknown_row");
      continue;
    }
    const session = `claude-${id}`;
    const messages: PlanMessage[] = [];
    for (const message of newestBranch(rows)) {
      const sender = text(message.sender) ?? text(message.role);
      const role = sender === "human" || sender === "user" ? "user" : sender === "assistant" ? "assistant" : undefined;
      if (role === undefined) {
        skipped.add(`message_role_${sender ?? "unknown"}`);
        continue;
      }
      const attachments = Array.isArray(message.attachments) ? message.attachments : [];
      attachments.forEach((attachment, index) => {
        if (!isObject(attachment)) return;
        const extracted = text(attachment.extracted_content);
        if (extracted === undefined) return skipped.add("attachment_without_text");
        const name = text(attachment.file_name) ?? "Pasted text";
        items.push(
          textItem("claude", `${text(message.uuid) ?? id}#attachment-${String(index)}`, `${name} (attachment)`, extracted, {
            occurredAt: instant(message.created_at),
            meta: compact({ source_session: session, source_kind: "attachment", source_created_at: instant(message.created_at) }),
          }),
        );
      });
      const body = messageText(message, skipped);
      if (body === undefined) {
        skipped.add("no_text");
        continue;
      }
      const timestamp = instant(message.created_at);
      const messageId = text(message.uuid);
      messages.push({ role, content: body, ...(timestamp === undefined ? {} : { timestamp }), ...(messageId === undefined ? {} : { id: messageId }) });
    }
    if (messages.length === 0) {
      skipped.add("empty_thread");
      continue;
    }
    const firstPrompt = messages.find((message) => message.role === "user")?.content ?? "";
    const created = instant(raw.created_at);
    items.push(
      ...conversation("claude", session, messages, {
        title: text(raw.name) ?? (firstPrompt === "" ? `Claude conversation ${id}` : Array.from(firstPrompt.split("\n", 1)[0] ?? "").slice(0, 80).join("")),
        occurredAt: created,
        meta: compact({ source_created_at: created, source_updated_at: instant(raw.updated_at) }),
      }),
    );
  }
}

function planProjects(root: unknown, items: PlanItem[], skipped: SkipLog): void {
  // Claude allows two projects with one name: the second gets a folder of its own, named with its uuid.
  const folders = new Map<string, string | undefined>();
  for (const project of Array.isArray(root) ? root : [root]) {
    if (!isObject(project)) {
      skipped.add("not_an_object");
      continue;
    }
    if (project.is_starter_project === true) {
      skipped.add("starter_project");
      continue;
    }
    const plain = segment(text(project.name) ?? text(project.uuid) ?? "project");
    const uuid = text(project.uuid);
    const taken = [...folders.entries()].some(([folder, owner]) => folder.toLowerCase() === plain.toLowerCase() && owner !== uuid);
    const name = taken ? `${plain}-${segment(uuid ?? String(folders.size)).slice(0, 8)}` : plain;
    folders.set(name, uuid);
    const meta = compact({ source_kind: "project", source_created_at: instant(project.created_at) });
    const instructions = text(project.prompt_template);
    if (instructions !== undefined) {
      items.push(fileItem("claude", `/imports/claude/projects/${name}/instructions.md`, instructions.endsWith("\n") ? instructions : `${instructions}\n`, { sourceId: text(project.uuid), meta }));
    }
    for (const doc of Array.isArray(project.docs) ? project.docs : []) {
      if (!isObject(doc)) {
        skipped.add("not_an_object");
        continue;
      }
      const content = text(doc.content);
      const filename = text(doc.filename) ?? text(doc.uuid);
      if (content === undefined || filename === undefined) {
        skipped.add("empty");
        continue;
      }
      items.push(
        fileItem("claude", `/imports/claude/projects/${name}/${safePath(filename)}`, content.endsWith("\n") ? content : `${content}\n`, {
          sourceId: text(doc.uuid),
          occurredAt: instant(doc.created_at),
          meta: compact({ source_kind: "project_document", source_created_at: instant(doc.created_at) }),
        }),
      );
    }
  }
}

function planMemories(root: unknown, items: PlanItem[], skipped: SkipLog): void {
  for (const memory of Array.isArray(root) ? root : [root]) {
    if (!isObject(memory)) {
      skipped.add("not_an_object");
      continue;
    }
    const summary = text(memory.conversations_memory);
    if (summary !== undefined) items.push(textItem("claude", "memory/conversations", "Claude memory", summary.trim(), { meta: { source_kind: "memory_summary" } }));
    if (isObject(memory.project_memories)) {
      for (const [project, value] of Object.entries(memory.project_memories)) {
        const body = text(value);
        if (body === undefined) {
          skipped.add("empty");
          continue;
        }
        items.push(textItem("claude", `memory/project/${project}`, `Claude project memory ${project}`, body.trim(), { meta: { source_kind: "project_memory" } }));
      }
    }
    for (const file of Array.isArray(memory.memory_files) ? memory.memory_files : []) {
      if (!isObject(file)) {
        skipped.add("not_an_object");
        continue;
      }
      const path = text(file.path);
      const content = text(file.content);
      if (path === undefined || content === undefined) {
        skipped.add("empty");
        continue;
      }
      items.push(
        fileItem("claude", `/imports/claude/memory/${safePath(path)}`, content.endsWith("\n") ? content : `${content}\n`, {
          sourceId: path,
          occurredAt: instant(file.updated_at),
          meta: compact({ source_kind: "memory_file", source_updated_at: instant(file.updated_at) }),
        }),
      );
    }
  }
}

/** A Claude export: an archive, a folder or a JSON file. Only the files named above are opened. */
export function planClaudeBundle(bundle: Bundle): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  const notes: string[] = [];
  let read = 0;
  for (const name of bundle.names()) {
    const base = entryBase(name).toLowerCase();
    if (NEVER_OPENED.has(base)) {
      skipped.add("settings_file");
      continue;
    }
    if (base === "conversations.json") {
      planConversations(readBundleJson(bundle, name), items, skipped);
      read += 1;
    } else if (PROJECTS.test(name) || (bundle.names().length === 1 && base.startsWith("projects"))) {
      planProjects(readBundleJson(bundle, name), items, skipped);
      read += 1;
    } else if (MEMORIES.test(name) || (bundle.names().length === 1 && base.startsWith("memories"))) {
      planMemories(readBundleJson(bundle, name), items, skipped);
      read += 1;
    }
  }
  if (read === 0) throw new Error(`${bundle.path} holds no conversations.json, projects or memories: pass the Claude export (.zip), its folder, or its JSON files.`);
  return finish("claude", items, skipped, notes);
}

/** For a parsed `conversations.json`. */
export function planClaude(root: unknown): Plan {
  const skipped = new SkipLog();
  const items: PlanItem[] = [];
  planConversations(root, items, skipped);
  return finish("claude", items, skipped, []);
}
