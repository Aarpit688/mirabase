/**
 * The action registry: one list of verbs per kind of record, shown in the same order in the row menu, the inspector
 * foot, the selection bar and the palette.
 *
 * The descriptors (`VERBS`: id, label, key, danger) are in the shell, so a menu, a foot and the palette know the verbs
 * of a kind before its page has loaded. What a verb does (`Verb`: `allowed`, `run`, `confirm`) is in the `verbs.ts` of
 * the kind's page and is read on first use (`x/verb-loaders.ts`), on whichever page that is.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { CAPABILITIES, type Api, type Capability, type Session, type Space } from "../api.ts"
import type { Entry } from "../space-data.ts"
import type { Edition } from "../edition/types.ts"
import { useI18n, type Language, type Translate } from "../i18n.ts"
import { hold } from "../shell/held.ts"
import { refreshNeeds } from "../shell/needs-store.ts"
import { notify } from "../shell/notice-store.ts"
import { isWithin } from "../upload.ts"
import { couldNot } from "./errors.ts"
import { followLink, withFilters, type OpenKind } from "./open.ts"
import type { Capabilities, ConfirmText, I18nKey, VerbChange, VerbContext } from "./types.ts"
import { VERB_LOADERS } from "./verb-loaders.ts"

export type VerbInfo = {
  readonly id: string
  readonly label: I18nKey
  /** The key of `shell/keys.ts` that runs it on the focused row (`y`, `Delete`). */
  readonly key?: string
  readonly danger?: boolean
}

/**
 * The verbs of each kind, in the order every place shows them: destructive last. Copy link is no verb: the head of
 * every inspector has it. The kind's `verbs.ts` says what each
 * does; a verb it leaves out is not shown. A verb it adds under an id that is not here is shown before the destructive
 * ones (or last when it is destructive), but the palette cannot name it before the chunk is read: add the id here.
 */
export const VERBS = {
  file: [
    { id: "reprocess", label: "verb.reprocess" },
    { id: "download", label: "verb.download" },
    { id: "restore", label: "verb.restore" },
    { id: "edit", label: "verb.edit" },
    { id: "rename", label: "verb.rename" },
    { id: "move", label: "verb.move" },
    { id: "copyPath", label: "verb.copyPath" },
    { id: "copyId", label: "verb.copyFileId" },
    { id: "copyRequest", label: "verb.copyRequest" },
    { id: "uploadHere", label: "x.uploadHere" },
    { id: "trash", label: "verb.trash", key: "Delete", danger: true },
    { id: "purge", label: "verb.purge", danger: true },
  ],
  memory: [
    { id: "confirm", label: "verb.confirm", key: "y" },
    { id: "reject", label: "verb.reject", key: "n" },
    { id: "correct", label: "verb.correct", key: "e" },
    { id: "restore", label: "verb.restore" },
    { id: "copyId", label: "verb.copyId" },
    { id: "forget", label: "verb.forget", key: "Delete", danger: true },
  ],
  fact: [
    { id: "confirm", label: "verb.confirm", key: "y" },
    { id: "reject", label: "verb.reject", key: "n" },
    { id: "correct", label: "verb.correct", key: "e" },
    { id: "openMemory", label: "verb.openMemory" },
    { id: "reprocessSource", label: "verb.reprocessSource" },
    { id: "copyRequest", label: "verb.copyAsRequest" },
    { id: "forget", label: "verb.forget", key: "Delete", danger: true },
  ],
  table: [
    { id: "buildRequest", label: "verb.buildRequest" },
  ],
  agent: [
    { id: "openActivity", label: "verb.openActivity" },
    { id: "copyConnect", label: "verb.copyConnect" },
    { id: "copyId", label: "verb.copyId" },
    { id: "revoke", label: "verb.revokeAccess", danger: true },
  ],
  key: [
    { id: "openActivity", label: "verb.openActivity" },
    { id: "show", label: "verb.showKey" },
    { id: "rotate", label: "verb.rotateKey" },
    { id: "replace", label: "verb.replaceKey" },
    { id: "restrict", label: "verb.restrictKey" },
    { id: "copyId", label: "verb.copyId" },
    { id: "revoke", label: "verb.revokeAccess", danger: true },
  ],
  request: [
    { id: "openRun", label: "verb.openRun" },
    { id: "openAgent", label: "verb.openAgent" },
    { id: "filterAgent", label: "verb.filterAgent" },
    { id: "copyRequestId", label: "verb.copyRequestId" },
  ],
  space: [], person: [], profile: [],
} as const satisfies Readonly<Record<OpenKind, readonly VerbInfo[]>>

/** Why a verb cannot run now, as visible text: a key of the frame's table, or the page's own string by language. */
export type Reason = I18nKey | ((language: Language) => string)

/** A verb as its page writes it (`pages/<page>/verbs.ts`). `id`, `label`, `key` and `danger` are those of `VERBS`. */
export type Verb<T> = {
  readonly id: string
  readonly label: I18nKey
  readonly key?: string
  readonly danger?: boolean
  /** A verb that cannot be taken back asks first; the text states the reach (`x/ConfirmFoot.tsx`). */
  readonly confirm?: (items: readonly T[], ctx: VerbContext) => ConfirmText
  /**
   * `false`: the verb is not shown (the person has no right to it, or it does not apply to this record). A reason: it
   * is shown disabled with the reason as visible text (a state that passes: `Available when the file is ready`).
   */
  readonly allowed: (caps: Capabilities, item: T) => boolean | { readonly reason: Reason }
  /**
   * Does it. A verb that needs input (Correct, Rename, Move, Edit) opens its form instead: it goes to the record's
   * address with `do=<verb id>` (`ctx.go(recordHref({ kind, id, do: "correct" }, ctx.spaceId))`), where the page's
   * inspector draws the form.
   */
  readonly run: (items: readonly T[], ctx: VerbContext) => Promise<void>
  /** A held decision: the call is sent after 8 s or on flush, and can be undone until then (`shell/held.ts`). */
  readonly hold?: boolean
  /** `false`: for one record only, never in the selection bar (Rename). */
  readonly many?: false
  /**
   * `true`: a button in the inspector's foot. Only for a verb that changes the record, and for at most three of a
   * record's verbs (`FOOT_MAX`): the foot is the same in every language. Every other verb is in the foot's menu.
   * A link that opens the related record (the run of a request, its agent) may stand there too.
   */
  readonly foot?: boolean
}

/** The inspector's foot holds at most this many buttons. */
export const FOOT_MAX = 3

/** May settle a memory (Confirm, Reject, Correct): the capability, and not a viewer of the Space. */
export const mayDecide = (caps: Capabilities): boolean => caps.granted.has("memory:confirm") && caps.spaceRole !== "viewer"

/** May change what the Space holds: the capability, and not a viewer of the Space. */
export const mayWrite = (caps: Capabilities): boolean => caps.granted.has("knowledge:write") && caps.spaceRole !== "viewer"

/** Whether the person's writes reach this entry (`Space.write_root`); an item without a path is in no folder. */
export const inReach = (caps: Pick<Capabilities, "writeRoot">, entry: Pick<Entry, "file">): boolean => entry.file === null || isWithin(entry.file.path, caps.writeRoot)

/**
 * Runs one call per record, for a verb over several. Ordinarily one after the other, stopping at the first that
 * fails. When the page is going away (`ctx.keepalive`) every call starts at once: a page that is closing never runs
 * what comes after an `await`, so a loop would send only the first.
 */
export async function forEachItem<T>(items: readonly T[], ctx: Pick<VerbContext, "keepalive">, call: (item: T) => Promise<unknown>): Promise<void> {
  if (ctx.keepalive !== true) {
    for (const item of items) await call(item)
    return
  }
  const results = await Promise.allSettled(items.map((item) => call(item)))
  const failed = results.find((result) => result.status === "rejected")
  if (failed !== undefined) throw failed.reason
}

type Loader = () => Promise<readonly Verb<never>[]>
const loaders = new Map<OpenKind, Loader>(Object.entries(VERB_LOADERS) as [OpenKind, Loader][])
const loaded = new Map<OpenKind, readonly Verb<never>[]>()
const waiters = new Set<() => void>()

/** Replaces what the verbs of a kind do. For tests and the gallery: the pages' own verbs are in `x/verb-loaders.ts`. */
export function registerVerbs<T>(kind: OpenKind, load: () => Promise<readonly Verb<T>[]>): void {
  loaders.set(kind, load as unknown as Loader)
  loaded.delete(kind)
  for (const waiter of waiters) waiter()
}

/** The verbs of a kind in the order of `VERBS`, once their chunk is read; `undefined` for a kind that has none. */
export async function loadVerbs<T>(kind: OpenKind): Promise<readonly Verb<T>[] | undefined> {
  const have = loaded.get(kind)
  if (have !== undefined) return have as unknown as readonly Verb<T>[]
  const load = loaders.get(kind)
  if (load === undefined) return undefined
  const verbs = inOrder(kind, await load())
  if (loaders.get(kind) === load) loaded.set(kind, verbs)
  return verbs as unknown as readonly Verb<T>[]
}

/** Registry order; a verb the table does not name goes before the destructive ones, a destructive one last. */
function inOrder<V extends { readonly id: string; readonly danger?: boolean }>(kind: OpenKind, verbs: readonly V[]): readonly V[] {
  const order: readonly VerbInfo[] = VERBS[kind]
  const firstDanger = order.findIndex((info) => info.danger === true)
  const place = (verb: V): number => {
    const at = order.findIndex((info) => info.id === verb.id)
    return at >= 0 ? at : verb.danger === true ? order.length + 1 : (firstDanger < 0 ? order.length : firstDanger) - 0.5
  }
  return [...verbs].sort((a, b) => place(a) - place(b))
}

export type VerbLists<T> = { readonly foot: Verb<T>[]; readonly menu: Verb<T>[]; readonly bulk: Verb<T>[]; readonly palette: Verb<T>[] }

/**
 * The verbs to show for these records. One record: every verb it allows, for the row menu and the palette; the foot
 * holds those marked `foot` (at most `FOOT_MAX`) and its menu the rest. Several: the verbs every one of them allows
 * and that take many. A verb whose `allowed` is `false` for a record is left out; one with a reason stays.
 */
export function verbLists<T>(verbs: readonly Verb<T>[], caps: Capabilities, items: readonly T[]): VerbLists<T> {
  const shown = verbs.filter((verb) => items.length > 0 && items.every((item) => verb.allowed(caps, item) !== false))
  const one = items.length === 1 ? shown : []
  return { foot: one.filter((verb) => verb.foot === true).slice(0, FOOT_MAX), menu: [...one], palette: [...one], bulk: shown.filter((verb) => verb.many !== false) }
}

/** Why a verb cannot run on these records now, or `undefined` when it can. */
export function reasonOf<T>(verb: Verb<T>, caps: Capabilities, items: readonly T[]): Reason | undefined {
  for (const item of items) {
    const allowed = verb.allowed(caps, item)
    if (typeof allowed === "object") return allowed.reason
  }
  return undefined
}

/** A reason as text. */
export function reasonText(reason: Reason, t: Translate, language: Language): string {
  return typeof reason === "function" ? reason(language) : t(reason)
}

export type VerbSet<T> = VerbLists<T> & {
  readonly kind: OpenKind
  readonly items: readonly T[]
  /** False while the verbs' chunk is read or the page gave no scope: a place keeps its box and draws nothing in it. */
  readonly ready: boolean
  /** Why the verb cannot run now, as text to draw; `undefined` when it can. */
  readonly reasonOf: (verb: Verb<T>) => string | undefined
  /** What to ask before `run`, for a verb that confirms. */
  readonly confirmOf: (verb: Verb<T>) => ConfirmText | undefined
  /**
   * Runs the verb on the records: at once, or held when the verb is a held decision. The caller has confirmed. It
   * never rejects: a verb that throws ends in a notice that says what was not done and why.
   */
  readonly run: (verb: Verb<T>) => Promise<void>
}

/**
 * What a person may do: the role, the capabilities of the session, the person's place in the Space in view, and the
 * edition's switches. `granted` is `undefined` until the capabilities are read and where the deployment cannot say
 * them: then every capability counts as held (`known: false`) and the server decides, so no verb appears after load.
 */
export function capsOf(
  session: Pick<Session, "role">, granted: readonly Capability[] | undefined,
  edition: Pick<Edition, "fileWrites" | "fileAdds" | "fileReads" | "fileDownload" | "fileRestore" | "pathlessReads">,
  space?: Pick<Space, "access_role" | "write_root"> | undefined,
): Capabilities {
  return {
    role: session.role, granted: new Set(granted ?? CAPABILITIES), known: granted !== undefined,
    spaceRole: space?.access_role, writeRoot: space?.write_root,
    fileWrites: edition.fileWrites, fileAdds: edition.fileAdds ?? edition.fileWrites, fileReads: edition.fileReads,
    fileDownload: edition.fileDownload ?? edition.fileReads, fileRestore: edition.fileRestore ?? edition.fileWrites,
    pathlessReads: edition.pathlessReads ?? edition.fileReads,
  }
}

/**
 * Whether the contents of an entry can be opened here: its text, its versions, a difference, a download. An item
 * without a path (`file` is `null`: a conversation, a note, a saved web page) needs `pathlessReads` as well. The row
 * itself says which, so nothing is offered that would answer 404 and nothing appears after loading.
 */
export function opensEntry(caps: Pick<Capabilities, "fileReads" | "pathlessReads">, entry: Pick<Entry, "file">): boolean {
  return caps.fileReads && (entry.file !== null || caps.pathlessReads)
}

export type VerbScope = {
  readonly api: Api
  /** The Space in view. A record that names its own (`space_id`) is acted on there. */
  readonly spaceId: string | undefined
  /** `useCaps(api, session, space)` (`x/use-caps.ts`). */
  readonly caps: Capabilities
  /** The page's answer to a verb that ran: drop or re-read its rows. */
  readonly done?: (change: VerbChange) => void
}

const NOTHING: VerbLists<never> = { foot: [], menu: [], bulk: [], palette: [] }

/** The registered verbs of a kind (`undefined` while their chunk is read) and what their `run` is given. */
export function useVerbContext<T>(kind: OpenKind, scope: VerbScope | undefined): { readonly verbs: readonly Verb<T>[] | undefined; readonly ctx: VerbContext | undefined } {
  const { t, language } = useI18n()
  const [verbs, setVerbs] = useState<readonly Verb<T>[] | undefined>(() => loaded.get(kind) as unknown as readonly Verb<T>[] | undefined)
  useEffect(() => {
    let live = true
    const read = () => { void loadVerbs<T>(kind).then((found) => { if (live) setVerbs(found ?? []) }, () => { if (live) setVerbs([]) }) }
    read()
    waiters.add(read)
    return () => { live = false; waiters.delete(read) }
  }, [kind])
  const ctx = useMemo<VerbContext | undefined>(() => (scope === undefined ? undefined : {
    api: scope.api, spaceId: scope.spaceId, caps: scope.caps, language, t, notify, hold,
    go: (href) => { followLink(typeof location === "undefined" ? href : withFilters(href, location)) },
    // A verb changed what needs the person (a file reprocessed, a memory settled): the frame's counts follow.
    done: (change) => { scope.done?.(change); refreshNeeds() },
  }), [scope, language, t])
  return { verbs, ctx }
}

/**
 * The context a verb runs in: the Space is the records' own when they name one (`space_id`), so a record opened
 * under another Space's address is never acted on with that Space's id. Records of several Spaces keep the scope's.
 */
function inSpaceOf<T>(ctx: VerbContext, items: readonly T[]): VerbContext {
  const own = new Set(items.map((item) => (item as { readonly space_id?: unknown }).space_id).filter((id): id is string => typeof id === "string" && id !== ""))
  const [spaceId] = [...own]
  return own.size !== 1 || spaceId === undefined || spaceId === ctx.spaceId ? ctx : { ...ctx, spaceId }
}

/**
 * The verbs of a kind for some records, ready to draw and to run. Pure: a page with a row menu calls
 * `useVerbContext` once and builds one set per row with this.
 */
export function verbSetOf<T extends { readonly id: string }>(kind: OpenKind, verbs: readonly Verb<T>[] | undefined, items: readonly T[], scope: VerbContext | undefined): VerbSet<T> {
  const ctx = scope === undefined ? undefined : inSpaceOf(scope, items)
  const lists = verbs === undefined || ctx === undefined ? NOTHING as unknown as VerbLists<T> : verbLists(verbs, ctx.caps, items)
  const why = (verb: Verb<T>): string | undefined => {
    const reason = ctx === undefined ? undefined : reasonOf(verb, ctx.caps, items)
    return reason === undefined || ctx === undefined ? undefined : reasonText(reason, ctx.t, ctx.language)
  }
  return {
    ...lists, kind, items, ready: verbs !== undefined && ctx !== undefined,
    reasonOf: why,
    confirmOf: (verb) => (ctx === undefined ? undefined : verb.confirm?.(items, ctx)),
    run: async (verb) => {
      if (ctx === undefined || why(verb) !== undefined) return
      const label = ctx.t(verb.label)
      if (verb.hold !== true) {
        try { await verb.run(items, ctx) } catch (error) { ctx.notify({ tone: "bad", text: couldNot(label, error, ctx.t, ctx.language) }) }
        return
      }
      const ids = items.map((item) => item.id)
      ctx.hold({
        id: ids.length === 1 ? `${kind}:${ids[0] ?? ""}` : `${kind}:${verb.id}:${ids.join(",")}`, ids, label, verb: verb.id,
        send: (how) => verb.run(items, how?.keepalive === true ? { ...ctx, keepalive: true } : ctx),
        // The rows were drawn settled: say why the call failed and let the page read them again.
        failed: (error) => {
          ctx.notify({ tone: "bad", text: couldNot(label, error, ctx.t, ctx.language) })
          ctx.done({ changed: ids })
        },
      })
    },
  }
}

/**
 * The verbs of a kind for the records in hand (the open record, the ticked rows, the focused row), ready to draw and
 * to run. `scope` is the page's: its API, Space, capabilities and what to do when a verb has run. Pass a stable
 * `scope` (`useMemo`).
 */
export function useVerbs<T extends { readonly id: string }>(kind: OpenKind, items: readonly T[], scope?: VerbScope): VerbSet<T> {
  const { verbs, ctx } = useVerbContext<T>(kind, scope)
  return useMemo(() => verbSetOf(kind, verbs, items, ctx), [kind, verbs, items, ctx])
}

// ---- The verbs the page offers to the palette ----

type Offered = VerbSet<{ readonly id: string }>
let offered: Offered | undefined
const offerListeners = new Set<() => void>()

/**
 * The page tells the frame which records the palette's Actions are for: the ticked rows, else the open record, else
 * the focused row. `undefined` when the page goes.
 */
export function offerVerbs<T extends { readonly id: string }>(set: VerbSet<T> | undefined): void {
  const next = set as unknown as Offered | undefined
  if (offered === next) return
  offered = next
  for (const listener of offerListeners) listener()
}

function watchOffered(listener: () => void): () => void {
  offerListeners.add(listener)
  return () => { offerListeners.delete(listener) }
}

/** The set the page offers now (`palette` for one record, `bulk` for several). */
export function useOfferedVerbs(): Offered | undefined {
  return useSyncExternalStore(watchOffered, () => offered, () => undefined)
}
