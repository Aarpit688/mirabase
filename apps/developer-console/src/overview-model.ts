/**
 * What the Overview decides without rendering: the index status
 * beside the Space name and the one action it leads to, the links from recent activity to the record each item is
 * about, and the record a page has open in its address (`?select=memory:<id>`), so going into a detail and coming
 * back restores the view.
 */
import type { MessageKey } from "./i18n.ts"
import { acceptAddress } from "./nav.ts"
import type { Counts } from "./processing.ts"
import type { AuditEvent, Entry, KnowledgeState, Memory } from "./space-data.ts"

/** A record the console can open: a file on the Files page, a memory on the Memory page. */
export type RecordRef = { readonly kind: "file" | "memory"; readonly id: string }

/** `memory:<id>` / `file:<id>`: the value of `?select=` (Files, Memory) and `?node=` (Overview). */
export function recordParam(ref: RecordRef): string {
  return `${ref.kind}:${ref.id}`
}

/** The record in a `?select=` / `?node=` value; anything else is no record. */
export function parseRecordParam(value: string | null | undefined): RecordRef | undefined {
  if (value === null || value === undefined) return undefined
  const at = value.indexOf(":")
  if (at < 0) return undefined
  const kind = value.slice(0, at)
  const id = value.slice(at + 1)
  if ((kind !== "file" && kind !== "memory") || id === "") return undefined
  return { kind, id }
}

/** Where a record opens: its page, with the detail card of that record open. */
export function recordHref(ref: RecordRef): string {
  const page = ref.kind === "file" ? "/files" : "/memory"
  return `${page}?select=${encodeURIComponent(recordParam(ref))}`
}

/** One search parameter of the current address, read where there is one (not in the tests). */
export function readParam(name: string): string | null {
  if (typeof location === "undefined") return null
  return new URLSearchParams(location.search).get(name)
}

/** Sets or removes one search parameter in place (no history entry): a reload or a Back keeps the view. */
export function writeParam(name: string, value: string | undefined): void {
  if (typeof location === "undefined") return
  const url = new URL(location.href)
  if (url.searchParams.get(name) === (value ?? null)) return
  if (value === undefined) url.searchParams.delete(name)
  else url.searchParams.set(name, value)
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`)
  acceptAddress()
}

// ---- index status in the Overview header ----

export type IndexStatus = {
  /** Sources fully processed (indexed). */
  readonly indexed: number
  /** All sources the Space has. */
  readonly total: number
  readonly failed: number
  /** Still being processed: queued, parsing or parsed but not yet indexed. */
  readonly pending: number
}

export function indexStatusOf(counts: Counts): IndexStatus {
  const pending = counts.queued + counts.processing + counts.searchable
  return { indexed: counts.ready, total: pending + counts.ready + counts.failed, failed: counts.failed, pending }
}

/**
 * The one action the status leads to. `add`: opens the step that writes a first file with a key (the Cloud console, whose
 * session cannot write files). Where the console uploads files itself (`Edition.fileWrites`) an empty Space links to the
 * Files page instead.
 */
export type NextAction =
  | { readonly kind: "link"; readonly label: MessageKey; readonly href: string }
  | { readonly kind: "add"; readonly label: MessageKey }

/**
 * Failed sources first (they need someone), then the ones still processing, then, when all is indexed, the context an
 * agent receives. `pendingState` is the file state the Files page filters the pending ones by: the one most of the
 * loaded pending files are in.
 */
export function nextActionOf(status: IndexStatus, pendingState: KnowledgeState = "readable", uploads = false): NextAction {
  if (status.total === 0) return uploads ? { kind: "link", label: "overview.next.upload", href: "/files" } : { kind: "add", label: "overview.next.add" }
  if (status.failed > 0) return { kind: "link", label: "overview.next.failed", href: "/files?state=failed" }
  if (status.pending > 0) return { kind: "link", label: "overview.next.pending", href: `/files?state=${pendingState}` }
  return { kind: "link", label: "overview.next.context", href: "/context" }
}

/** The state most loaded unfinished files are in (stored, or parsed and waiting for the index). */
export function pendingStateOf(entries: readonly Pick<Entry, "knowledge">[]): KnowledgeState {
  let [stored, parsed] = [0, 0]
  for (const entry of entries) {
    if (entry.knowledge.state === "readable") stored += 1
    if (entry.knowledge.state === "searchable") parsed += 1
  }
  return parsed > stored ? "searchable" : "readable"
}

/**
 * How many files have arrived while no memory exists yet and some are still being processed: the Memory views say "N files
 * received, extracting" instead of "No memories match this filter". `undefined` when that is not the situation.
 */
export function extractingFiles(entries: readonly Pick<Entry, "knowledge">[], memories: number): number | undefined {
  if (memories > 0 || entries.length === 0) return undefined
  return entries.some((entry) => entry.knowledge.state === "readable" || entry.knowledge.state === "searchable") ? entries.length : undefined
}

/** The tone of the status mark: failed is an error, unfinished is active, all indexed is ok. */
export function indexTone(status: IndexStatus): "ok" | "active" | "error" | "pending" {
  if (status.total === 0) return "pending"
  if (status.failed > 0) return "error"
  return status.pending > 0 ? "active" : "ok"
}

// ---- recent activity ----

/** The page an audit event is about, as precisely as the event says: a record when it names one, else its page. */
export function eventHref(event: Pick<AuditEvent, "action" | "resource_kind" | "resource_id"> & { readonly key_id?: string | undefined }): string | undefined {
  const id = event.resource_id
  const kind = event.resource_kind
  if (kind === "memory" && id !== undefined && id !== "") return recordHref({ kind: "memory", id })
  if (kind === "entry" && id !== undefined && id !== "") return recordHref({ kind: "file", id })
  if (kind === "memory" || event.action.startsWith("memory.")) return "/memory"
  if (kind === "entry" || kind === "tree" || kind === "version" || event.action.startsWith("entry.") || event.action.startsWith("tree.")) return "/files"
  if (kind === "api_key") return "/keys"
  // A retrieval opens Request logs filtered to its endpoint (and its key, when it names one): the rows with details.
  if (event.action.startsWith("retrieval.")) return logsHref(event.action, event.key_id)
  if (kind === "space") return "/spaces"
  if (kind === "team" || event.action.startsWith("team.")) return "/team"
  return undefined
}

/** The retrieval endpoints Request logs filters by their short name (`?route=retrieval.context`). */
const LOG_ROUTES: ReadonlySet<string> = new Set(["retrieval.search", "retrieval.context", "retrieval.answer"])

/** Request logs of the last 7 days filtered to one retrieval endpoint and, when known, one key. */
function logsHref(action: string, keyId: string | undefined): string {
  const query = new URLSearchParams()
  if (keyId !== undefined && keyId !== "") query.set("key", keyId)
  query.set("range", "7d")
  if (LOG_ROUTES.has(action)) query.set("route", action)
  return `/logs?${query.toString()}`
}

export type FeedItem =
  /** `count`: consecutive identical requests (same action, key and outcome) folded into this one row. */
  | { readonly kind: "event"; readonly key: string; readonly at: string; readonly event: AuditEvent; readonly href: string | undefined; readonly count: number }
  | { readonly kind: "failed"; readonly key: string; readonly at: string; readonly entry: Entry; readonly href: string }
  | { readonly kind: "memory"; readonly key: string; readonly at: string; readonly memory: Memory; readonly href: string }

/**
 * Consecutive identical requests (same action, key and outcome, newest first) become one row with a count, so a burst
 * of reads does not push everything else out of the list. The row keeps the newest event.
 */
export function foldRepeats(events: readonly AuditEvent[]): readonly { readonly event: AuditEvent; readonly count: number }[] {
  const rows: { event: AuditEvent; count: number }[] = []
  for (const event of events) {
    const last = rows.at(-1)
    if (last !== undefined && last.event.action === event.action && last.event.key_id === event.key_id && last.event.outcome === event.outcome) last.count += 1
    else rows.push({ event, count: 1 })
  }
  return rows
}

/** New memories and failed sources shown at most, so a busy Space does not push the requests out of the list. */
export const FEED_RECORDS = 3

/**
 * Recent activity: the requests from the audit log, the sources whose processing failed and the newest memories,
 * newest first. Each item links to its record (or its page).
 */
export function activityFeed(events: readonly AuditEvent[], entries: readonly Entry[], memories: readonly Memory[], limit: number): readonly FeedItem[] {
  const folded = foldRepeats([...events].sort((a, b) => b.created_at.localeCompare(a.created_at)))
  const newest = <T>(items: readonly T[], at: (item: T) => string): readonly T[] =>
    [...items].sort((a, b) => at(b).localeCompare(at(a))).slice(0, FEED_RECORDS)
  const failed = newest(entries.filter((entry) => entry.knowledge.state === "failed"), (entry) => entry.updated_at)
  const fresh = newest(memories.filter((memory) => memory.status === "confirmed" || memory.status === "candidate"), (memory) => memory.created_at)
  const items: FeedItem[] = [
    ...folded.map(({ event, count }): FeedItem => ({ kind: "event", key: `e:${event.id}`, at: event.created_at, event, href: eventHref(event), count })),
    ...failed.map((entry): FeedItem => ({ kind: "failed", key: `f:${entry.id}`, at: entry.updated_at, entry, href: recordHref({ kind: "file", id: entry.id }) })),
    ...fresh.map((memory): FeedItem => ({ kind: "memory", key: `m:${memory.id}`, at: memory.created_at, memory, href: recordHref({ kind: "memory", id: memory.id }) })),
  ]
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
}
