/**
 * The two optional parts of the Memory page, each shown only where the deployment has its feature and this session
 * may read it: the Profile of the Space (`memory_profile`, `GET /v2/spaces/{id}/profile`) beside the graph, and the
 * memories related to a selected one (`memory_linking`, `GET /v2/memories/{id}/related`) in its detail card.
 * A read that is not there (404) or not for this session (403) leaves the part out; no placeholder.
 */
import { useEffect, useMemo, useState } from "react"

import type { Api } from "../api.ts"
import { kindLabel, StatusChip } from "../board.tsx"
import { useFeatures } from "../features.ts"
import { localeOf, lookup, useI18n, type Language, type MessageKey } from "../i18n.ts"
import {
  MEMORY_LINKING_FEATURE, MEMORY_PROFILE_FEATURE, isUnavailable, knowledgeApi,
  type Profile, type RelatedMemories, type RelatedMemory,
} from "../knowledge-api.ts"
import { setPanel, setProfileAvailable, useMemoryPanels } from "../memory-panels.ts"
import { ErrorNote, formatDateTime, useErrorText } from "../ui.tsx"

type Read<T> = { readonly state: "loading" } | { readonly state: "ready"; readonly value: T } | { readonly state: "none" } | { readonly state: "failed"; readonly error: string }

/** A read made only when `enabled`; `none` when it is off, missing or not for this session. */
function useOptional<T>(enabled: boolean | undefined, key: string, read: () => Promise<T>): Read<T> {
  const errorText = useErrorText()
  const [state, setState] = useState<Read<T>>({ state: "loading" })
  useEffect(() => {
    if (enabled === undefined) return
    if (!enabled) {
      setState({ state: "none" })
      return
    }
    let stopped = false
    setState({ state: "loading" })
    read().then((value) => { if (!stopped) setState({ state: "ready", value }) }, (caught: unknown) => {
      if (!stopped) setState(isUnavailable(caught) ? { state: "none" } : { state: "failed", error: errorText(caught) })
    })
    return () => { stopped = true }
  }, [enabled, key, errorText])
  return state
}

const SECTION_LABEL: Readonly<Record<string, MessageKey>> = {
  identity: "profile.identity", preferences: "profile.preferences", goals: "profile.goals",
  ways_of_working: "profile.waysOfWorking", relationships: "profile.relationships",
}

/**
 * A profile as read. Rendered on its own in the tests. `collapsed` hides it on screens wide enough to have the
 * toggle (the phone layout always lists it under the graph); `onClose` adds the button that closes it.
 */
export function ProfileView({ profile, onOpen, collapsed = false, onClose }: {
  readonly profile: Profile
  readonly onOpen?: ((memoryId: string, text: string) => void) | undefined
  readonly collapsed?: boolean
  readonly onClose?: (() => void) | undefined
}) {
  const { t, language } = useI18n()
  const sections = profile.sections.filter((section) => section.items.length > 0)
  return (
    <aside id="memory-profile" className={collapsed ? "memory-side is-collapsed" : "memory-side"} aria-labelledby="profile-title">
      <div className="memory-side-head">
        <h2 id="profile-title" className="section-title">{t("profile.title")}</h2>
        {onClose !== undefined && <button type="button" className="button button-small button-quiet memory-side-close" title={t("profile.hide")} onClick={onClose}>{t("common.close")}</button>}
      </div>
      <p className="small muted profile-lead">{t("profile.lead")}</p>
      {sections.length === 0 && <p className="small muted">{t("profile.empty")}</p>}
      {sections.map((section) => (
        <div key={section.name} className="profile-section">
          <h3 className="section-title is-sub">{lookup(language, SECTION_LABEL[section.name] ?? "", section.title)}</h3>
          <ul className="detail-list profile-items">
            {section.items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => { onOpen?.(item.id, item.text) }}>
                  <span className="profile-text">{item.text}</span>
                  {item.status === "candidate" && <StatusChip state="candidate" />}
                  {item.stale === true && <span className="kn-tag kn-tag-quiet">{t("profile.stale")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {profile.updated_at !== undefined && <p className="small muted">{t("profile.updated", { time: formatDateTime(profile.updated_at, language) })}</p>}
    </aside>
  )
}

/** The Profile beside the graph. Nothing at all where the deployment or the session does not have it. */
export function ProfilePanel({ api, spaceId, onOpen }: { readonly api: Api; readonly spaceId: string | undefined; readonly onOpen?: (memoryId: string, text: string) => void }) {
  const features = useFeatures(api)
  const client = useMemo(() => knowledgeApi(api), [api])
  const enabled = features === undefined || spaceId === undefined ? undefined : features.has(MEMORY_PROFILE_FEATURE)
  const read = useOptional<Profile>(enabled, spaceId ?? "", () => client.profile(spaceId ?? ""))
  const { panels } = useMemoryPanels()
  // The toggle in the graph's toolbar is enabled only while there is a Profile to show.
  const available = read.state === "ready"
  useEffect(() => {
    setProfileAvailable(available)
    return () => { setProfileAvailable(false) }
  }, [available])
  if (read.state === "failed") return <ErrorNote>{read.error}</ErrorNote>
  if (read.state !== "ready") return null
  return (
    <ProfileView
      profile={read.value} onOpen={onOpen} collapsed={!panels.profile}
      onClose={() => { setPanel("profile", false); document.getElementById("graph-profile-toggle")?.focus() }}
    />
  )
}

const RELATION_LABEL: Readonly<Record<string, MessageKey>> = {
  "updates:out": "chain.rel.replaces", "updates:in": "chain.rel.replacedBy",
  "merged_from:out": "chain.rel.mergedFrom", "merged_from:in": "chain.rel.mergedInto",
  "supports:out": "related.rel.sameSentence", "supports:in": "related.rel.sameSentence",
  "extends:out": "chain.rel.extends", "extends:in": "chain.rel.extendedBy",
  "derives:out": "chain.rel.derives", "derives:in": "chain.rel.derivedFrom",
  "contradicts:out": "chain.rel.contradicts", "contradicts:in": "chain.rel.contradicts",
}

export function relationLabel(item: Pick<RelatedMemory, "relation" | "direction">, language: Language): string {
  return lookup(language, RELATION_LABEL[`${item.relation}:${item.direction}`] ?? "", item.relation)
}

/** Related memories as read. Rendered on its own in the tests. */
export function RelatedView({ related, onSelect, exclude = [] }: {
  readonly related: RelatedMemories
  readonly onSelect: (memoryId: string) => void
  /** Memories the card already lists (under Replaces and Current value): not repeated here. */
  readonly exclude?: readonly string[]
}) {
  const { t, language } = useI18n()
  const items = related.data.filter((item) => !exclude.includes(item.memory.id))
  return (
    <>
      <h4>{t("related.title", { count: `${items.length.toLocaleString(localeOf(language))}${related.has_more ? "+" : ""}` })}</h4>
      {items.length === 0
        ? <p className="small muted">{t("chain.noRelated")}</p>
        : (
          <ul className="detail-list related-list">
            {items.map((item) => (
              <li key={`${item.relation}-${item.direction}-${item.memory.id}`}>
                <button type="button" onClick={() => { onSelect(item.memory.id) }}>
                  <span className="kn-tag">{relationLabel(item, language)}</span>
                  {/* The text gets the full width; the kind goes on a muted line under it. */}
                  <span className="related-body">
                    <span className="related-text">{item.memory.text}</span>
                    <span className="related-kind small muted">{kindLabel(item.memory.kind, language)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </>
  )
}

/** Related memories in the detail card of one memory. */
export function RelatedMemoriesPanel({ api, memoryId, onSelect, exclude }: {
  readonly api: Api
  readonly memoryId: string
  readonly onSelect: (memoryId: string) => void
  readonly exclude?: readonly string[]
}) {
  const features = useFeatures(api)
  const client = useMemo(() => knowledgeApi(api), [api])
  const enabled = features === undefined ? undefined : features.has(MEMORY_LINKING_FEATURE)
  const read = useOptional<RelatedMemories>(enabled, memoryId, () => client.related(memoryId))
  if (read.state === "failed") return <ErrorNote>{read.error}</ErrorNote>
  if (read.state !== "ready") return null
  return <RelatedView related={read.value} onSelect={onSelect} {...(exclude === undefined ? {} : { exclude })} />
}
