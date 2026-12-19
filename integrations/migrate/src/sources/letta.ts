/**
 * Letta: a memory folder (`letta memory export --agent <id> --out <dir>`, MemFS), a Letta Cloud backup folder, an
 * agent file (`.af`, the JSON its agent export returns), or what its list endpoints return.
 *
 * - Memory folder: every Markdown file becomes a file at `/imports/letta/<agent>/<relative path>`, unchanged
 *   (frontmatter included): memory that is edited as files stays files.
 * - Agent file: `{ agents: [{ id, name?, messages, block_ids? }], blocks: [{ id, label, value }], files, sources }`.
 *   Memory blocks become files at `/imports/letta/<agent>/<label>.md` (a block's description becomes frontmatter),
 *   attached files with content become files under `sources/<source name>/`, and the agent's messages one
 *   conversation. Blocks and archival memory written inside an agent are read too, and so is an older single-agent
 *   file.
 * - Archival passages (a bare array, or `{ passages }`): each becomes a memory, or a text Entry when it is long.
 *   Passages that are chunks of attached files are counted, not imported twice.
 * - A message list from the API (a bare array with `message_type`), a backup's `messages.json` and a block list.
 *
 * Every item is filed under `agent:<id>`. An exported agent id such as `agent-0` only numbers the agents in the file,
 * so the agent's name is used instead (or the file name, or `name`).
 *
 * Only what the user and the assistant said is kept. System prompts, tool calls and their results, reasoning,
 * heartbeats, login events and system alerts are left out. A user message Letta stored inside a JSON envelope is
 * unwrapped, and a reply sent through `send_message` is read from the tool call.
 */
import type { Bundle } from "../inputs.js";
import { textOf } from "../inputs.js";
import {
  compact,
  conversation,
  type Fields,
  fileItem,
  finish,
  instant,
  isObject,
  keyOf,
  type Plan,
  type PlanItem,
  type PlanMessage,
  safePath,
  SkipLog,
  segment,
  statement,
  strings,
  text,
} from "../plan.js";
import { checkBlockPaths } from "../run.js";

export interface LettaOptions {
  /** The file's name: stands in for an agent the file does not name. */
  readonly name?: string | undefined;
  /** `--name`: the agent id to use, whatever the file says. */
  readonly agentName?: string | undefined;
}

function contentText(content: unknown): string | undefined {
  if (typeof content === "string") return text(content);
  if (!Array.isArray(content)) return undefined;
  const parts = content.flatMap((part) => (isObject(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : []));
  return text(parts.join("\n"));
}

function json(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

const RUNTIME_EVENTS = new Set(["heartbeat", "login", "system_alert"]);

/** What the user typed. Letta stores it inside `{ "type": "user_message", "message": "…" }`; runtime events are not the user. */
function userText(body: string, skipped: SkipLog): string | undefined {
  const envelope = json(body);
  if (!isObject(envelope) || typeof envelope.type !== "string") return body;
  if (envelope.type === "user_message") return text(envelope.message) ?? body;
  if (RUNTIME_EVENTS.has(envelope.type)) {
    skipped.add(`event_${envelope.type}`);
    return undefined;
  }
  return body;
}

/** A reply the agent sent with its `send_message` tool. */
function sentMessage(row: Fields): string | undefined {
  const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
  const sent: string[] = [];
  for (const call of calls) {
    const made = isObject(call) && isObject(call.function) ? call.function : undefined;
    if (made === undefined || made.name !== "send_message" || typeof made.arguments !== "string") continue;
    const parsed = json(made.arguments);
    const message = isObject(parsed) ? text(parsed.message) : undefined;
    if (message !== undefined) sent.push(message);
  }
  return text(sent.join("\n"));
}

const TYPE_ROLES: Record<string, "user" | "assistant" | undefined> = { user_message: "user", assistant_message: "assistant" };

function messagesOf(list: readonly unknown[], skipped: SkipLog): PlanMessage[] {
  const messages: PlanMessage[] = [];
  for (const row of list) {
    if (!isObject(row)) {
      skipped.add("not_an_object");
      continue;
    }
    const kind = text(row.message_type);
    const role = kind === undefined ? text(row.role) : TYPE_ROLES[kind];
    if (role !== "user" && role !== "assistant") {
      skipped.add(`message_${kind ?? text(row.role) ?? "unknown"}`);
      continue;
    }
    const body = contentText(row.content);
    const content = role === "user" ? (body === undefined ? undefined : userText(body, skipped)) : (body ?? sentMessage(row));
    if (content === undefined) {
      if (role === "assistant" || body === undefined) skipped.add("no_text");
      continue;
    }
    const timestamp = instant(row.created_at) ?? instant(row.date);
    const id = text(row.id);
    messages.push({ role, content, ...(timestamp === undefined ? {} : { timestamp }), ...(id === undefined ? {} : { id }) });
  }
  return messages;
}

/** An agent's id: the exported one, unless it only numbers the agents in the file. */
function agentIdOf(holder: Fields, options: LettaOptions): { id: string; legacy: string } {
  const exported = text(holder.id);
  const legacy = exported ?? options.name ?? "agent";
  if (options.agentName !== undefined) return { id: options.agentName, legacy };
  if (exported !== undefined && !/^agent-\d+$/u.test(exported)) return { id: exported, legacy };
  const name = text(holder.name);
  if (name !== undefined) return { id: segment(name).toLowerCase(), legacy };
  return { id: options.name ?? exported ?? "agent", legacy };
}

function frontmatter(description: string | undefined, value: string): string {
  const body = value.endsWith("\n") ? value : `${value}\n`;
  if (description === undefined) return body;
  return `---\ndescription: ${JSON.stringify(description)}\n---\n\n${body}`;
}

class Reader {
  readonly skipped = new SkipLog();
  readonly items: PlanItem[] = [];
  readonly notes: string[] = [];
  /** Agent ids seen, to refuse two agents that resolve to one. */
  readonly agents = new Set<string>();

  constructor(private readonly options: LettaOptions) {}

  claim(id: string): void {
    if (this.agents.has(id)) throw new Error(`Two agents are both named ${id}. Pass each file separately with --name <id>.`);
    this.agents.add(id);
  }

  blocks(list: readonly unknown[], folder: string, owner: string | undefined): void {
    for (const block of list) {
      if (!isObject(block)) {
        this.skipped.add("not_an_object");
        continue;
      }
      const value = text(block.value);
      const label = text(block.label);
      if (value === undefined || label === undefined) {
        this.skipped.add("empty_block");
        continue;
      }
      const path = `/imports/letta/${folder}/${segment(label)}.md`;
      this.items.push(
        fileItem("letta", path, frontmatter(text(block.description), value), {
          owner,
          sourceId: text(block.id) ?? label,
          legacyKey: keyOf("letta", "file", path, value),
          meta: compact({ source_kind: "memory_block" }),
        }),
      );
    }
  }

  passages(list: readonly unknown[], owner: string | undefined): void {
    list.forEach((row, index) => {
      if (!isObject(row)) return this.skipped.add("not_an_object");
      if (row.is_deleted === true) return this.skipped.add("deleted_passage");
      if (text(row.file_id) !== undefined || text(row.source_id) !== undefined) return this.skipped.add("letta_file_chunk");
      const body = text(row.text);
      if (body === undefined) return this.skipped.add("empty");
      this.items.push(
        statement("letta", text(row.id), body.trim(), {
          owner,
          occurredAt: instant(row.created_at),
          label: "Letta passage",
          meta: compact({ source_categories: strings(row.tags), source_created_at: instant(row.created_at), source_kind: "archival_passage" }),
          legacyId: `passage-${String(index)}`,
        }),
      );
    });
  }

  conversation(id: string, legacy: string, title: string, messages: readonly PlanMessage[], owner: string | undefined): void {
    if (messages.length === 0) return;
    const items = conversation("letta", `letta-${id}`, messages, { owner, title });
    if (legacy === id) {
      this.items.push(...items);
      return;
    }
    // The keys 0.11.7 gave the same batches under `letta-<exported id>`.
    const old = conversation("letta", `letta-${legacy}`, messages, {});
    this.items.push(...items.map((item, index) => ({ ...item, aliases: [...(item.aliases ?? []), ...(old[index]?.aliases ?? [])] })));
  }

  agent(holder: Fields, allBlocks: readonly unknown[]): { owner: string; folder: string; claimed: Set<unknown> } {
    const { id, legacy } = agentIdOf(holder, this.options);
    this.claim(id);
    const owner = `agent:${id}`;
    const name = text(holder.name);
    const folder = segment(this.options.agentName ?? name ?? text(holder.id) ?? id);
    const wanted = new Set(Array.isArray(holder.block_ids) ? holder.block_ids : []);
    const own = allBlocks.filter((block) => isObject(block) && wanted.has(block.id));
    // Blocks written inside the agent (older files) belong to it too.
    const inline = [holder.core_memory, isObject(holder.memory) ? holder.memory.blocks : undefined, holder.blocks, holder.memory_blocks].flatMap((list) => (Array.isArray(list) ? list : []));
    this.blocks([...own, ...inline], folder, owner);
    this.conversation(id, legacy, `Letta agent ${name ?? id}`, messagesOf(Array.isArray(holder.messages) ? holder.messages : [], this.skipped), owner);
    for (const key of ["passages", "archival_memory"]) {
      const list = holder[key];
      if (Array.isArray(list)) this.passages(list, owner);
    }
    return { owner, folder, claimed: new Set(own) };
  }

  /** Attached files with their content, under the agent's folder. */
  files(root: Fields, folder: string, owner: string | undefined): void {
    const files = Array.isArray(root.files) ? root.files : [];
    const sources = new Map<string, string>();
    for (const source of Array.isArray(root.sources) ? root.sources : []) if (isObject(source) && text(source.id) !== undefined) sources.set(source.id as string, text(source.name) ?? (source.id as string));
    for (const file of files) {
      if (!isObject(file)) {
        this.skipped.add("not_an_object");
        continue;
      }
      const content = text(file.content);
      const name = text(file.file_name) ?? text(file.original_file_name) ?? text(file.id);
      if (content === undefined || name === undefined) {
        this.skipped.add("agent_file_files");
        continue;
      }
      const source = sources.get(text(file.source_id) ?? "") ?? text(file.source_id) ?? "files";
      this.items.push(fileItem("letta", `/imports/letta/${folder}/sources/${segment(source)}/${safePath(name)}`, content.endsWith("\n") ? content : `${content}\n`, { owner, sourceId: text(file.id) }));
    }
    const listed = Array.isArray(root.sources) ? root.sources.length : 0;
    if (listed > 0) this.skipped.add("agent_file_sources", listed);
  }

  agentFile(root: Fields): void {
    const allBlocks = Array.isArray(root.blocks) ? root.blocks : [];
    const agents = (root.agents as unknown[]).filter(isObject);
    const claimed = new Set<unknown>();
    let only: { owner: string; folder: string } | undefined;
    for (const holder of agents) {
      const found = this.agent(holder, allBlocks);
      for (const block of found.claimed) claimed.add(block);
      only = agents.length === 1 ? found : undefined;
    }
    this.skipped.add("not_an_object", (root.agents as unknown[]).length - agents.length);
    const shared = allBlocks.filter((block) => !claimed.has(block));
    this.blocks(shared, "shared", only?.owner);
    this.files(root, only?.folder ?? "shared", only?.owner);
    for (const name of ["tools", "mcp_servers", "groups", "skills"]) {
      const list = root[name];
      if (Array.isArray(list) && list.length > 0) this.skipped.add(`agent_file_${name}`, list.length);
    }
    for (const name of ["passages", "archival_memory"]) if (Array.isArray(root[name])) this.passages(root[name] as unknown[], only?.owner);
  }

  root(root: unknown): void {
    const named = this.options.agentName ?? this.options.name;
    if (Array.isArray(root)) {
      if (root.some((row) => isObject(row) && typeof row.message_type === "string")) {
        const first = root.find((row): row is Fields => isObject(row) && text(row.agent_id) !== undefined);
        const exported = text(first?.agent_id);
        const id = this.options.agentName ?? exported ?? this.options.name;
        if (id === undefined) throw new Error("This Letta message list does not say which agent it is from: import the file on its own so its name is used.");
        this.claim(id);
        this.conversation(id, exported ?? id, `Letta agent ${id}`, messagesOf(root, this.skipped), `agent:${id}`);
        return;
      }
      if (root.length > 0 && root.every((row) => isObject(row) && Array.isArray(row.messages) && row.message_type === undefined && row.text === undefined)) {
        // A backup's messages.json: conversations in order, flattened into one.
        const id = named ?? "agent";
        this.claim(id);
        this.conversation(id, id, `Letta agent ${id}`, messagesOf(root.flatMap((row) => (row as Fields).messages as unknown[]), this.skipped), `agent:${id}`);
        return;
      }
      if (root.length > 0 && root.every((row) => isObject(row) && typeof row.label === "string" && "value" in row)) {
        const id = named ?? "agent";
        this.claim(id);
        this.blocks(root, segment(id), `agent:${id}`);
        return;
      }
      if (root.length === 0 || root.some((row) => isObject(row) && typeof row.text === "string" && row.role === undefined)) {
        this.passages(root, named === undefined ? undefined : `agent:${named}`);
        return;
      }
      throw new Error("Not a Letta list: expected archival passages, messages or memory blocks.");
    }
    if (!isObject(root)) throw new Error("Not a Letta export: expected a JSON object or array.");
    if (Array.isArray(root.agents)) {
      this.agentFile(root);
      return;
    }
    if (isObject(root.agent) || (typeof root.id === "string" && typeof root.name === "string" && (Array.isArray(root.blocks) || isObject(root.memory) || Array.isArray(root.memory_blocks)))) {
      // A backup's agent.json: one agent at the top, or under `agent`.
      const holder = isObject(root.agent) ? root.agent : root;
      this.agentFile({ ...root, agents: [holder], blocks: [] });
      return;
    }
    if (Array.isArray(root.messages) || root.core_memory !== undefined) {
      this.notes.push("Read as an older single-agent file: check the plan before applying it.");
      this.agent({ id: named, ...root }, []);
      return;
    }
    if (!Array.isArray(root.passages) && !Array.isArray(root.archival_memory)) {
      throw new Error("Not a Letta agent file: expected `agents`, or `messages` with `core_memory`, or `passages`.");
    }
    for (const name of ["passages", "archival_memory"]) if (Array.isArray(root[name])) this.passages(root[name] as unknown[], named === undefined ? undefined : `agent:${named}`);
  }
}

export function planLetta(root: unknown, options: LettaOptions = {}): Plan {
  const reader = new Reader(options);
  reader.root(root);
  checkBlockPaths(reader.items);
  return finish("letta", reader.items, reader.skipped, reader.notes);
}

const MAX_MEMORY_FILE_BYTES = 16 * 1024 * 1024;

/** The Markdown files of a memory folder, as files of the agent. */
function memoryFolder(bundle: Bundle, prefix: string, agent: string, reader: Reader): void {
  const owner = `agent:${agent}`;
  for (const name of bundle.names()) {
    if (!name.startsWith(prefix) || !name.toLowerCase().endsWith(".md")) continue;
    const relative = name.slice(prefix.length);
    if (relative.split("/").some((part) => part === ".git")) continue;
    if ((bundle.size(name) ?? 0) > MAX_MEMORY_FILE_BYTES) {
      reader.skipped.add("too_large");
      continue;
    }
    const body = textOf(bundle.read(name, MAX_MEMORY_FILE_BYTES));
    if (body === undefined) {
      reader.skipped.add("not_text");
      continue;
    }
    if (body.trim() === "") {
      reader.skipped.add("empty");
      continue;
    }
    const path = `/imports/letta/${segment(agent)}/${safePath(relative)}`;
    reader.items.push(fileItem("letta", path, body, { owner, sourceId: relative, meta: { source_kind: "memory_file" } }));
  }
}

/** A memory folder (MemFS export) or a Letta Cloud backup folder. */
export function planLettaFolder(bundle: Bundle, options: LettaOptions = {}): Plan {
  const reader = new Reader(options);
  const names = new Set(bundle.names());
  const agent = options.agentName ?? segment(bundle.name).toLowerCase();
  if (names.has("manifest.json") && names.has("agent.json")) {
    const parse = (name: string): unknown => {
      const body = textOf(bundle.read(name));
      if (body === undefined) throw new Error(`${name} in ${bundle.path} is not UTF-8.`);
      try {
        return JSON.parse(body);
      } catch {
        throw new Error(`${name} in ${bundle.path} is not valid JSON.`);
      }
    };
    reader.claim(agent);
    memoryFolder(bundle, "memory/", agent, reader);
    if (names.has("messages.json")) {
      const messages = parse("messages.json");
      const rows = Array.isArray(messages) ? messages.flatMap((row) => (isObject(row) && Array.isArray(row.messages) ? row.messages : [row])) : [];
      reader.conversation(agent, agent, `Letta agent ${agent}`, messagesOf(rows, reader.skipped), `agent:${agent}`);
    }
    reader.skipped.add("settings_file", [...names].filter((name) => !name.startsWith("memory/") && name !== "messages.json").length);
  } else {
    reader.claim(agent);
    memoryFolder(bundle, "", agent, reader);
    const other = [...names].filter((name) => !name.toLowerCase().endsWith(".md")).length;
    if (other > 0) reader.skipped.add("not_text", other);
  }
  if (reader.items.length === 0 && reader.skipped.total() === 0) throw new Error(`${bundle.path} holds no Markdown memory files.`);
  checkBlockPaths(reader.items);
  return finish("letta", reader.items, reader.skipped, reader.notes);
}

/** The agent ids of a plan, for the check that two files do not name one agent. */
export function lettaAgents(plan: Plan): Set<string> {
  const agents = new Set<string>();
  for (const item of plan.items) if (item.owner?.startsWith("agent:") === true && (item.type === "conversation" || item.type === "file")) agents.add(item.owner.slice(6));
  return agents;
}
