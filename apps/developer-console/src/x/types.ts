/**
 * The types the shared parts (`x/`), the frame (`shell/`) and the pages agree on. Types only: importing this file adds
 * nothing to a chunk.
 */
import type { ReactNode } from "react"

import type { Api, Capability, Session, Space, TeamRole } from "../api.ts"
import type { Language, MessageKey, Translate } from "../i18n.ts"
import type { Tally } from "../tally.ts"

/** A key of the frame's message table (`i18n.ts`). A page's own strings are beside the page, not here. */
export type I18nKey = MessageKey

/** What every page of the frame is given. `space` is `undefined` while the Spaces are read and when there is none. */
export type PageProps = {
  readonly api: Api
  readonly session: Session
  readonly space: Space | undefined
  /** Why `space` may be `undefined`: the list is still `reading` (skeleton), or the account has `none`. */
  readonly spaces: "reading" | "none" | "ready"
  /** The optional features of the deployment; `undefined` until read. */
  readonly features: ReadonlySet<string> | undefined
}

/**
 * What the inspector of a record is given when another page mounts it (a memory or a fact opened from a file's Learned
 * tab): `MemoryInspector`, `FactInspector`, `TableInspector`. Each reads its record by `id` (the id of `open=`), draws
 * the whole `Inspector` with its own verbs and loads its own styles, so the other page only mounts it, lazily.
 */
export type RecordInspectorProps = PageProps & {
  readonly id: string
  readonly tab?: string | undefined
  /** The record it was opened from (`from=` of the address): the crumb `‹ pricing.md`. */
  readonly parent?: { readonly label: string; readonly href: string } | undefined
  /** Previous (-1) and Next (1) through the list it was opened from. */
  readonly onStep?: ((dir: -1 | 1) => void) | undefined
  /** A verb ran on the record: the mounting page drops or re-reads its row. */
  readonly onChanged?: ((change: VerbChange) => void) | undefined
}

/** A pixel icon of the frame, drawn by `x/x.css` from `data-icon`. The record kinds, then what a row or a feed needs. */
export type IconName =
  | "file" | "folder" | "fact" | "table" | "memory" | "agent" | "key" | "request" | "space" | "person" | "profile"
  | "home" | "knowledge" | "context" | "activity" | "settings" | "search" | "help" | "check" | "alert" | "upload" | "trash"
  | "pdf" | "image" | "ask"

/** What a list or a block shows instead of its rows. `denied` says who can grant access. */
export type BoardState =
  | { readonly kind: "ready" }
  | { readonly kind: "loading"; readonly rows?: number }
  | { readonly kind: "empty"; readonly title: string; readonly action?: ReactNode }
  | { readonly kind: "error"; readonly title: string; readonly message?: string | undefined; readonly retry?: (() => void) | undefined }
  | { readonly kind: "denied"; readonly title: string; readonly body?: string | undefined }

/** The filter field of a filter bar. `note` stands beside it (`in loaded rows`). */
export type FieldProps = {
  readonly value: string
  readonly onChange: (value: string) => void
  /** The field's name for a screen reader and its placeholder (`Filter by name or path`). */
  readonly label: string
  readonly note?: string | undefined
  /** What the filter found, as text (`12 files`): said to a screen reader once the typing rests. */
  readonly found?: string | undefined
}

/** A chip with a count in the filter bar (`Failed 2`). It is a switch (`onToggle`) or a link (`href`). */
export type CountChip = {
  readonly id: string
  readonly label: string
  readonly count?: Tally | undefined
  /** `bad` is red (failed files), `info` blue (to review, processing). The square has the colour only above 0. */
  readonly tone?: "bad" | "info"
  readonly on?: boolean
  readonly onToggle?: () => void
  readonly href?: string
}

/** What a person may do, for `Verb.allowed`: the role, the capabilities of the session, the Space in view, the edition. */
export type Capabilities = {
  readonly role: TeamRole
  /** The capabilities of the session or key. While `known` is false it holds every capability: the server decides. */
  readonly granted: ReadonlySet<Capability>
  /** False until the capabilities are read, and on a deployment that cannot say them. */
  readonly known: boolean
  /** The person's role on the Space in view (`Space.access_role`: `viewer` reads only); `undefined` without a Space. */
  readonly spaceRole: string | undefined
  /** The folder the person's writes are held to in this Space (`Space.write_root`), if any. */
  readonly writeRoot: string | undefined
  readonly fileWrites: boolean
  readonly fileAdds: boolean
  readonly fileReads: boolean
  readonly fileDownload: boolean
  readonly fileRestore: boolean
  /** Whether an item without a path (a conversation, a note, a saved web page) can be opened; see `opensEntry`. */
  readonly pathlessReads: boolean
}

/** What a confirm says before a verb that cannot be taken back: the reach, in the page's own words. */
export type ConfirmText = {
  readonly title: string
  readonly body?: string
  /** The button: the verb itself (`Delete permanently`). */
  readonly confirm: string
  /** A name to type first (deleting a Space). */
  readonly typed?: string
}

/** What a verb tells its page after it ran, so the page changes its rows without reading them again. */
export type VerbChange = {
  readonly removed?: readonly string[]
  readonly changed?: readonly string[]
  /** Read the list again. */
  readonly reload?: true
}

/** A notice of the frame (`shell/notices.tsx`). */
export type NoticeInput = {
  readonly text: string
  /** `bad` stays until closed and names the next step. */
  readonly tone?: "ok" | "bad"
  readonly undo?: () => void
  /** A notice with the id of the one shown replaces it in place. */
  readonly id?: string
}

/** A call the console holds back for a moment, so that it can still be taken back (`shell/held.ts`). */
export type Held = {
  /** `<kind>:<record id>`, or any id of the caller's for a batch. */
  readonly id: string
  /** What the row says while the call is held (`Confirmed`). */
  readonly label: string
  /** The record ids of a batch; `[record id]` of `id` when absent. */
  readonly ids?: readonly string[]
  /** The verb that is held (`confirm`, `reject`), so a row can say which decision it shows. */
  readonly verb?: string
  /** The new text of a held correction: the record shows it, so a typing mistake is seen while Undo is offered. */
  readonly newText?: string
  /** Sends the call. `keepalive` is set when the page is going away: the request must outlive it. */
  readonly send: (how?: { readonly keepalive: boolean }) => Promise<void>
  /** Called when `send` fails; without it the frame shows a notice with the reason. */
  readonly failed?: (error: unknown) => void
}

/** What a verb's `run` is given. */
export type VerbContext = {
  readonly api: Api
  /** The Space of the records the verb runs on (their own `space_id`), else the Space in view. */
  readonly spaceId: string | undefined
  readonly caps: Capabilities
  readonly language: Language
  /** The frame's translator; a page's verbs read their own strings by `language`. */
  readonly t: Translate
  readonly notify: (notice: NoticeInput) => void
  readonly hold: (held: Held) => void
  /** Opens an address of the console. */
  readonly go: (href: string) => void
  readonly done: (change: VerbChange) => void
  /**
   * Set when a held call is sent as the page goes away: pass it to the API call (`{ keepalive: true }`), and start
   * the calls of a batch all at once (`forEachItem` of `x/registry.ts`): nothing after an `await` runs any more.
   */
  readonly keepalive?: boolean
}
