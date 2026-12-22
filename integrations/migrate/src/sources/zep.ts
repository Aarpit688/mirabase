/**
 * Zep has no export file: you save what its list endpoints return (v3 responses, or v4 pages
 * `{ items, next_cursor, total_size }`). This reads those responses, alone or put together in one object, and
 * classifies each row on its own, so a list that mixes kinds is read correctly.
 *
 * - Messages of a thread become one conversation (`zep-<thread id>`), with their times; pages of one thread, in any
 *   files, are put together, and a list that mixes threads gives one conversation per thread.
 * - Graph edges (facts) that still hold become memories, with the edge name, the two node names and flat
 *   `attributes`; facts the source marked as no longer true are left out, or with `includeHistory` kept as dated text
 *   Entries.
 * - Text and JSON episodes become text Entries. Message episodes of a thread repeat it and are left out; message
 *   episodes added to a graph directly become one conversation per owner.
 * - Users, threads and graphs pages build an owner map, so rows that carry only `user_uuid`, `thread_uuid` or
 *   `graph_uuid` land under the user's id (or `graph:<graph id>`).
 * - Nodes, observations and thread summaries are derived data and are counted, not imported.
 *
 * Graphiti (`flavour: "graphiti"`) is read by the same code, from a dump of its graph (see the README for the
 * queries) or from its REST server's responses (`{ facts }` from `POST /search` or `/get-memory`, the episode list
 * from `GET /episodes/{group_id}`): every row's `group_id` is its owner, message episodes become one conversation
 * per group ordered by time, and text and JSON episodes become text Entries. REST facts carry no `group_id` key, so
 * a facts file is named for its group (`<group_id>.json`) or `--owner <group_id>` names it; with neither, those
 * facts are refused rather than filed under no group. A row whose `group_id` is the empty string names Graphiti's
 * default group instead, and is filed ownerless (the default Space), whatever the file is called.
 */
import {
  compact,
  conversation,
  type Fields,
  finish,
  instant,
  isObject,
  keyOf,
  type PageCount,
  type Plan,
  type PlanItem,
  type PlanMessage,
  SkipLog,
  type Source,
  statement,
  strings,
  text,
  textItem,
} from "../plan.js";

const ROLES: Record<string, string | undefined> = { user: "user", human: "user", assistant: "assistant", ai: "assistant" };
const DROPPED_ROLES = new Set(["system", "tool", "function", "norole"]);

export interface ZepOwnerMap {
  /** User uuid to user id. */
  readonly users: ReadonlyMap<string, string>;
  /** Thread uuid or id to the thread's id and user. */
  readonly threads: ReadonlyMap<string, { readonly id?: string; readonly user?: string }>;
  /** Graph uuid to its owner: the user id of a user's graph, `graph:<graph id>` of a standalone one. */
  readonly graphs?: ReadonlyMap<string, string>;
}

export interface ZepOptions {
  /** Stands in for a thread id the file does not carry (the file's name). */
  readonly name?: string | undefined;
  readonly flavour?: "zep" | "graphiti" | undefined;
  readonly owners?: ZepOwnerMap | undefined;
  /** Keep facts the source marked as no longer true, as dated text Entries. */
  readonly includeHistory?: boolean | undefined;
  /** `--owner`: Graphiti facts that name no group (and whose file name gives none) are filed under this group. */
  readonly owner?: string | undefined;
}

type Kind = "edge" | "message" | "episode" | "thread" | "user" | "graph" | "derived" | "legacy_fact" | "unknown";

function kindOf(row: unknown): Kind {
  if (!isObject(row)) return "unknown";
  if (typeof row.fact === "string") return "edge";
  // An episode whose content is missing is still an episode: it is counted as empty, not refused with its file.
  if (row.source === "message" || row.source === "text" || row.source === "json" || row.source === "fact_triple") return "episode";
  if (typeof row.content === "string") {
    if (typeof row.source === "string") return "episode";
    if (typeof row.role === "string" || typeof row.role_type === "string") return "message";
    return "legacy_fact";
  }
  if (typeof row.observation === "string") return "derived";
  if (typeof row.summary === "string" || Array.isArray(row.labels)) return "derived";
  if (Array.isArray(row.messages)) return "thread";
  if (typeof row.thread_id === "string") return "thread";
  if (typeof row.user_id === "string" && (row.email !== undefined || row.first_name !== undefined || row.last_name !== undefined || row.uuid !== undefined || row.metadata !== undefined)) return "user";
  if (typeof row.graph_id === "string" && typeof row.uuid === "string") return "graph";
  return "unknown";
}

const isEdge = (row: unknown) => kindOf(row) === "edge";

const ENVELOPE_KEYS = ["items", "messages", "threads", "sessions", "users", "edges", "facts", "episodes", "nodes"];

/**
 * A saved response (a page) rather than a row: several pages can be saved together as one JSON array. A row is never
 * one, even when it has a list of its own: every edge carries `episodes`, the uuids of the episodes it came from.
 */
function isEnvelope(value: unknown): value is Fields {
  if (!isObject(value) || typeof value.fact === "string" || typeof value.content === "string") return false;
  return ENVELOPE_KEYS.some((name) => Array.isArray(value[name]));
}

/** Users and threads found in any of the files, so the others can name their owner. */
export function zepOwnerMap(roots: readonly unknown[]): ZepOwnerMap {
  const users = new Map<string, string>();
  const threads = new Map<string, { id?: string; user?: string }>();
  const graphs = new Map<string, string>();
  const graphRows: Fields[] = [];
  // Users first, so that threads and graphs that name a user by uuid (v4) find the user's id.
  const visitUser = (row: unknown) => {
    if (!isObject(row)) return;
    const user = text(row.user_id);
    if (kindOf(row) !== "user" || user === undefined) return;
    if (text(row.uuid) !== undefined) users.set(row.uuid as string, user);
    if (text(row.graph_uuid) !== undefined) graphs.set(row.graph_uuid as string, user);
  };
  const visit = (row: unknown) => {
    if (!isObject(row)) return;
    const user = text(row.user_id) ?? (text(row.user_uuid) === undefined ? undefined : users.get(row.user_uuid as string));
    if (kindOf(row) === "graph") graphRows.push(row);
    if (kindOf(row) === "thread") {
      const id = text(row.thread_id) ?? text(row.session_id);
      for (const key of [text(row.uuid), text(row.thread_uuid), id]) {
        if (key === undefined) continue;
        // A page of messages names its thread without its user: it must not hide what a thread list said.
        const known = threads.get(key);
        threads.set(key, { ...known, ...(id === undefined ? {} : { id }), ...(user === undefined ? {} : { user }) });
      }
      if (user !== undefined && text(row.graph_uuid) !== undefined) graphs.set(row.graph_uuid as string, user);
    }
  };
  const walk = (root: unknown, each: (row: unknown) => void): void => {
    if (Array.isArray(root)) {
      for (const row of root) (isEnvelope(row) ? walk(row, each) : each(row));
      return;
    }
    if (!isObject(root)) return;
    each(root);
    for (const name of ["items", "users", "threads", "sessions", "graphs"]) if (Array.isArray(root[name])) for (const row of root[name] as unknown[]) each(row);
  };
  for (const root of roots) walk(root, visitUser);
  for (const root of roots) walk(root, visit);
  for (const graph of graphRows) {
    const owner = (text(graph.user_uuid) === undefined ? undefined : users.get(graph.user_uuid as string)) ?? `graph:${graph.graph_id as string}`;
    if (!graphs.has(graph.uuid as string)) graphs.set(graph.uuid as string, owner);
  }
  return { users, threads, graphs };
}

/** A thread id from a file name the README's recipe gives a page: `thread-<thread id>-<cursor>` gives the thread id. */
function threadIdOfName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const match = /^thread-(.+)-\d+$/u.exec(name);
  return match?.[1] ?? name;
}

/**
 * The user a bare edge list belongs to, from the name the README's recipe gives it (`edges-<user id>-<n>`): a v3
 * edge names no user, and its response no owner.
 */
function edgeOwnerOfName(name: string | undefined): string | undefined {
  return name === undefined ? undefined : /^edges-(.+)-\d+$/u.exec(name)?.[1];
}

/** File names that say what a Graphiti REST response holds, not which group it belongs to. */
const GRAPHITI_GENERIC_NAMES = new Set(["facts", "fact", "episodes", "episode", "edges", "edge", "entities", "entity", "graphiti", "search", "get-memory", "memory", "memories", "dump", "graphiti-dump", "export", "data", "rows", "list", "response", "results"]);

/**
 * The group a Graphiti REST file belongs to, from its name: the README's recipe saves a facts response as
 * `<group_id>.json` (a `-facts` or `-episodes` ending is allowed), because the facts themselves name no group. A
 * generic name (`facts.json`) names no group either; those facts need `--owner`, and are refused without it.
 */
const GRAPHITI_FACT_NEEDS_OWNER =
  "These Graphiti facts name no group, and the file name gives none either: save the response as `<group_id>.json`, or pass `--owner <group_id>`.";

function graphitiOwnerOfName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const group = name.replace(/-(?:facts|episodes)$/iu, "");
  return group === "" || GRAPHITI_GENERIC_NAMES.has(group.toLowerCase()) ? undefined : group;
}

/** Flat string, number and boolean attributes of an edge, as `source_attr_<name>` provenance. */
function attributesOf(row: Fields): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObject(row.attributes)) return out;
  for (const [key, value] of Object.entries(row.attributes)) {
    const name = key.toLowerCase().replace(/[^a-z0-9_.-]+/gu, "_").replace(/^_+|_+$/gu, "");
    if (name === "") continue;
    const flat = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
    if (flat !== undefined && flat.trim() !== "") out[`source_attr_${name}`.slice(0, 64)] = flat;
  }
  return out;
}

interface Thread {
  /** Where in the plan its conversation goes: before the item that had this index when its first page was read. */
  readonly slot: number;
  owner: string | undefined;
  readonly messages: PlanMessage[];
  readonly speakers: Set<string>;
}

class Reader {
  readonly skipped = new SkipLog();
  readonly items: PlanItem[] = [];
  readonly notes: string[] = [];
  readonly pages: PageCount[] = [];
  readonly nodeNames = new Map<string, string>();
  /** Threads by id, filled from every page of every file, written out by {@link flush}. */
  private readonly threads = new Map<string, Thread>();
  private readonly source: Source;

  constructor(private readonly options: ZepOptions) {
    this.source = options.flavour === "graphiti" ? "graphiti" : "zep";
  }

  ownerOf(...holders: (Fields | undefined)[]): string | undefined {
    for (const holder of holders) {
      if (holder === undefined) continue;
      if (this.source === "graphiti") {
        const group = text(holder.group_id);
        if (group !== undefined) return group;
        continue;
      }
      const user = text(holder.user_id);
      if (user !== undefined) return user;
      const uuid = text(holder.user_uuid);
      if (uuid !== undefined) return this.options.owners?.users.get(uuid) ?? uuid;
      const thread = text(holder.thread_uuid) ?? text(holder.thread_id);
      const mapped = thread === undefined ? undefined : this.options.owners?.threads.get(thread)?.user;
      if (mapped !== undefined) return mapped;
      const graph = text(holder.graph_uuid);
      const graphOwner = graph === undefined ? undefined : this.options.owners?.graphs?.get(graph);
      if (graphOwner !== undefined) return graphOwner;
    }
    for (const holder of holders) {
      const graph = holder === undefined ? undefined : (text(holder.graph_id) ?? text(holder.group_id));
      if (graph !== undefined) return `graph:${graph}`;
    }
    return undefined;
  }

  messagesOf(list: readonly unknown[], speakers: Set<string>): PlanMessage[] {
    const messages: PlanMessage[] = [];
    for (const row of list) {
      if (!isObject(row)) {
        this.skipped.add("not_an_object");
        continue;
      }
      // v3 and v4 have the kind of speaker in `role` and a display name in `name`; v2 had the kind in `role_type`
      // and the display name in `role`.
      const named = text(row.role_type) ?? text(row.role) ?? "";
      const display = text(row.name) ?? (text(row.role_type) === undefined ? undefined : text(row.role));
      const lower = named.toLowerCase();
      const content = text(row.content);
      if (content === undefined) {
        this.skipped.add("empty");
        continue;
      }
      if (DROPPED_ROLES.has(lower)) {
        this.skipped.add(`message_role_${lower}`);
        continue;
      }
      const timestamp = instant(row.reference_time) ?? instant(row.created_at);
      const id = text(row.uuid) ?? text(row.id);
      if (display !== undefined) speakers.add(display);
      messages.push({ role: ROLES[lower] ?? (named === "" ? "user" : named), content, ...(timestamp === undefined ? {} : { timestamp }), ...(id === undefined ? {} : { id }) });
    }
    return messages;
  }

  facts(list: readonly unknown[], owner: string | undefined, restFacts = false): void {
    list.forEach((raw, index) => {
      const row = typeof raw === "string" ? { fact: raw } : raw;
      if (!isObject(row)) return this.skipped.add("not_an_object");
      const body = text(row.fact) ?? text(row.content);
      if (body === undefined) return this.skipped.add("empty");
      const id = text(row.uuid);
      // Only a REST facts row with no `group_id` key at all takes the file name or `--owner` (and is refused
      // without either); a present-but-empty `group_id` is Graphiti's default group, filed ownerless.
      const namesGroup = this.source === "graphiti" && "group_id" in row;
      const factOwner = namesGroup ? text(row.group_id) : (this.ownerOf(row) ?? owner ?? (restFacts ? this.options.owner : undefined));
      const needsOwner = restFacts && !namesGroup && factOwner === undefined;
      const subject = text(row.source_name) ?? text(row.source_node_name) ?? this.nodeNames.get(text(row.source_node_uuid) ?? "");
      const object = text(row.target_name) ?? text(row.target_node_name) ?? this.nodeNames.get(text(row.target_node_uuid) ?? "");
      const meta = compact({
        source_kind: text(row.name),
        source_subject: subject,
        source_object: object,
        source_created_at: instant(row.created_at),
        source_episodes: strings(row.episode_uuids ?? row.episodes).slice(0, 8),
        ...attributesOf(row),
      });
      const ended = instant(row.invalid_at) ?? instant(row.expired_at);
      if (ended !== undefined || text(row.invalid_at) !== undefined || text(row.expired_at) !== undefined) {
        if (this.options.includeHistory !== true) return this.skipped.add("fact_no_longer_valid");
        if (needsOwner) throw new Error(GRAPHITI_FACT_NEEDS_OWNER);
        const date = (ended ?? "").slice(0, 10);
        this.items.push(
          textItem(this.source, id === undefined ? undefined : `history\u0000${id}`, `Earlier fact (ended ${date === "" ? "unknown date" : date})`, body.trim(), {
            sourceId: id,
            owner: factOwner,
            occurredAt: instant(row.valid_at) ?? instant(row.created_at),
            meta: { ...meta, source_kind: "earlier_fact" },
          }),
        );
        return;
      }
      if (needsOwner) throw new Error(GRAPHITI_FACT_NEEDS_OWNER);
      this.items.push(
        statement(this.source, id, body.trim(), {
          owner: factOwner,
          occurredAt: instant(row.valid_at) ?? instant(row.created_at),
          label: this.source === "graphiti" ? "Graphiti fact" : "Zep fact",
          meta,
          legacyId: `fact-${String(index)}`,
        }),
      );
    });
  }

  episodes(list: readonly Fields[], owner: string | undefined, edgesPresent: boolean): void {
    // A present-but-empty `group_id` names the default group: ownerless, never the file name's group.
    const episodeOwner = (row: Fields) => (this.source === "graphiti" && "group_id" in row ? text(row.group_id) : (this.ownerOf(row) ?? owner));
    const chats = new Map<string, { owner: string | undefined; rows: Fields[] }>();
    list.forEach((row, index) => {
      const body = text(row.content);
      if (body === undefined) return this.skipped.add("empty");
      if (row.source === "message") {
        // In Zep a message episode of a thread repeats the thread, which is imported. One added to a graph directly
        // (graph.add with type "message") exists nowhere else, and is kept like a Graphiti chat.
        if (this.source !== "graphiti" && (text(row.thread_id) !== undefined || text(row.thread_uuid) !== undefined)) return this.skipped.add("episode_of_a_thread_message");
        const group = episodeOwner(row) ?? "default";
        const chat = chats.get(group) ?? { owner: episodeOwner(row), rows: [] };
        chat.rows.push(row);
        chats.set(group, chat);
        return;
      }
      if (row.source === "fact_triple" && edgesPresent) return this.skipped.add("fact_triple");
      const id = text(row.uuid) ?? `episode-${String(index)}`;
      const occurredAt = instant(row.valid_at) ?? instant(row.reference_time) ?? instant(row.created_at);
      const described = text(row.source_description) ?? text(row.name);
      const label = this.source === "graphiti" ? "Graphiti episode" : "Zep episode";
      this.items.push(
        textItem(this.source, id, `${label}: ${described ?? Array.from(body.trim().split("\n", 1)[0] ?? "").slice(0, 80).join("")}`, body, {
          owner: episodeOwner(row),
          occurredAt,
          meta: compact({ source_kind: text(row.source), source_created_at: instant(row.created_at) }),
          legacyKey: keyOf(this.source, "text", id, body),
        }),
      );
    });
    for (const [group, chat] of chats) {
      const ordered = [...chat.rows].sort((left, right) => (instant(left.valid_at) ?? instant(left.created_at) ?? "").localeCompare(instant(right.valid_at) ?? instant(right.created_at) ?? ""));
      const messages: PlanMessage[] = ordered.flatMap((row) => {
        const content = row.content as string;
        const split = content.indexOf(": ");
        const head = split > 0 ? content.slice(0, split) : "";
        const usable = head !== "" && Array.from(head).length <= 128 && !/[\r\n]/u.test(head);
        // Graphiti's POST /messages writes the speaker as `name(role)`, or `(role)` with no name.
        const typed = usable ? /^(.+?)?\((user|human|assistant|ai|system|tool|function|norole)\)$/iu.exec(head.trim()) : null;
        if (typed !== null && (typed[2] as string).toLowerCase() === "system") {
          this.skipped.add("message_role_system");
          return [];
        }
        const named = typed === null ? (usable ? head : "user") : (text(typed[1]) ?? (typed[2] as string).toLowerCase());
        const role = ROLES[named.toLowerCase()] ?? named;
        const timestamp = instant(row.valid_at) ?? instant(row.created_at);
        const id = text(row.uuid);
        return [{ role, content: usable ? content.slice(split + 2) : content, ...(timestamp === undefined ? {} : { timestamp }), ...(id === undefined ? {} : { id }) }];
      });
      if (this.source === "graphiti") this.items.push(...conversation(this.source, `graphiti-${group}`, messages, { owner: chat.owner, title: `Graphiti group ${group}` }));
      else this.items.push(...conversation(this.source, `zep-graph-${group}`, messages, { owner: chat.owner, title: `Zep graph messages ${group}` }));
    }
  }

  thread(holder: Fields, list: readonly unknown[], fallbackId: string | undefined, owner: string | undefined, inBundle: boolean): void {
    const first = list.find((row): row is Fields => isObject(row) && (text(row.thread_uuid) !== undefined || text(row.thread_id) !== undefined));
    const uuid = text(holder.thread_uuid) ?? text(first?.thread_uuid);
    const mapped = uuid === undefined ? undefined : this.options.owners?.threads.get(uuid)?.id;
    const id =
      text(holder.thread_id) ?? text(holder.session_id) ?? text(holder.thread_uuid) ?? text(holder.uuid) ?? text(holder.id) ?? text(first?.thread_id) ?? mapped ?? uuid ?? fallbackId;
    const speakers = new Set<string>();
    const messages = this.messagesOf(list, speakers);
    if (messages.length === 0) {
      if (list.length === 0 || inBundle) this.skipped.add("empty_thread");
      return;
    }
    if (id === undefined) {
      throw new Error("A Zep thread in the file has no id: give it `thread_id` (or `session_id`, `thread_uuid`, `uuid`, `id`), or import the file on its own so its name is used.");
    }
    const total = typeof holder.total_count === "number" ? holder.total_count : typeof holder.total_size === "number" ? holder.total_size : undefined;
    if (total !== undefined) this.pages.push({ scope: `zep thread ${id}`, what: `messages of thread ${id}`, total, rows: list.length });
    // Pages of one thread, in this file or another, become one conversation.
    const known = this.threads.get(id) ?? { slot: this.items.length, owner: undefined, messages: [], speakers: new Set<string>() };
    known.owner ??= this.ownerOf(holder, first) ?? owner;
    known.messages.push(...messages);
    for (const speaker of speakers) known.speakers.add(speaker);
    this.threads.set(id, known);
  }

  /** Writes out every thread read: its pages in time order, a message repeated by two pages once. */
  flush(): void {
    const at = new Map<number, PlanItem[]>();
    for (const [id, thread] of this.threads) {
      const seen = new Set<string>();
      const messages = thread.messages.filter((message) => {
        if (message.id === undefined) return true;
        if (seen.has(message.id)) {
          this.skipped.add("duplicate");
          return false;
        }
        seen.add(message.id);
        return true;
      });
      if (messages.every((message) => message.timestamp !== undefined)) messages.sort((left, right) => (left.timestamp as string).localeCompare(right.timestamp as string));
      const meta = compact({ source_speakers: [...thread.speakers].slice(0, 16) });
      at.set(thread.slot, [...(at.get(thread.slot) ?? []), ...conversation(this.source, `zep-${id}`, messages, { owner: thread.owner, title: `Zep thread ${id}`, meta })]);
    }
    this.threads.clear();
    const items = this.items.splice(0);
    for (const [index, item] of items.entries()) this.items.push(...(at.get(index) ?? []), item);
    this.items.push(...(at.get(items.length) ?? []));
  }

  /** A list whose rows may be of any kind. */
  list(holder: Fields, list: readonly unknown[], fallbackId: string | undefined, owner: string | undefined): void {
    for (const row of list) {
      if (isObject(row) && text(row.uuid) !== undefined && text(row.name) !== undefined && kindOf(row) === "derived") this.nodeNames.set(row.uuid as string, row.name as string);
    }
    const messages: unknown[] = [];
    const edges: unknown[] = [];
    const episodes: Fields[] = [];
    for (const row of list) {
      const kind = kindOf(row);
      if (kind === "message") messages.push(row);
      else if (kind === "edge") edges.push(row);
      else if (kind === "episode") episodes.push(row as Fields);
      else if (kind === "derived") this.skipped.add("zep_derived_summary");
      else if (kind === "user") this.skipped.add("zep_user_record");
      else if (kind === "graph") this.skipped.add("zep_graph_record");
      else if (kind === "thread") {
        const inner = (row as Fields).messages;
        if (Array.isArray(inner)) this.thread(row as Fields, inner, undefined, owner, true);
        else this.skipped.add("zep_thread_record");
      } else if (kind === "legacy_fact") edges.push(row);
      else this.skipped.add("unknown_row");
    }
    if (edges.length > 0) this.facts(edges, this.ownerOf(holder) ?? owner);
    if (episodes.length > 0) this.episodes(episodes, this.ownerOf(holder) ?? owner, edges.length > 0);
    // A flat list can hold messages of several threads: each thread is its own conversation, under its own owner.
    const byThread = new Map<string | undefined, unknown[]>();
    for (const row of messages) {
      const thread = text((row as Fields).thread_id) ?? text((row as Fields).thread_uuid);
      byThread.set(thread, [...(byThread.get(thread) ?? []), row]);
    }
    if ([...byThread.keys()].filter((thread) => thread !== undefined).length <= 1) {
      if (messages.length > 0) this.thread(holder, messages, fallbackId, owner, false);
      return;
    }
    for (const [thread, rows] of byThread) {
      if (thread === undefined) this.thread(holder, rows, fallbackId, owner, false);
      else this.thread({}, rows, undefined, this.ownerOf(holder) ?? owner, false);
    }
  }

  root(root: unknown, name: string | undefined): void {
    if (Array.isArray(root) && root.length > 0 && root.every(isEnvelope)) {
      for (const page of root) this.root(page, name);
      return;
    }
    if (Array.isArray(root)) {
      if (root.length > 0 && root.every((row) => kindOf(row) === "unknown")) throw new Error(`Not a ${this.source === "graphiti" ? "Graphiti" : "Zep"} list: expected messages, graph edges or episodes.`);
      this.list({}, root, threadIdOfName(name), edgeOwnerOfName(name));
      return;
    }
    if (!isObject(root)) throw new Error(`Not a ${this.source === "graphiti" ? "Graphiti" : "Zep"} response: expected a JSON object or array.`);
    const owner = this.ownerOf(root);
    const filenameOwner = this.source === "graphiti" ? graphitiOwnerOfName(name) : undefined;
    let read = false;
    if (Array.isArray(root.nodes)) {
      for (const node of root.nodes) if (isObject(node) && text(node.uuid) !== undefined && text(node.name) !== undefined) this.nodeNames.set(node.uuid as string, node.name as string);
    }
    for (const name of ["threads", "sessions"]) {
      const list = root[name];
      if (!Array.isArray(list)) continue;
      read = true;
      for (const holder of list) {
        if (!isObject(holder)) {
          this.skipped.add("not_an_object");
          continue;
        }
        const inner = Array.isArray(holder.messages) ? holder.messages : Array.isArray(holder.items) ? holder.items : undefined;
        if (inner === undefined) this.skipped.add("zep_thread_record");
        else this.thread(holder, inner, undefined, owner, true);
      }
    }
    if (Array.isArray(root.users)) {
      read = true;
      this.skipped.add("zep_user_record", root.users.length);
    }
    if (Array.isArray(root.messages)) {
      read = true;
      this.thread(root, root.messages, threadIdOfName(name), owner, false);
    }
    for (const key of ["edges", "facts", "relevant_facts"]) {
      const list = root[key];
      if (!Array.isArray(list)) continue;
      read = true;
      // The oldest responses list facts as plain strings. Only a Graphiti REST `{"facts": [...]}` response takes
      // its group from the file name; every other list keeps the owner its rows name (empty: the default group).
      const restFacts = this.source === "graphiti" && key === "facts";
      this.facts(
        list.filter((row) => {
          const keep = typeof row === "string" || isEdge(row) || kindOf(row) === "legacy_fact";
          if (!keep) this.skipped.add("unknown_row");
          return keep;
        }),
        restFacts ? (owner ?? filenameOwner) : owner,
        restFacts,
      );
    }
    if (Array.isArray(root.episodes)) {
      read = true;
      const rows = root.episodes.filter((row): row is Fields => {
        if (!isObject(row)) this.skipped.add("not_an_object");
        return isObject(row);
      });
      this.episodes(rows, owner, Array.isArray(root.edges) && root.edges.length > 0);
    }
    if (Array.isArray(root.items)) {
      read = true;
      this.list(root, root.items, threadIdOfName(name), owner);
      const total = typeof root.total_size === "number" ? root.total_size : undefined;
      const isThread = root.items.some((row) => kindOf(row) === "message");
      if (total !== undefined && !isThread) this.pages.push({ scope: `zep list ${text(root.graph_id) ?? text(root.user_id) ?? "graph"}`, what: "rows", total, rows: root.items.length });
    }
    if (Array.isArray(root.nodes)) {
      read = true;
      this.skipped.add("zep_derived_summary", root.nodes.length);
    }
    if (typeof root.summary === "string" || isObject(root.summary)) {
      read = true;
      this.skipped.add("zep_derived_summary");
    }
    if (!read) {
      const kind = kindOf(root);
      if (kind === "derived" || kind === "user" || kind === "thread" || kind === "graph") {
        this.skipped.add(kind === "user" ? "zep_user_record" : kind === "thread" ? "zep_thread_record" : kind === "graph" ? "zep_graph_record" : "zep_derived_summary");
        return;
      }
      throw new Error(`Not a ${this.source === "graphiti" ? "Graphiti" : "Zep"} response: expected \`messages\`, \`items\`, \`threads\`, \`edges\`, \`facts\` or \`episodes\`.`);
    }
    if (typeof root.next_cursor === "string" && root.next_cursor !== "") {
      this.notes.push("The file is one page of a longer list (`next_cursor` is set): export the other pages too.");
    }
  }
}

export function planZep(root: unknown, options: ZepOptions = {}): Plan {
  return planZepFiles([{ root, name: options.name }], options);
}

/**
 * The files of one import read together: pages of one thread in several files become one conversation. A file that
 * cannot be read is named in the error.
 */
export function planZepFiles(files: readonly { readonly root: unknown; readonly name?: string | undefined; readonly path?: string | undefined }[], options: Omit<ZepOptions, "name"> = {}): Plan {
  const reader = new Reader(options);
  for (const { root, name, path } of files) {
    if (options.flavour === "graphiti" && Array.isArray(root)) {
      // A dump is rows of three kinds; node names are read first, so facts can name both sides.
      for (const row of root) if (isObject(row) && text(row.uuid) !== undefined && text(row.name) !== undefined && kindOf(row) === "derived") reader.nodeNames.set(row.uuid as string, row.name as string);
    }
    try {
      reader.root(root, name);
    } catch (error) {
      if (path === undefined || !(error instanceof Error)) throw error;
      throw new Error(error.message.startsWith(path) ? error.message : `${path}: ${error.message}`);
    }
  }
  reader.flush();
  const plan = finish(options.flavour === "graphiti" ? "graphiti" : "zep", reader.items, reader.skipped, reader.notes);
  return reader.pages.length === 0 ? plan : { ...plan, pages: reader.pages };
}

export function planGraphiti(root: unknown, options: Omit<ZepOptions, "flavour"> = {}): Plan {
  return planZep(root, { ...options, flavour: "graphiti" });
}
