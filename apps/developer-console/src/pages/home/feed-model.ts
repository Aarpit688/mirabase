/**
 * Home's Activity: one feed of what changed in the Space, newest first, under day headers, with a line where the
 * person's last visit falls. Pure: Home gives the lists it has read, this folds them into rows.
 *
 * - files: added or changed; files added to the same folder within an hour are one row;
 * - memories: a new one, or one that took the place of another (`supersedes`);
 * - agents (Owners and Admins): the request log folded per credential and day. An agent that changed something or
 *   whose requests failed has a row of its own; those that only read are one row a day, so that they do not push what
 *   changed out of a short list. The log carries no tokens.
 * The Cloud API does not say who changed a file; the local edition does (`actors`).
 */
import { localeOf, type Language } from "../../i18n.ts"
import type { RequestLog } from "../../observe/types.ts"
import type { Entry, Memory } from "../../space-data.ts"
import { fileName, shownPath } from "../../x/paths.ts"

export const FEED_ROWS = 12
/** Files added to one folder within this time of each other are one row. */
export const FOLD_MS = 3_600_000
/** A file whose current version was written this soon after it was created was added, not changed. */
const ADDED_MS = 60_000

/**
 * `whole` is false on a day the request log was not read back to the start of: the row's numbers are lower bounds.
 * `counted` is false on such a day before the newest one: what was read of it is chance, so it is told without numbers.
 */
export type FeedRow =
  | { readonly type: "file"; readonly key: string; readonly at: string; readonly entry: Entry; readonly what: "added" | "changed"; readonly actor: string | undefined }
  | { readonly type: "files"; readonly key: string; readonly at: string; readonly folder: string; readonly entries: readonly Entry[] }
  | { readonly type: "memory"; readonly key: string; readonly at: string; readonly memory: Memory; readonly was: string | undefined; readonly from: { readonly entryId: string; readonly name: string | undefined } | "conversation" | undefined }
  | { readonly type: "agent"; readonly key: string; readonly at: string; readonly agent: string; readonly credential: string; readonly keyId: string | undefined; readonly whole: boolean; readonly counted: boolean; readonly requests: number; readonly writes: number; readonly failed: number; readonly rateLimited: number }
  /** The agents that only read on a day, without an error: how many, and their requests together. */
  | { readonly type: "readers"; readonly key: string; readonly at: string; readonly whole: boolean; readonly agents: number; readonly requests: number }

export type FeedItem =
  | { readonly type: "day"; readonly key: string; readonly day: string }
  | { readonly type: "visit"; readonly key: string; readonly at: string }
  | { readonly type: "row"; readonly key: string; readonly row: FeedRow }

export type FeedInput = {
  readonly spaceId: string
  readonly entries: readonly Entry[]
  /** Memories in effect (candidates and confirmed). */
  readonly memories: readonly Memory[]
  /** Replaced memories, for the old text of `was <old>`. */
  readonly superseded: readonly Memory[]
  /** The agents' requests; `undefined` for a Member (who is not shown them) and when they could not be read. */
  readonly requests: readonly RequestLog[] | undefined
  /** Everything since this time was read; `undefined`: the whole log. */
  readonly requestsFrom?: string | undefined
  readonly agentName: (row: RequestLog) => string
  readonly isWrite: (row: RequestLog) => boolean
  /**
   * The Spaces a key is limited to, by key id; a key that is not in it reaches every Space. The log names the Space of
   * a request only when its address does, which a search or an answer does not: those are left out here when their key
   * cannot reach this Space.
   */
  readonly reach?: ReadonlyMap<string, readonly string[]> | undefined
  /** Local edition: who last changed a file, by entry id. `undefined` in Cloud. */
  readonly actors: ReadonlyMap<string, string> | undefined
  /** When the visit before this one ended. */
  readonly visit: string | undefined
  readonly limit?: number
}

/** The folder of a path, with its closing slash (`meetings/`); the root is `/`. */
export function folderOfPath(path: string): string {
  const shown = shownPath(path)
  const cut = shown.lastIndexOf("/")
  return cut < 0 ? "/" : shown.slice(0, cut + 1)
}

/** The local calendar day of a time, `2026-12-22`. */
export function dayOf(at: string): string {
  const date = new Date(at)
  const two = (value: number): string => String(value).padStart(2, "0")
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** When a file's current version was written, and whether that made the file or changed it. */
export function fileEvent(entry: Entry): { readonly at: string; readonly what: "added" | "changed" } {
  const at = entry.file?.modified_at ?? entry.created_at
  const what = Date.parse(at) - Date.parse(entry.created_at) < ADDED_MS ? "added" : "changed"
  return { at, what }
}

function fileRows(input: FeedInput): FeedRow[] {
  const events = input.entries
    .filter((entry) => entry.space_id === input.spaceId)
    .map((entry) => ({ entry, ...fileEvent(entry) }))
    .filter((event) => !Number.isNaN(Date.parse(event.at)))
    .sort((a, b) => b.at.localeCompare(a.at))
  const rows: FeedRow[] = []
  // Newest first: a run of files added to one folder, each within an hour of the one before, is one row.
  const open = new Map<string, { at: string; last: number; folder: string; entries: Entry[] }>()
  const close = (folder: string) => {
    const run = open.get(folder)
    open.delete(folder)
    if (run === undefined) return
    const [first] = run.entries
    if (run.entries.length === 1 && first !== undefined) {
      rows.push({ type: "file", key: `file:${first.id}`, at: run.at, entry: first, what: "added", actor: input.actors?.get(first.id) })
    } else {
      rows.push({ type: "files", key: `files:${first?.id ?? folder}`, at: run.at, folder, entries: run.entries })
    }
  }
  for (const event of events) {
    const path = event.entry.file?.path
    if (event.what === "changed" || path === undefined) {
      rows.push({ type: "file", key: `file:${event.entry.id}`, at: event.at, entry: event.entry, what: event.what, actor: input.actors?.get(event.entry.id) })
      continue
    }
    const folder = folderOfPath(path)
    const time = Date.parse(event.at)
    const run = open.get(folder)
    if (run !== undefined && run.last - time <= FOLD_MS) {
      run.entries.push(event.entry)
      run.last = time
      continue
    }
    close(folder)
    open.set(folder, { at: event.at, last: time, folder, entries: [event.entry] })
  }
  for (const folder of [...open.keys()]) close(folder)
  return rows
}

function memoryRows(input: FeedInput): FeedRow[] {
  const old = new Map<string, string>()
  for (const memory of [...input.superseded, ...input.memories]) old.set(memory.id, memory.text)
  const names = new Map<string, string>()
  for (const entry of input.entries) names.set(entry.id, entry.file === null ? entry.title : fileName(entry.file.path))
  return input.memories
    // A value that has been replaced is the `was` of the one that replaced it, not a row.
    .filter((memory) => (memory.space_id === undefined || memory.space_id === input.spaceId) && memory.valid_to === undefined && memory.replaced_by === undefined)
    .filter((memory) => !Number.isNaN(Date.parse(memory.created_at)))
    .map((memory): FeedRow => ({
      type: "memory", key: `memory:${memory.id}`, at: memory.created_at, memory,
      was: memory.supersedes === undefined ? undefined : old.get(memory.supersedes),
      from: memory.origin === "conversation" ? "conversation" : memory.entry_id === undefined ? undefined : { entryId: memory.entry_id, name: names.get(memory.entry_id) },
    }))
}

type AgentRow = Extract<FeedRow, { type: "agent" }>

/** Whether a request can have been about this Space: it says so, or it says nothing and its key reaches the Space. */
function concerns(row: RequestLog, input: Pick<FeedInput, "spaceId" | "reach">): boolean {
  if (row.space_id !== undefined) return row.space_id === input.spaceId
  const spaces = row.key_id === undefined ? undefined : input.reach?.get(row.key_id)
  return spaces === undefined || spaces.includes(input.spaceId)
}

function agentRows(input: FeedInput): FeedRow[] {
  const days = new Map<string, AgentRow>()
  const read = (at: string): boolean => input.requestsFrom === undefined || Date.parse(input.requestsFrom) <= new Date(at).setHours(0, 0, 0, 0)
  for (const row of input.requests ?? []) {
    if (!concerns(row, input)) continue
    const credential = row.key_id ?? `${row.principal_id}:${row.client_name ?? row.client}`
    const key = `agent:${credential}:${dayOf(row.created_at)}`
    const seen = days.get(key)
    const failed = row.status >= 400 && row.status !== 429 ? 1 : 0
    const rate = row.status === 429 ? 1 : 0
    // A request that failed wrote nothing.
    const wrote = row.status < 400 && input.isWrite(row) ? 1 : 0
    if (seen === undefined) {
      days.set(key, { type: "agent", key, at: row.created_at, agent: input.agentName(row), credential, keyId: row.key_id, whole: read(row.created_at), counted: true, requests: 1, writes: wrote, failed, rateLimited: rate })
    } else {
      days.set(key, { ...seen, at: seen.at > row.created_at ? seen.at : row.created_at, requests: seen.requests + 1, writes: seen.writes + wrote, failed: seen.failed + failed, rateLimited: seen.rateLimited + rate })
    }
  }
  // The agents that only read, without an error, are one row a day; one alone keeps its name. Before the newest day a
  // part of a day's reads is a number that says nothing, so it is left out; what changed or failed is not.
  const rows: FeedRow[] = []
  const newest = [...days.values()].reduce((day, row) => (dayOf(row.at) > day ? dayOf(row.at) : day), "")
  const quiet = new Map<string, AgentRow[]>()
  for (const row of days.values()) {
    const counted = row.whole || dayOf(row.at) === newest
    if (row.writes + row.failed + row.rateLimited > 0) rows.push(counted ? row : { ...row, counted })
    else if (counted) quiet.set(dayOf(row.at), [...(quiet.get(dayOf(row.at)) ?? []), row])
  }
  for (const [day, readers] of quiet) {
    const [first] = readers
    if (first === undefined) continue
    rows.push(readers.length === 1 ? first : {
      type: "readers", key: `readers:${day}`, whole: first.whole, agents: readers.length,
      at: readers.reduce((at, row) => (row.at > at ? row.at : at), first.at),
      requests: readers.reduce((sum, row) => sum + row.requests, 0),
    })
  }
  return rows
}

/** The rows of the feed, newest first, at most `limit`. */
export function feedRows(input: FeedInput): readonly FeedRow[] {
  const order: Readonly<Record<FeedRow["type"], number>> = { file: 0, files: 0, memory: 1, agent: 2, readers: 3 }
  return [...fileRows(input), ...memoryRows(input), ...agentRows(input)]
    .sort((a, b) => b.at.localeCompare(a.at) || order[a.type] - order[b.type] || a.key.localeCompare(b.key))
    .slice(0, input.limit ?? FEED_ROWS)
}

/**
 * The feed as it is drawn: a header where the day changes, and the visit line before the first row the person has
 * seen already. The line is left out when every row is newer than the visit (it would fall below the last one).
 */
export function feedItems(input: FeedInput): readonly FeedItem[] {
  const rows = feedRows(input)
  const items: FeedItem[] = []
  let day: string | undefined
  let marked = input.visit === undefined || Number.isNaN(Date.parse(input.visit))
  const visit = input.visit === undefined ? 0 : Date.parse(input.visit)
  for (const row of rows) {
    if (!marked && Date.parse(row.at) <= visit) {
      marked = true
      items.push({ type: "visit", key: "visit", at: input.visit ?? "" })
    }
    const now = dayOf(row.at)
    if (now !== day) {
      day = now
      items.push({ type: "day", key: `day:${now}`, day: now })
    }
    items.push({ type: "row", key: row.key, row })
  }
  return items
}

/** The states of the files of a folded row: how many are ready, still processing, failed. */
export function foldedStates(entries: readonly Entry[]): { readonly ready: number; readonly processing: number; readonly failed: number } {
  let ready = 0
  let failed = 0
  for (const entry of entries) {
    if (entry.knowledge.state === "indexed") ready += 1
    else if (entry.knowledge.state === "failed") failed += 1
  }
  return { ready, failed, processing: entries.length - ready - failed }
}

// ---- The dates of the headers, the clock of a row. Ages are `ageText` of `time.ts`. ----

/** A day with its weekday, `Tue, Dec 22`; the year only when it is not this one. */
export function dayText(at: string | Date, now: Date, language: Language): string {
  const date = typeof at === "string" ? new Date(at) : at
  return date.toLocaleDateString(localeOf(language), { weekday: "short", month: "short", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })
}

/** A moment with its weekday, `Fri, Dec 18, 17:40`. */
export function momentText(at: string, now: Date, language: Language): string {
  const date = new Date(at)
  return date.toLocaleString(localeOf(language), {
    weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  })
}

/** The time of day of a row, `10:42`. */
export function clockText(at: string, language: Language): string {
  return new Date(at).toLocaleTimeString(localeOf(language), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
}

/** The local day `2026-12-22` as a date at noon, for a header. */
export function dateOfDay(day: string): Date {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number)
  return new Date(year, month - 1, date, 12)
}
