/**
 * The Knowledge page's view of the API: every request and response shape it uses, in one file.
 *
 * The knowledge reads (`map`, `items`, `get`, `aggregate`) and the source dossier are behind the deployment switch
 * `MIRABASE_KNOWLEDGE_MAP`, spec `schema/developer/knowledge.tsp`. The types below are that spec, trimmed to the fields
 * the page reads.
 *
 * What the page shows is decided in two steps (`KnowledgeAccess`):
 * 1. The deployment's feature list (`Api.features`, from `/.well-known/mirabase`). Without `knowledge_map` the page
 *    asks for none of these reads and shows none of the parts that depend on them: a route that does not exist is not
 *    offered as a request to copy either.
 * 2. With `knowledge_map`, the map is read once. A console session may read the map, the item list, one item (without
 * Where a session's `window` is forced to 0 and the semantic `query` is
 *    refused: the page sends `window=0` and the literal `q` only). If the map still answers 403 `api_key_required`
 *    (an engine that has the feature but not the session routes), the page says so in one line and shows no part
 *    that depends on the map.
 *
 * Session-readable everywhere, and used in every mode: `GET /v2/spaces/{id}/processing` (the strip and the pipeline),
 * `GET /v2/entries?state=failed` (failed sources), `POST /v2/retrieval/context` (Inspect).
 */
import type { ProposalStatus } from "./access-api.ts"
import { ApiError, type Api } from "./api.ts"
import type { Entry, Memory } from "./space-data.ts"

/**
 * none to table aggregates, even where it may read the map. Both stay disabled in the console, with a request to copy.
 */
export const SESSION_EVIDENCE_WINDOW = false
export const SESSION_TABLE_AGGREGATE = false

/** Counts from the server stop at this value; a field that reached it is listed in `capped`. */
export const COUNT_CAP = 10_000

/** A page of items is at most this long (the route's own limit). */
export const PAGE_LIMIT = 50

/** The deployment feature (`/.well-known/mirabase`, `features`) every knowledge read and the dossier depend on. */
export const KNOWLEDGE_MAP_FEATURE = "knowledge_map"
/** Topics in the map (`map.topics`); without it the map has no such field. */
export const KNOWLEDGE_TOPICS_FEATURE = "knowledge_topics"
/** Task records (`POST /v2/spaces/{id}/tasks`, files under `/.mirabase/tasks/`). */
export const EXPERIENCE_FEATURE = "experience"
/** `GET /v2/memories/{id}/related`. */
export const MEMORY_LINKING_FEATURE = "memory_linking"
/** `GET /v2/spaces/{id}/profile`. */
export const MEMORY_PROFILE_FEATURE = "memory_profile"

/**
 * `off`: the deployment does not have the knowledge map. `session`: it has, and the reads answer 403
 * `api_key_required` to this console session. `key`: they answer.
 */
export type KnowledgeAccess = "off" | "session" | "key"

// ---- map: GET /v2/spaces/{space_id}/knowledge ----

export const SOURCE_KINDS = ["document", "table", "web_page", "pdf", "slides", "image", "audio", "video", "text"] as const

export type Coverage = {
  /** `off` (what an unrestricted admin sees) and `unavailable` (everyone else) both mean no facts are extracted. */
  readonly extraction: "on" | "off" | "unavailable"
  /** Documents facts should be extracted from. */
  readonly sources: number
  readonly extracted: number
  readonly pending: number
  readonly failed: number
  readonly skipped: number
  readonly oldest_pending_at?: string
  /** Extraction is paused for the account until then (quota). Only to callers who may see account state. */
  readonly paused_until?: string
}

export type TableItem = {
  /** `table:<entry_id>:<sheet index>`. */
  readonly id: string
  readonly type: "table"
  readonly entry_id: string
  readonly version_id: string
  readonly path?: string
  readonly sheet?: string
  /** Data rows; the header row is not counted. */
  readonly rows: number
  readonly columns: number
  /** Header names, or column letters when no header row was detected. */
  readonly column_names: readonly string[]
  readonly header_detected: boolean
  readonly written_at?: string
}

export type KnowledgeMap = {
  readonly space_id: string
  readonly map_id: string
  /** The latest write or fact among what the map counts. Absent on an empty Space. */
  readonly as_of?: string
  readonly coverage: Coverage
  readonly sources: {
    readonly files: number
    /** Byte-identical copies, a copy and its origin, a document and its replacement count once. */
    readonly independent: number
    readonly last_written_at?: string
    readonly kinds: Readonly<Record<string, number>>
    readonly folders: readonly { readonly path: string; readonly count: number }[]
  }
  readonly facts: { readonly count: number }
  readonly tables: { readonly count: number; readonly items: readonly TableItem[] }
  readonly attention: { readonly failed: number; readonly duplicate_groups: number; readonly superseded: number; readonly not_extracted: number }
  /** Only on deployments with `knowledge_topics`: the groupings the service computed, as this caller may see them. */
  readonly topics?: { readonly count: number; readonly items: readonly KnowledgeTopic[] }
  /** Count fields that reached 10,000 and read as 10,000, such as `facts.count`. */
  readonly capped?: readonly string[]
  readonly truncated: boolean
}

/**
 * A topic of the map. A topic is a grouping the service computed; its name is not a statement of any source.
 * `label_source`: `model` (generated from the topic's sources), `owner` (set by the Space owner), `neutral` (a stand-in
 * built from the titles this caller can read). The page marks `model` and `neutral` names as generated.
 */
export type KnowledgeTopic = {
  /** `kt_…`. Not a knowledge item id. */
  readonly id: string
  readonly label: string
  readonly label_source: "model" | "owner" | "neutral"
  /** Generated with a `model` label; only with `view=full`. */
  readonly description?: string
  /**
   * Counts over what this caller can read. A topic is a group of facts: `facts` is its fact statements, `files` the
   * distinct source files of those facts, and `sources` the independent ones among them (identical bytes count once).
   * An engine from before fact topics grouped files and sends no `facts`; the page then sizes topics by `files`.
   */
  readonly sources: number
  readonly files: number
  readonly facts?: number
}

// ---- items: GET /v2/spaces/{space_id}/knowledge/items ----

/** The dates of a fact, kept apart (§7.2). `stated_date` only when the quote itself names that day. */
export type FactDates = {
  readonly stated_date?: string
  readonly occurred_at?: string
  /** When the source was written. Never shown as when the fact took effect. */
  readonly written_at?: string
}

export type FactItem = {
  /** `fact:<memory_id>`. */
  readonly id: string
  readonly type: "fact"
  readonly memory_id: string
  readonly text: string
  readonly kind: string
  readonly status: "confirmed" | "candidate"
  readonly sources: { readonly files: number; readonly independent: number }
  /** A short quote from one source. Which source it is from is in the evidence (`get`). */
  readonly quote?: string
  readonly dates: FactDates
  readonly evidence_ref?: string
  /** Only when the list was read for one topic (`topic=`): the source files of the fact this caller can read, at most five. */
  readonly files?: readonly { readonly entry_id: string; readonly path?: string }[]
}

export const ATTENTION_KINDS = ["failed", "duplicate", "superseded", "not_extracted"] as const
export type AttentionKind = (typeof ATTENTION_KINDS)[number]

export type AttentionItem = {
  /** `attention:<kind>:<entry_id>`. */
  readonly id: string
  readonly type: "attention"
  readonly kind: AttentionKind
  readonly entry_id: string
  readonly path?: string
  /** `duplicate`: the other documents with the same bytes. `superseded`: the one that replaced it (only when readable). */
  readonly related?: readonly { readonly entry_id: string; readonly path?: string }[]
  /** `not_extracted`: where extraction stands. */
  readonly extraction?: "pending" | "failed" | "skipped"
}

export type KnowledgeItem = FactItem | TableItem | AttentionItem

export type ItemType = "fact" | "table" | `attention:${AttentionKind}`

export type ItemPage<T extends KnowledgeItem> = {
  readonly data: readonly T[]
  readonly next_cursor?: string
  readonly truncated?: boolean
  /** The list reached 10,000 items and stops there. */
  readonly capped?: true
}

export type ItemQuery = {
  /** Literal match, case-insensitive. */
  readonly q?: string
  /** Facts only: statements that carry a number. */
  readonly figures?: boolean
  readonly kind?: string
  readonly sort?: "sources" | "recent"
  readonly cursor?: string
  /** Facts only: the facts of this topic (`kt_…`). */
  readonly topic?: string
}

// ---- get: GET /v2/knowledge/items/{id} ----

export type Evidence = {
  readonly evidence_id: string
  readonly entry_id: string
  readonly version_id: string
  readonly path?: string
  readonly quote?: string
  readonly char_start?: number
  readonly char_end?: number
  readonly window_before?: string
  readonly window_after?: string
  /** The quote is not in the newest version of its source. */
  readonly stale: boolean
}

export type FactDetail = FactItem & { readonly evidence?: readonly Evidence[] }

export type ColumnType = {
  readonly name: string
  readonly letter: string
  /** `number`, `date`, `text`, `empty`, `number_malformed`, `date_malformed`. */
  readonly type: string
  readonly unit?: string
  readonly currency?: string
}

export type TableDetail = TableItem & { readonly column_types?: readonly ColumnType[] }

// ---- aggregate: POST /v2/spaces/{space_id}/knowledge/tables/{entry_id}/aggregate ----

export const AGGREGATE_OPS = ["sum", "count", "average", "max", "min"] as const
export type AggregateOp = (typeof AGGREGATE_OPS)[number]

export type AggregateRequest = {
  readonly version_id?: string
  readonly sheet?: string | number
  readonly op: AggregateOp
  readonly column?: string
  readonly filter?: readonly { readonly column: string; readonly equals: readonly string[] }[]
  readonly group_by?: string
}

// ---- dossier: GET /v2/entries/{entry_id}/dossier ----

/**
 * A version that was written as a proposal (an agent that writes in proposal mode), with the state of that proposal in
 * the words of `GET /v2/proposals`. Such a version is never the current one and is never restored: an approved
 * proposal makes a new current version of its own, and its first version stays in the list as `approved`. Only the
 * Space owner and the agent that wrote it are sent these versions.
 */
export type VersionProposal = { readonly id: string; readonly status: ProposalStatus }

export type DossierVersion = {
  readonly version_id: string
  readonly written_at: string
  /** Present when the version was written as a proposal (`VersionProposal`). */
  readonly proposal?: VersionProposal
  /**
   * Proposed, not in the API yet: how this version was written. `patch` is `PATCH files`
   * (find-and-replace edits), `rewrite` a whole new body. The Files page's version timeline draws it only when present.
   */
  /**
   * How the version's bytes were written (live since 2026-12-04, `entries/version-edit.ts`): `create` the first version,
   * `patch` a partial edit (`PATCH files`), `rewrite` a whole new original. Absent on older versions ("unknown").
   */
  readonly edit?: {
    readonly kind: "create" | "patch" | "rewrite"
    readonly edits?: number
    readonly bytes_changed?: number
    readonly size_bytes?: number
    readonly previous_size_bytes?: number
  }
  readonly operation: string
  readonly session_id?: string
  /** The writer's principal and key: only to an admin, or to the caller for its own versions (`source-dossier.ts`). */
  readonly principal_id?: string
  readonly key_id?: string
  readonly key_name?: string
  readonly client?: string
  readonly client_name?: string
  readonly client_version?: string
  /**
   * Who wrote it, from the file's version list (`ListedVersion.written_by`), joined in by version id where the console
   * may read that list. Absent when it was not read; `null` when the engine did not record the writer.
   */
  readonly written_by?: VersionWrittenBy | null
}

/**
 * Who wrote a version (`GET /v2/entries/{id}/versions`, `written_by`). Everyone who reads the Space gets the
 * connection's name; the key, the client and its version only an admin. `writer_name` is `null` when the write came
 * through no key (a person in a session). The engine does not record which model wrote a version, so none is shown.
 */
export type VersionWrittenBy = {
  readonly writer_name: string | null
  readonly connection_id?: string
  readonly key_id?: string
  readonly client?: string
  readonly client_name?: string
  readonly client_version?: string
}

/** A version as `GET /v2/entries/{id}/versions` lists it (`DevVersion`), the fields the history draws. */
export type ListedVersion = {
  readonly id: string
  readonly created_at: string
  /** The version this one replaced; absent on the first version. */
  readonly updated_from?: string
  readonly status?: string
  readonly message?: string
  readonly edit?: DossierVersion["edit"]
  /** Who wrote it, where the engine records writers; `null` for a version written before it did. */
  readonly written_by?: VersionWrittenBy | null
  /** Only on a version written as a proposed change, which is never the file's current version. */
  readonly proposal?: VersionProposal
}

export type DossierProcessor = {
  readonly stage: string
  /** A neutral label such as `ocr`, `embedding:1024`, `distill`. Provider and model are hidden unless the deployment shows them. */
  readonly processor: string
  readonly calls: number
  readonly errors: number
  readonly outcome: "ok" | "error" | "partial"
  readonly latency_ms?: number
}

export type DossierJob = {
  readonly job_id: string
  readonly stage: string
  readonly status: "queued" | "running" | "succeeded" | "failed" | "cancelled"
  readonly attempts: number
  readonly queued_at: string
  readonly finished_at?: string
  readonly elapsed_ms?: number
  readonly error?: { readonly code: string; readonly message: string }
  readonly processors: readonly DossierProcessor[]
}

export type DossierRelationRule =
  | "same_bytes" | "copy_of" | "copied_to" | "supersedes" | "superseded_by" | "derived_from" | "attachment_of" | "has_attachment"
  | "same_session" | "shared_facts"

export type DossierRelation = {
  readonly rule: DossierRelationRule
  readonly entry_id: string
  readonly version_id: string
  readonly title: string
  readonly path?: string
  readonly url?: string
  readonly shared_statements?: number
}

export type DossierUsageGroup = {
  /** The reader's principal and key: only to an admin, or to the caller for its own reads. */
  readonly principal_id?: string
  readonly key_id?: string
  readonly key_name?: string
  readonly client?: string
  readonly client_name?: string
  readonly count: number
  readonly last_at: string
}

export type Dossier = {
  readonly entry_id: string
  readonly space_id: string
  readonly version_id: string
  readonly stored_by: { readonly versions: number; readonly truncated?: true; readonly data: readonly DossierVersion[] }
  readonly metadata: {
    readonly title: string
    readonly path?: string
    readonly url?: string
    readonly source_type?: string
    readonly media_type: string
    readonly size_bytes?: number
    readonly labels: Readonly<Record<string, unknown>>
    readonly occurred_at?: string
    readonly memory_exclude: boolean
  }
  readonly processing: {
    readonly knowledge_state: "readable" | "searchable" | "indexed" | "failed"
    readonly jobs: readonly DossierJob[]
    readonly jobs_truncated?: true
    readonly outputs: {
      readonly chunks: number
      readonly pages?: number
      readonly ocr?: true
      readonly audio_seconds?: number
      readonly embedding_dimensions?: number
      readonly summary: "present" | "absent" | "withheld"
      readonly outline: number | "not_recorded" | "withheld"
      readonly tables?: readonly { readonly sheet?: string; readonly rows: number; readonly columns: number; readonly header_detected: boolean }[]
      readonly language?: string
      readonly facts: { readonly count: number; readonly confirmed: number; readonly candidate: number; readonly superseded: number }
    }
    readonly distill_coverage?: { readonly windows_distilled: number; readonly windows_total: number }
    readonly memory?: { readonly state: "pending" | "ready" | "skipped" | "failed"; readonly count?: number; readonly reason?: string }
  }
  readonly time: {
    readonly written_at?: string
    readonly modified_at?: string
    readonly occurred_at?: string
    readonly stated: { readonly document_date?: string; readonly in_text: readonly string[]; readonly scanned_chars: number } | { readonly withheld: true }
    readonly facts: { readonly with_valid_from: number; readonly with_valid_to: number; readonly superseded: number; readonly earliest_valid_from?: string; readonly latest_valid_to?: string }
  }
  readonly relations: readonly DossierRelation[]
  readonly relations_truncated?: true
  readonly usage: {
    readonly window_days: number
    /** `all`: every caller's use. `own`: only the caller's. */
    readonly scope: "all" | "own"
    readonly reads: { readonly total: number; readonly by: readonly DossierUsageGroup[] }
    readonly retrievals: { readonly total: number; readonly scanned: number; readonly scan_capped?: true; readonly by: readonly DossierUsageGroup[] }
    readonly memory_served?: { readonly count: number; readonly last_served_at?: string }
  }
}

// ---- profile: GET /v2/spaces/{space_id}/profile (feature `memory_profile`) ----

export const PROFILE_SECTIONS = ["identity", "preferences", "goals", "ways_of_working", "relationships"] as const
export type ProfileSectionName = (typeof PROFILE_SECTIONS)[number]

/** One line of a profile. It is a memory: `id` is a memory id. */
export type ProfileItem = {
  readonly id: string
  readonly text: string
  readonly kind: string
  /** `stated`: distilled from a source's own words. `written`: written directly by a person or an Agent. */
  readonly basis: "stated" | "written"
  readonly status: "confirmed" | "candidate"
  readonly attribute?: string
  readonly valid_from?: string
  readonly replaces?: { readonly id: string; readonly text: string }
  readonly sources: number
  readonly stale?: true
}

export type Profile = {
  readonly space_id: string
  readonly scope: "project" | "agent"
  readonly etag: string
  readonly updated_at?: string
  readonly tokens: number
  readonly sections: readonly { readonly name: ProfileSectionName; readonly title: string; readonly items: readonly ProfileItem[] }[]
  readonly truncated: boolean
}

// ---- related memories: GET /v2/memories/{memory_id}/related (feature `memory_linking`) ----

export type MemoryRelation = "updates" | "extends" | "derives" | "contradicts" | "supports" | "merged_from"

export type RelatedMemory = {
  readonly relation: MemoryRelation
  /** `out`: the memory asked about points at this one (for `updates`, this one is the older value). */
  readonly direction: "out" | "in"
  readonly origin: "rule" | "dream"
  readonly depth: number
  readonly memory: Memory
  readonly created_at?: string
}

export type RelatedMemories = { readonly memory_id: string; readonly data: readonly RelatedMemory[]; readonly has_more: boolean }

// ---- task records (feature `experience`): files under this directory, one per recorded task ----

export const TASKS_PATH = "/.mirabase/tasks/"

/** `/.mirabase/tasks/2026-11/task_<24 hex>.md`, also below a member's root. */
const TASK_FILE = /\/\.mirabase\/tasks\/(\d{4}-\d{2})\/(task_[0-9a-f]{24})\.md$/u

/** The month and id of a task record, from its path; `undefined` for any other file. */
export function taskOf(path: string): { readonly month: string; readonly id: string } | undefined {
  const found = TASK_FILE.exec(path)
  return found === null ? undefined : { month: found[1] ?? "", id: found[2] ?? "" }
}

// ---- Space processing: GET /v2/spaces/{space_id}/processing (session-readable, live) ----

export type SpaceProcessing = {
  readonly space_id: string
  readonly counts: { readonly queued: number; readonly processing: number; readonly searchable: number; readonly ready: number; readonly failed: number }
  readonly stages: { readonly queued: number; readonly extracting: number; readonly indexing: number; readonly enriching: number }
  readonly eta_seconds?: number
  readonly oldest_queued_seconds?: number
  readonly waiting_for_capacity: boolean
  readonly memory: { readonly pending: number; readonly eta_seconds?: number; readonly files: "index_only" | "distill" }
  readonly as_of: string
}

/** A failed source from `GET /v2/entries?state=failed` (session-readable), trimmed. */
export type FailedSource = {
  readonly id: string
  readonly title: string
  readonly url?: string
  readonly updated_at: string
  readonly file: { readonly path: string; readonly modified_at?: string } | null
  readonly knowledge: { readonly state: string; readonly error?: { readonly code: string; readonly message: string } }
}

// ---- context: POST /v2/retrieval/context (live, session-readable) ----

export type ContextFlag = { readonly type: "stale" | "superseded" | "conflict" | "agent_written" | "duplicate"; readonly citation_id?: string; readonly duplicate_of?: readonly string[] }

export type ContextItem = {
  readonly entry_id: string
  readonly version_id: string
  readonly title: string
  readonly text: string
  readonly citation_id: string
  readonly source: "memory" | "agent_profile" | "skills" | "files" | "changes" | "knowledge"
  readonly path?: string
  readonly url?: string
  readonly occurred_at?: string
  readonly modified_at?: string
  readonly stated_date?: string
  readonly flags?: readonly ContextFlag[]
  readonly memory_kind?: string
  readonly memory?: { readonly id: string; readonly kind: string; readonly text: string; readonly valid_to?: string; readonly replaced_by?: { readonly id: string; readonly text: string } }
  readonly detail: "full" | "pointer" | "card"
  readonly selected_by: string
  readonly newer_source?: string
}

export type ContextPack = {
  readonly pack_id: string
  readonly items: readonly ContextItem[]
  readonly tokens_used: number
  readonly budget_tokens: number
  readonly partial: boolean
  readonly route: {
    readonly tier: string
    readonly rules_fired: readonly string[]
    /** Per source: the budget it could use, the tokens it used (exact), and why it stopped. */
    readonly sources?: readonly { readonly source: string; readonly budget: number; readonly used: number; readonly picked: number; readonly omitted: number; readonly why: string }[]
    readonly unused_tokens?: number
  }
  readonly pending_processing?: unknown
}

export type InspectRequest = {
  readonly question: string
  readonly spaceId: string
  readonly tier: "fast" | "standard" | "deep"
  readonly budgetTokens?: number
}

/** The body the Inspect box sends. `render: "json"` and `detail: "full"`: the page lays out `items` itself. */
export function inspectBody(request: InspectRequest): Readonly<Record<string, unknown>> {
  return {
    task: request.question,
    space_ids: [request.spaceId],
    tier: request.tier,
    render: "json",
    detail: "full",
    ...(request.budgetTokens === undefined ? {} : { budget_tokens: request.budgetTokens }),
  }
}

// ---- the client ----

/** The query string of a list read: 50 per page, with the largest token budget so a page is not cut short. */
export function itemSearch(type: ItemType, query: ItemQuery = {}): string {
  const params = new URLSearchParams({ type, limit: String(PAGE_LIMIT), budget_tokens: "8000" })
  if (query.q !== undefined && query.q !== "") params.set("q", query.q)
  if (query.figures === true) params.set("figures", "true")
  if (query.kind !== undefined && query.kind !== "") params.set("kind", query.kind)
  if (query.sort !== undefined) params.set("sort", query.sort)
  if (query.cursor !== undefined) params.set("cursor", query.cursor)
  if (query.topic !== undefined) params.set("topic", query.topic)
  return params.toString()
}

async function errorOf(response: Response): Promise<ApiError> {
  try {
    const body = await response.json() as { error?: { code?: unknown; message?: unknown } }
    const { code, message } = body.error ?? {}
    if (typeof code === "string" && typeof message === "string") return new ApiError(response.status, code, message)
  } catch {
    // Falls through to the generic error.
  }
  return new ApiError(response.status, "unexpected_response", `unexpected response (${String(response.status)})`)
}

/** A read this console session cannot make here: Key-only (403), or the deployment does not have the route (404, 405). */
export function isUnavailable(error: unknown): boolean {
  return isKeyOnly(error) || (error instanceof ApiError && (error.status === 404 || error.status === 405))
}

/** The answer a console session gets from a Key-only route. */
export function isKeyOnly(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === "api_key_required"
}

// ---- entities: GET /v2/spaces/{space_id}/knowledge/entities, GET /v2/knowledge/entities/{entity_id} ----

export type KnowledgeEntity = {
  readonly id: string
  readonly name: string
  readonly kind?: string
  readonly fact_count: number
  readonly first_seen_at?: string
  readonly last_seen_at?: string
}

export type EntityPage = { readonly space_id: string; readonly data: readonly KnowledgeEntity[]; readonly next_cursor?: string; readonly capped?: true }

export type EntityFact = {
  readonly memory_id: string
  readonly space_id: string
  readonly text: string
  readonly kind: string
  readonly status: "confirmed" | "candidate"
  readonly quote?: string
  readonly source: { readonly entry_id: string; readonly path?: string }
  readonly first_seen_at?: string
  readonly last_seen_at?: string
}

export type EntityDetail = KnowledgeEntity & { readonly facts: readonly EntityFact[]; readonly next_cursor?: string }

/** Requests for the Knowledge page, over the console's own transport (the session cookie; the demo fetch in demo mode). */
export function knowledgeApi(api: Pick<Api, "baseUrl" | "fetch">) {
  const call = async <T>(path: string, init: { readonly method?: string; readonly body?: unknown } = {}): Promise<T> => {
    let response: Response
    try {
      response = await api.fetch(`${api.baseUrl}${path}`, {
        method: init.method ?? "GET",
        credentials: "include",
        ...(init.body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }),
      })
    } catch {
      throw new ApiError(0, "network_error", "could not reach the API")
    }
    if (!response.ok) throw await errorOf(response)
    return await response.json() as T
  }
  const space = (id: string) => `/v2/spaces/${encodeURIComponent(id)}`
  return {
    map: (spaceId: string) => call<KnowledgeMap>(`${space(spaceId)}/knowledge?view=full&budget_tokens=4000`),
    facts: (spaceId: string, query: ItemQuery) => call<ItemPage<FactItem>>(`${space(spaceId)}/knowledge/items?${itemSearch("fact", query)}`),
    tables: (spaceId: string, query: ItemQuery) => call<ItemPage<TableItem>>(`${space(spaceId)}/knowledge/items?${itemSearch("table", query)}`),
    attention: (spaceId: string, kind: AttentionKind, query: ItemQuery = {}) =>
      call<ItemPage<AttentionItem>>(`${space(spaceId)}/knowledge/items?${itemSearch(`attention:${kind}`, query)}`),
    /** Every quote behind a fact, without the window: a session's window is 0 whatever it asks for, so the page asks for 0. */
    fact: (id: string) => call<FactDetail>(`/v2/knowledge/items/${encodeURIComponent(id)}?view=evidence&window=${SESSION_EVIDENCE_WINDOW ? "300" : "0"}`),
    table: (id: string) => call<TableDetail>(`/v2/knowledge/items/${encodeURIComponent(id)}`),
    dossier: (entryId: string) => call<Dossier>(`/v2/entries/${encodeURIComponent(entryId)}/dossier`),
    /** One file's versions, newest first (`GET /v2/entries/{id}/versions`): the history where the dossier is not available. */
    versions: (entryId: string, cursor?: string) => call<{ readonly data: readonly ListedVersion[]; readonly next_cursor?: string }>(
      `/v2/entries/${encodeURIComponent(entryId)}/versions?limit=${String(PAGE_LIMIT)}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
    processing: (spaceId: string) => call<SpaceProcessing>(`${space(spaceId)}/processing`),
    failed: (spaceId: string, cursor?: string) => call<{ readonly data: readonly FailedSource[]; readonly next_cursor?: string }>(
      `/v2/entries?space_id=${encodeURIComponent(spaceId)}&state=failed&limit=${String(PAGE_LIMIT)}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
    inspect: (request: InspectRequest) => call<ContextPack>("/v2/retrieval/context", { method: "POST", body: inspectBody(request) }),
    /** The memories distilled from one source (`GET /v2/memories?entry_id=`, session-readable). */
    memoriesOf: (entryId: string, cursor?: string) => call<{ readonly data: readonly Memory[]; readonly next_cursor?: string }>(
      `/v2/memories?entry_id=${encodeURIComponent(entryId)}&limit=${String(PAGE_LIMIT)}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
    /** `memory_profile`: the standing memories about the person a Space is about, in sections. */
    profile: (spaceId: string) => call<Profile>(`${space(spaceId)}/profile`),
    /** `memory_linking`: the memories one memory replaced, was merged from, or shares a quote with. One hop. */
    related: (memoryId: string) => call<RelatedMemories>(`/v2/memories/${encodeURIComponent(memoryId)}/related?limit=20`),
    /**
     * Entities the Space's facts name (`knowledge_map`, live since 2026-12-04): listed only through facts the caller can
     * read. Today only conversation batches register entities; documents add none.
     */
    entities: (spaceId: string, limit = 20) => call<EntityPage>(`${space(spaceId)}/knowledge/entities?limit=${String(limit)}`),
    entity: (entityId: string, spaceId: string, cursor?: string) =>
      call<EntityDetail>(`/v2/knowledge/entities/${encodeURIComponent(entityId)}?space_id=${encodeURIComponent(spaceId)}&limit=20${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
    /** `experience`: task records are files under `/.mirabase/tasks/<yyyy-mm>/`; listed like any Entry, by path. */
    tasks: (spaceId: string, cursor?: string) => call<{ readonly data: readonly Entry[]; readonly next_cursor?: string }>(
      `/v2/entries?space_id=${encodeURIComponent(spaceId)}&q=${encodeURIComponent(TASKS_PATH)}&limit=${String(PAGE_LIMIT)}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
  }
}

export type KnowledgeApi = ReturnType<typeof knowledgeApi>

// ---- the one request the console builds and copies: a table aggregate ----

const AUTH = `-H "Authorization: Bearer $MIRABASE_API_KEY"`

/** The REST request and MCP arguments of an aggregate, for “Copy request”. The MCP tool takes no `version_id`. */
export function aggregateRequestText(baseUrl: string, spaceId: string, entryId: string, request: AggregateRequest): string {
  const { version_id: _version, ...mcp } = request
  return [
    `curl -X POST "${baseUrl}/v2/spaces/${spaceId}/knowledge/tables/${entryId}/aggregate" \\`,
    `  ${AUTH} -H "Content-Type: application/json" \\`,
    `  -d '${JSON.stringify(request)}'`,
    "",
    "# MCP: mira.knowledge.aggregate",
    JSON.stringify({ space_id: spaceId, entry_id: entryId, ...mcp }, null, 2),
  ].join("\n")
}
