/**
 * What the console keeps in this browser between visits: the inspector's width, the open folders of a Space, the
 * records last opened, the failed files a person set aside, whether single-key shortcuts are on. One `localStorage`
 * key per account, read and written whole; a browser that refuses storage keeps the values for the tab only. Nothing
 * here is data of the service: `kept.ts` is the per-session cache of that.
 */
import { useCallback, useSyncExternalStore } from "react"

import type { OpenKind, OpenRef } from "../x/open.ts"

export type StoredKey = "inspector.w" | "recent" | "keys" | `folders.${string}` | `ignored.${string}`

/** A record under Continue: names are read from loaded lists, never kept here. */
export type RecentEntry = { readonly id: string; readonly kind: OpenKind; readonly time: string; /** The Space it was opened in. */ readonly space?: string }

export const STORE_PREFIX = "mirabase-console-kept"
/** The whole of an account's values may take this many characters; a write that would pass it is not kept. */
export const STORE_MAX_CHARS = 200_000
/** A list (open folders, set-aside files) keeps its newest entries up to this many. */
export const LIST_MAX = 500
export const RECENT_MAX = 20

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">

let account = ""
let values: Record<string, unknown> = {}
let storage: Store | undefined
const listeners = new Set<() => void>()

function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage
  } catch {
    return undefined
  }
}

function read(store: Store | undefined, owner: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(`${STORE_PREFIX}:${owner}`) ?? "{}")
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? { ...parsed } as Record<string, unknown> : {}
  } catch {
    // A value that is not ours (edited by hand, cut off): start from nothing.
    return {}
  }
}

function tell(): void {
  for (const listener of listeners) listener()
}

/** Ties the kept values to the signed-in account; another account starts from its own. `store` is for tests. */
export function bindStore(owner: string, store: Store | undefined = browserStorage()): void {
  if (owner === account && store === storage) return
  account = owner
  storage = store
  values = owner === "" ? {} : read(store, owner)
  tell()
}

/** Where older consoles kept the last questions asked on the retrieval playground: one value, later one per account. */
const OLD_QUERIES = "mirabase-console-playground-recent"

/** Removes those questions: no page reads them any more, so they have no reason to stay in this browser. */
export function dropOldQueries(store: Pick<Storage, "key" | "length" | "removeItem"> | undefined = browserStorage()): void {
  try {
    const names = Array.from({ length: store?.length ?? 0 }, (_, at) => store?.key(at) ?? "")
    for (const name of names) if (name === OLD_QUERIES || name.startsWith(`${OLD_QUERIES}:`)) store?.removeItem(name)
  } catch { /* a storage that cannot be read holds nothing to remove */ }
}

/** Sign-out: the account's values leave this browser. */
export function clearStore(): void {
  try { if (account !== "") storage?.removeItem(`${STORE_PREFIX}:${account}`) } catch { /* nothing was kept */ }
  account = ""
  values = {}
  tell()
}

/** Whether a kept value has the shape of its fallback; a value of another shape is ignored. */
function sameShape(value: unknown, fallback: unknown): boolean {
  if (Array.isArray(fallback)) return Array.isArray(value)
  if (fallback === null || fallback === undefined) return true
  return typeof value === typeof fallback && !Array.isArray(value) && value !== null
}

function get<T>(key: StoredKey, fallback: T): T {
  const value = values[key]
  return value !== undefined && sameShape(value, fallback) ? value as T : fallback
}

function put(key: StoredKey, value: unknown): void {
  const capped = Array.isArray(value) && value.length > LIST_MAX ? value.slice(value.length - LIST_MAX) : value
  const next = { ...values, [key]: capped }
  let text: string
  try { text = JSON.stringify(next) } catch { return }
  if (text.length > STORE_MAX_CHARS) return
  values = next
  try { if (account !== "") storage?.setItem(`${STORE_PREFIX}:${account}`, text) } catch { /* kept for this tab only */ }
  tell()
}

/** A kept value by key: a reader that falls back when nothing (or something of another shape) is kept, and a writer. */
export function stored<T>(key: StoredKey, fallback: T): [() => T, (value: T) => void] {
  return [() => get(key, fallback), (value) => { put(key, value) }]
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** `stored` for a component: the value now, drawn again when it changes. `fallback` must be a stable value. */
export function useStored<T>(key: StoredKey, fallback: T): readonly [T, (value: T) => void] {
  const value = useSyncExternalStore(subscribe, () => get(key, fallback), () => fallback)
  const set = useCallback((next: T) => { put(key, next) }, [key])
  return [value, set]
}

const NO_RECENT: readonly RecentEntry[] = []

/** The records last opened, newest first. */
export function recent(): readonly RecentEntry[] {
  return get<readonly RecentEntry[]>("recent", NO_RECENT).filter((entry) => typeof entry?.id === "string" && typeof entry.kind === "string")
}

/**
 * Remembers an opened record under Continue: newest first, each record once, `RECENT_MAX` in all. A view (`profile`)
 * and the form of a new record (`memory:new`) are not records.
 */
export function pushRecent(ref: OpenRef, space?: string, now: Date = new Date()): void {
  if (ref.id === "" || ref.id === "new") return
  const rest = recent().filter((entry) => !(entry.id === ref.id && entry.kind === ref.kind))
  put("recent", [{ id: ref.id, kind: ref.kind, time: now.toISOString(), ...(space === undefined || space === "" ? {} : { space }) }, ...rest].slice(0, RECENT_MAX))
}

/** Drops a record that answered 404 from Continue. */
export function dropRecent(ref: Pick<OpenRef, "kind" | "id">): void {
  const rest = recent().filter((entry) => !(entry.id === ref.id && entry.kind === ref.kind))
  if (rest.length !== recent().length) put("recent", rest)
}
