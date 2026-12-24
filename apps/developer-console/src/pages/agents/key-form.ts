/**
 * The rules of the "New API key" form, without a component: the access levels it offers in one click, what a form that
 * starts from another key begins with, and which key was asked for.
 */
import { CAPABILITIES, type ApiKey, type Capability, type Space } from "../../api.ts"
import { QUICKSTART_CAPABILITIES, QUICKSTART_KEY_DAYS } from "../../onboarding.ts"

export type KeyAccess = "read" | "write" | "custom"

/** One click each; `custom` shows every capability. Managing Spaces is in neither: someone has to tick it. */
export const ACCESS_CAPABILITIES: Readonly<Record<Exclude<KeyAccess, "custom">, readonly Capability[]>> = {
  read: QUICKSTART_CAPABILITIES.filter((capability) => capability !== "knowledge:write"),
  write: [...QUICKSTART_CAPABILITIES, "memory:candidate"],
}

const sameSet = (a: readonly Capability[], b: readonly Capability[]): boolean => a.length === b.length && a.every((item) => b.includes(item))

export function accessOf(capabilities: readonly Capability[]): KeyAccess {
  if (sameSet(capabilities, ACCESS_CAPABILITIES.read)) return "read"
  return sameSet(capabilities, ACCESS_CAPABILITIES.write) ? "write" : "custom"
}

/** A day as a date field holds it (`2027-03-22`), in the browser's time zone. */
export function dayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The day a new key runs out unless another is chosen. */
export function defaultExpiry(now: Date = new Date()): string {
  return dayOf(new Date(now.getTime() + QUICKSTART_KEY_DAYS * 86_400_000))
}

export type KeyDraft = {
  readonly name: string
  readonly access: KeyAccess
  /** What `custom` has ticked; the other two levels have their own list. */
  readonly capabilities: readonly Capability[]
  readonly everySpace: boolean
  readonly spaceIds: readonly string[]
  /** A day, or empty for a key that does not expire. */
  readonly expiry: string
  readonly onceOnly: boolean
}

export const capabilitiesOf = (draft: Pick<KeyDraft, "access" | "capabilities">): readonly Capability[] =>
  draft.access === "custom" ? draft.capabilities : ACCESS_CAPABILITIES[draft.access]

/**
 * What the form begins with. Alone: the Space in view, reading and writing, 90 days. From another key: its name,
 * capabilities and Spaces, without the Spaces that are gone (`dropped`), which the engine would refuse. A key that
 * expires is followed by one with 90 days of its own: the old date is often the reason it is replaced.
 */
export function draftOf({ base, spaces, spaceId, now = new Date() }: {
  readonly base: ApiKey | undefined; readonly spaces: readonly Space[]; readonly spaceId: string | undefined; readonly now?: Date
}): KeyDraft & { readonly dropped: number } {
  if (base !== undefined) {
    const known = base.allowed_space_ids?.filter((id) => spaces.some((space) => space.id === id)) ?? []
    return {
      name: base.name, access: accessOf(base.capabilities), capabilities: base.capabilities,
      everySpace: base.allowed_space_ids === undefined, spaceIds: known, dropped: (base.allowed_space_ids?.length ?? 0) - known.length,
      expiry: base.expires_at === undefined ? "" : defaultExpiry(now), onceOnly: base.reveal_unavailable === "opted_out",
    }
  }
  const first = spaces.find((space) => space.id === spaceId) ?? spaces.find((space) => space.is_default) ?? spaces[0]
  return {
    name: "", access: "write", capabilities: ACCESS_CAPABILITIES.write, everySpace: first === undefined,
    spaceIds: first === undefined ? [] : [first.id], dropped: 0, expiry: defaultExpiry(now), onceOnly: false,
  }
}

/** The capabilities in the order the form lists them, whatever order they were ticked in. */
export function toggled(list: readonly Capability[], capability: Capability): readonly Capability[] {
  return CAPABILITIES.filter((item) => (item === capability ? !list.includes(item) : list.includes(item)))
}

/** Whether anything typed or picked would be lost. */
export function changed(draft: KeyDraft, start: KeyDraft): boolean {
  return draft.name !== start.name || draft.access !== start.access || draft.everySpace !== start.everySpace || draft.expiry !== start.expiry
    || draft.onceOnly !== start.onceOnly || !sameSet(capabilitiesOf(draft), capabilitiesOf(start))
    || draft.spaceIds.length !== start.spaceIds.length || draft.spaceIds.some((id) => !start.spaceIds.includes(id))
}
