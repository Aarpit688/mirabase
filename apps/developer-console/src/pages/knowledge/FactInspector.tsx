/**
 * The inspector of a fact (`open=fact:<memory id>`): one read of the fact with its evidence (`view=evidence`), then
 * the whole `Inspector`: the sentence, its kind and state, the quotes it came from with their files, and, where the
 * deployment links memories, what it is related to. A fact to review is decided here (Confirm, Reject, Correct act on
 * its memory), one in effect is corrected or forgotten; Y N E and Del do the same while the focus is not on a row of
 * the page's list. The Knowledge page mounts it beside its wall; another page mounts it for a fact opened from one of
 * its own records.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { ApiError } from "../../api.ts"
import { useI18n, useStrings } from "../../i18n.ts"
import { isKeyOnly, knowledgeApi, MEMORY_LINKING_FEATURE, type FactDetail, type RelatedMemory } from "../../knowledge-api.ts"
import { onSettled, settledNow, useSettled } from "../../shell/held.ts"
import { useKeys } from "../../shell/keys.ts"
import { Skeleton, StateBlock, useErrorText } from "../../ui.tsx"
import { CameFrom } from "../../x/CameFrom.tsx"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { Inspector } from "../../x/Inspector.tsx"
import { onLinkClick, recordHref, useOpen } from "../../x/open.ts"
import { offerVerbs, useVerbs, type VerbScope } from "../../x/registry.ts"
import type { RecordInspectorProps, VerbChange } from "../../x/types.ts"
import { useCaps } from "../../x/use-caps.ts"
import { useVerbRun, VerbButtons } from "../../x/VerbButtons.tsx"
import { FactState } from "./FactState.tsx"
import { KNOWLEDGE_STRINGS } from "./strings.ts"
import { kindText, Sentence } from "./Sentence.tsx"
import { decisionOf, opensFile } from "./wall-model.ts"
import "./knowledge.css"

type Read =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly fact: FactDetail }
  | { readonly state: "failed"; readonly error: unknown }

/** The id as the API names the item: the address carries the memory id (`open=fact:mem_1`). */
export const factItemId = (id: string): string => (id.startsWith("fact:") ? id : `fact:${id}`)

function relationKey(related: RelatedMemory): "kn.rel.updates" | "kn.rel.updatedBy" | "kn.rel.extends" | "kn.rel.derives" | "kn.rel.contradicts" | "kn.rel.supports" | "kn.rel.merged_from" {
  if (related.relation === "updates") return related.direction === "out" ? "kn.rel.updates" : "kn.rel.updatedBy"
  return `kn.rel.${related.relation}`
}

/** Whether a row of the page's list has the focus: a key is then for that row, not for the open record. */
const focusInList = (): boolean => document.activeElement?.closest('[data-keys~="list"]') != null

/** `offers`: the page leaves it to the open fact to offer its verbs to the palette. */
export function FactInspector({ api, session, space, features, id, parent, onStep, onChanged, offers = false }: RecordInspectorProps & { readonly offers?: boolean }) {
  const { t, language } = useI18n()
  const s = useStrings(KNOWLEDGE_STRINGS)
  const errorText = useErrorText()
  const client = useMemo(() => knowledgeApi(api), [api])
  const itemId = factItemId(id)
  const { ref, close } = useOpen()
  const [read, setRead] = useState<{ readonly for: string; readonly value: Read }>({ for: itemId, value: { state: "loading" } })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let live = true
    setRead((now) => (now.for === itemId && now.value.state === "ready" ? now : { for: itemId, value: { state: "loading" } }))
    client.fact(itemId).then(
      (fact) => { if (live) setRead({ for: itemId, value: { state: "ready", fact } }) },
      (error: unknown) => {
        if (!live) return
        // A rejected fact is no longer read: what was decided on stays on the screen and says so.
        const rejected = error instanceof ApiError && error.status === 404 && settledNow().get(itemId)?.verb === "reject"
        setRead((now) => (rejected && now.for === itemId && now.value.state === "ready" ? now : { for: itemId, value: { state: "failed", error } }))
      },
    )
    return () => { live = false }
  }, [client, itemId, turn])
  const now: Read = read.for === itemId ? read.value : { state: "loading" }
  const fact = now.state === "ready" ? now.fact : undefined

  const linking = features?.has(MEMORY_LINKING_FEATURE) === true
  const memoryId = fact?.memory_id
  const [related, setRelated] = useState<{ readonly for: string; readonly items: readonly RelatedMemory[] } | undefined>(undefined)
  useEffect(() => {
    if (!linking || memoryId === undefined) return
    let live = true
    // Related memories are an addition: a failed read leaves the block out, the fact itself is drawn.
    client.related(memoryId).then((found) => { if (live) setRelated({ for: memoryId, items: found.data }) }, () => undefined)
    return () => { live = false }
  }, [client, linking, memoryId])
  const relatedNow = related !== undefined && related.for === memoryId ? related.items : []

  const caps = useCaps(api, session, space)
  // The fact is read again once its decision was sent or refused, wherever it was made.
  useEffect(() => onSettled((calls) => { if (calls.some((call) => call.ids.includes(itemId))) setTurn((value) => value + 1) }), [itemId])
  // A forgotten fact is no record any more: its inspector closes.
  const left = useRef({ close, open: false })
  left.current = { close, open: ref?.kind === "fact" && factItemId(ref.id) === itemId }
  const done = useCallback((change: VerbChange) => {
    onChanged?.(change)
    if (change.removed?.includes(itemId) === true && left.current.open) left.current.close()
  }, [onChanged, itemId])
  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space?.id, caps, done }), [api, space?.id, caps, done])
  const settled = useSettled().get(itemId)
  // Until the fact is read again a decision made on it offers no other: its line says what was decided.
  const decided = fact !== undefined && decisionOf(fact, settled) !== undefined
  const items = useMemo(() => (fact === undefined || decided ? [] : [fact]), [fact, decided])
  const verbs = useVerbs("fact", items, scope)
  useEffect(() => {
    if (!offers) return
    offerVerbs(items.length === 0 ? undefined : verbs)
    return () => { offerVerbs(undefined) }
  }, [offers, items, verbs])
  const run = useVerbRun(verbs)
  // A question is about the fact it was asked on: Previous and Next take it back.
  const takeBack = useRef(run.cancel)
  takeBack.current = run.cancel
  useEffect(() => { takeBack.current() }, [itemId])
  const press = (verbId: string) => (): void | false => {
    const verb = focusInList() ? undefined : verbs.menu.find((item) => item.id === verbId)
    if (verb === undefined) return false
    run.start(verb)
  }
  useKeys("page", { y: press("confirm"), n: press("reject"), e: press("correct"), Delete: press("forget") })

  const gone = now.state === "failed" && now.error instanceof ApiError && now.error.status === 404
  return (
    <Inspector
      icon="fact" title={t("x.kind.fact")} crumb={fact === undefined ? undefined : kindText(fact.kind, language)} parent={parent} verbs={verbs} onStep={onStep}
      foot={run.asking === undefined
        // Nothing to do on it (just decided, or a viewer): no empty foot.
        ? verbs.menu.length === 0 ? null : <VerbButtons key={itemId} set={verbs} list="foot" />
        : <ConfirmFoot text={run.asking.text} danger={run.asking.verb.danger === true} onConfirm={run.confirm} onCancel={run.cancel} />}
    >
      {now.state === "loading" && (
        <div className="x-kn-pending" aria-busy="true"><Skeleton height={16} width="86%" /><Skeleton height={16} width="54%" /><Skeleton height={10} width="30%" /></div>
      )}
      {now.state === "failed" && (
        gone
          ? <StateBlock title={s("kn.gone")} />
          : isKeyOnly(now.error)
            ? <StateBlock tone="limited" title={s("kn.session")} />
            : (
              <StateBlock tone="error" title={s("kn.failedRead")} action={<button type="button" className="x-button" onClick={() => { setTurn((value) => value + 1) }}>{t("common.retry")}</button>}>
                {errorText(now.error)}
              </StateBlock>
            )
      )}
      {fact !== undefined && (
        <>
          <p className="x-kn-fact-text"><Sentence text={fact.text} /></p>
          <p className="x-kn-fact-state">
            {fact.status === "candidate" ? <FactState fact={fact} settled={settled} /> : t("x.status.confirmed")}
          </p>
          <h3 className="x-kn-label">{s("kn.cameFrom")}</h3>
          {(fact.evidence ?? []).length === 0 && <p className="x-kn-note">{s("kn.noQuote")}</p>}
          <ul className="x-kn-evidence">
            {(fact.evidence ?? []).map((quote) => (
              <li key={quote.evidence_id}>
                <CameFrom
                  fileId={quote.entry_id} spaceId={space?.id} path={quote.path ?? s("kn.noPath")} quotes={quote.quote === undefined ? [] : [quote.quote]}
                  at={quote.evidence_id} opens={opensFile(caps, quote.path)} note={quote.stale ? s("kn.quoteStale") : undefined}
                />
              </li>
            ))}
          </ul>
          {relatedNow.length > 0 && (
            <>
              <h3 className="x-kn-label">{s("kn.related")}</h3>
              <ul className="x-kn-related">
                {relatedNow.map((item) => (
                  <li key={`${item.relation}:${item.direction}:${item.memory.id}`}>
                    <span className="x-kn-tag">{s(relationKey(item))}</span>
                    <a href={recordHref({ kind: "memory", id: item.memory.id }, space?.id)} onClick={onLinkClick}>{item.memory.text}</a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Inspector>
  )
}
