/**
 * Needs you: what asks the person for something, as rows with their actions at the right (`needs-model.ts` decides the
 * rows). Hidden when there is none. The rows are one list for the keyboard: J / K (or the arrows) move, Enter opens,
 * and on a memory to review Y confirms, N rejects, E corrects. The focus is not taken when the page loads: the letters
 * decide only after the person has moved to a row.
 *
 * Confirm, Reject and Reprocess are the verbs of the Memory and Files pages, read through the registry, so they do
 * here what they do there. A decided memory stays where it was, struck through, with Undo while the call is held
 * (`shell/held.ts`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import type { Api, Space } from "../../api.ts"
import { formatNumber, localeOf, useI18n, useStrings } from "../../i18n.ts"
import { failureReasonText } from "../../processing.ts"
import { placeHref } from "../../routes.ts"
import { undoHeld, useSettled } from "../../shell/held.ts"
import { useKeys } from "../../shell/keys.ts"
import { notify } from "../../shell/notice-store.ts"
import { useStored } from "../../shell/store.ts"
import type { Entry, Memory } from "../../space-data.ts"
import { tallyText } from "../../tally.ts"
import { ageText } from "../../time.ts"
import { ConfirmFoot } from "../../x/ConfirmFoot.tsx"
import { Menu } from "../../x/Menu.tsx"
import { onLinkClick, recordHref, spaceHref } from "../../x/open.ts"
import { shownPath } from "../../x/paths.ts"
import { useVerbContext, verbSetOf, VERBS, type Verb, type VerbScope, type VerbSet } from "../../x/registry.ts"
import { StateMark } from "../../x/StateMark.tsx"
import type { Capabilities, IconName } from "../../x/types.ts"
import { usePhone } from "../../x/use-phone.ts"
import { useVerbRun } from "../../x/VerbButtons.tsx"
import { needRows, NEEDS_CAP, type NeedRow, type NeedsInput } from "./needs-model.ts"
import { useOpenLabel } from "./open-label.ts"
import { HOME_STRINGS } from "./strings.ts"
import { failedRequestsHref, withIgnored, withoutIgnored } from "./verbs.ts"

const NO_IGNORED: readonly string[] = []
const MEMORY_BUTTONS: readonly string[] = ["confirm", "reject", "correct"]

const ICON: Readonly<Record<NeedRow["type"], IconName>> = {
  memory: "memory", moreReview: "memory", failed: "file", moreFailed: "file", key: "key", moreKeys: "key", agent: "agent", moreAgents: "agent",
  alert: "alert", moreAlerts: "alert", usage: "activity", space: "space", moreSpaces: "space", reviews: "check",
}

/** Whether a media query holds now; false where the browser has none (a test). */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches)
  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined
    const media = matchMedia(query)
    const changed = () => { setMatches(media.matches) }
    changed()
    media.addEventListener("change", changed)
    return () => { media.removeEventListener("change", changed) }
  }, [query])
  return matches
}

/** The buttons of a row that run registry verbs: drawn disabled from the static table until the verbs are read. */
function VerbActions<T extends { readonly id: string }>({ kind, ids, set, quiet }: {
  readonly kind: "memory" | "file"
  readonly ids: readonly string[]
  readonly set: VerbSet<T>
  /** The verb ids drawn without an outline (`Correct`: it leads to a form). */
  readonly quiet?: readonly string[]
}) {
  const { t } = useI18n()
  const box = useRef<HTMLSpanElement>(null)
  const { asking, busy, start, confirm, cancel } = useVerbRun(set)
  if (asking !== undefined) {
    return <ConfirmFoot text={asking.text} danger={asking.verb.danger === true} onConfirm={confirm} onCancel={cancel} returnTo={() => box.current?.closest<HTMLElement>("[data-row]")} />
  }
  const list: readonly Verb<T>[] = set.items.length === 1 ? set.menu : set.bulk
  // A verb that cannot run on this record (reprocessing a file that will fail again) is not drawn here: a row has no
  // room to say why, and the record it opens does.
  const shown: readonly { readonly id: string; readonly label: string; readonly verb: Verb<T> | undefined }[] = set.ready
    ? ids.flatMap((id) => {
      const verb = list.find((item) => item.id === id)
      return verb === undefined || set.reasonOf(verb) !== undefined ? [] : [{ id, label: t(verb.label), verb }]
    })
    : ids.flatMap((id) => {
      const info = VERBS[kind].find((item) => item.id === id)
      return info === undefined ? [] : [{ id, label: t(info.label), verb: undefined }]
    })
  return (
    <span ref={box} className="x-home-verbs" aria-busy={!set.ready || busy !== undefined}>
      {shown.map(({ id, label, verb }) => (
        <button
          key={id} type="button" className={quiet?.includes(id) === true ? "x-button x-home-bare" : "x-button"} data-size="small" data-verb={id}
          disabled={verb === undefined || busy !== undefined}
          onClick={() => { if (verb !== undefined) start(verb) }}
        >
          {label}
        </button>
      ))}
    </span>
  )
}

function RowLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a className="x-button x-home-bare" data-size="small" data-go="true" href={href} onClick={onLinkClick}>
      {children}<i className="x-icon x-home-chevron" data-icon="right" data-size="10" aria-hidden="true" />
    </a>
  )
}

export type NeedsYouProps = {
  readonly api: Api
  readonly space: Space
  readonly caps: Capabilities
  readonly input: Omit<NeedsInput, "spaceId" | "ignored" | "decided" | "drawn" | "now" | "cap">
  /** The path of the file a memory came from, where Home knows it. */
  readonly pathOf: (entryId: string) => string | undefined
  /** Some of the checks (keys, requests, alerts) could not be read. */
  readonly partial: boolean
  readonly onRetry: () => void
  /** A verb ran on a record: the lists of Home are read again. */
  readonly onChanged: () => void
}

export function NeedsYou({ api, space, caps, input, pathOf, partial, onRetry, onChanged }: NeedsYouProps) {
  const { t, language } = useI18n()
  const s = useStrings(HOME_STRINGS)
  const openLabel = useOpenLabel()
  const phone = usePhone()
  const coarse = useMedia("(pointer: coarse)")
  const [keysOn] = useStored<boolean>("keys", true)
  const [ignored, setIgnored] = useStored<readonly string[]>(`ignored.${space.id}`, NO_IGNORED)
  const settled = useSettled()
  const decided = useMemo(() => new Set([...settled].filter(([, state]) => state.state !== "failed").map(([id]) => id)), [settled])
  // The memory rows drawn so far: a decided row keeps its place, and the next one to review joins below it.
  const drawn = useRef<{ readonly space: string; readonly rows: readonly Memory[] }>({ space: space.id, rows: [] })
  if (drawn.current.space !== space.id) drawn.current = { space: space.id, rows: [] }
  const now = new Date()
  const rows = needRows({ ...input, spaceId: space.id, ignored, decided, drawn: drawn.current.rows, now, cap: phone ? 1 : NEEDS_CAP })
  drawn.current = { space: space.id, rows: rows.flatMap((row) => (row.type === "memory" ? [row.memory] : [])) }

  const scope = useMemo<VerbScope>(() => ({ api, spaceId: space.id, caps, done: () => { onChanged() } }), [api, space.id, caps, onChanged])
  const memoryVerbs = useVerbContext<Memory>("memory", scope)
  const fileVerbs = useVerbContext<Entry>("file", scope)

  // ---- One list for the keyboard: a roving tab stop, J / K and the arrows, Y / N / E on a memory row. ----
  const list = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState<string | undefined>(undefined)
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const keys = rows.map((row) => row.key)
  const stop = active !== undefined && keys.includes(active) ? active : keys[0]
  const focusRow = (key: string | undefined) => {
    if (key === undefined) return
    setActive(key)
    list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus()
  }
  const step = (by: number) => {
    const at = stop === undefined ? -1 : keys.indexOf(stop)
    focusRow(keys[Math.min(keys.length - 1, Math.max(0, at + by))])
  }
  const rowNow = (): NeedRow | undefined => rows.find((row) => row.key === focused)
  const setOf = (memory: Memory): VerbSet<Memory> => verbSetOf("memory", memoryVerbs.verbs, [memory], memoryVerbs.ctx)
  const decide = (id: "confirm" | "reject" | "correct"): false | undefined => {
    const row = rowNow()
    if (row?.type !== "memory" || decided.has(row.memory.id)) return false
    const set = setOf(row.memory)
    const verb = set.menu.find((item) => item.id === id)
    if (verb === undefined || set.reasonOf(verb) !== undefined) return false
    void set.run(verb)
    // The row stays, settled; the next row is the one to decide now.
    if (id !== "correct") step(1)
    return undefined
  }
  const open = (): false | undefined => {
    const row = rowNow()
    if (row === undefined) return false
    const main = list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.key)}"] [data-main]`)
    if (main === null || main === undefined) return false
    main.click()
    return undefined
  }
  useKeys("list", {
    j: () => { step(1) }, k: () => { step(-1) }, ArrowDown: () => { step(1) }, ArrowUp: () => { step(-1) },
    Home: () => { focusRow(keys[0]) }, End: () => { focusRow(keys.at(-1)) },
    Enter: open, y: () => decide("confirm"), n: () => decide("reject"), e: () => decide("correct"),
  })

  if (rows.length === 0 && !partial) return null

  const number = (n: number): string => formatNumber(n, language)
  const ignore = (entry: Entry) => {
    const next = withIgnored(ignored, entry.id)
    setIgnored(next)
    notify({ text: s("home.ignored", { path: shownPath(entry.file?.path ?? entry.title) }), undo: () => { setIgnored(withoutIgnored(next, entry.id)) } })
  }

  const draw = (row: NeedRow): { readonly text: ReactNode; readonly actions: ReactNode; readonly done?: boolean } => {
    switch (row.type) {
      case "memory": {
        const { memory } = row
        const state = settled.get(memory.id)
        const path = memory.entry_id === undefined ? undefined : pathOf(memory.entry_id)
        const done = state !== undefined && state.state !== "failed"
        return {
          // Struck through, but for a correction: its row shows the new text, which stands.
          done: done && state.newText === undefined,
          text: (
            <>
              <a className="x-home-item-main" data-main="true" href={recordHref({ kind: "memory", id: memory.id }, space.id)} onClick={onLinkClick} tabIndex={-1}>{(done ? state.newText : undefined) ?? memory.text}</a>
              {/* A decided row keeps its two lines: the row below must not move under the pointer. */}
              <span className="x-home-item-note">
                {done ? <span className="x-home-settled">{t(state.verb === "reject" ? "status.rejected" : "x.status.confirmed")}</span> : <StateMark state="review" />}
                {path !== undefined && <span className="x-mono">{shownPath(path)}</span>}
              </span>
            </>
          ),
          actions: done
            ? (
              <span className="x-home-verbs">
                {state.state === "held" && <button type="button" className="x-button" data-size="small" onClick={(event) => { const row = event.currentTarget.parentElement?.closest<HTMLElement>("[tabindex]"); undoHeld(memory.id); row?.focus() }}>{t("x.undo")}</button>}
              </span>
            )
            : <VerbActions kind="memory" ids={MEMORY_BUTTONS} set={setOf(memory)} quiet={["correct"]} />,
        }
      }
      case "moreReview":
        return {
          text: s("home.needs.moreReview", { n: tallyText(row.n, language) }),
          actions: <RowLink href={`${spaceHref("/memory", space.id)}&status=candidate`}><span data-main="true">{s("home.review")}</span></RowLink>,
        }
      case "failed": {
        const { entry } = row
        const path = shownPath(entry.file?.path ?? entry.title)
        const [before, after] = s("home.needs.failed", { path: "\u0000" }).split("\u0000")
        return {
          text: (
            <>
              <span className="x-home-item-main">{before}<span className="x-mono">{path}</span>{after}</span>
              <span className="x-home-item-note"> · {failureReasonText(entry.knowledge.error?.code, language)}</span>
            </>
          ),
          actions: (
            <>
              <VerbActions kind="file" ids={["reprocess"]} set={verbSetOf("file", fileVerbs.verbs, [entry], fileVerbs.ctx)} />
              <RowLink href={recordHref({ kind: "file", id: entry.id }, space.id)}><span data-main="true">{t("x.open")}</span></RowLink>
              <Menu label={t("x.moreActions")} items={[{ id: "ignore", label: s("home.ignore"), onSelect: () => { ignore(entry) } }]} />
            </>
          ),
        }
      }
      case "moreFailed":
        return {
          text: s("home.needs.moreFailed", { n: tallyText(row.n, language) }),
          actions: (
            <>
              <VerbActions kind="file" ids={["reprocess"]} set={verbSetOf("file", fileVerbs.verbs, row.entries, fileVerbs.ctx)} />
              <RowLink href={`${spaceHref("/files", space.id)}&state=failed`}><span data-main="true">{t("x.open")}</span></RowLink>
            </>
          ),
        }
      case "key": {
        const [before, after] = (row.days === 0 ? s("home.needs.keyToday", { name: "\u0000" }) : s("home.needs.key", { name: "\u0000", n: row.days })).split("\u0000")
        const used = row.apiKey.last_used_at
        return {
          text: (
            <>
              <span className="x-home-item-main">{before}<span className="x-mono">{row.apiKey.name}</span>{after}</span>
              <span className="x-home-item-note"> · {used === undefined ? s("home.needs.neverUsed") : s("home.needs.lastUsed", { time: ageText(used, language, now) })}</span>
            </>
          ),
          actions: <RowLink href={placeHref("agents.keys")}><span data-main="true">{openLabel("agents.keys")}</span></RowLink>,
        }
      }
      case "moreKeys":
        return { text: s("home.needs.moreKeys", { n: number(row.n) }), actions: <RowLink href={placeHref("agents.keys")}><span data-main="true">{t("x.open")}</span></RowLink> }
      case "agent":
        return {
          text: (
            <>
              <span className="x-home-item-main">{s("home.needs.agent", { agent: input.agentName(row.sample), n: tallyText(row.n, language) })}</span>
              <span className="x-home-item-note"> · {s(`home.needs.agent.${row.cause}`)}</span>
            </>
          ),
          actions: <RowLink href={failedRequestsHref(row.cause, row.sample)}><span data-main="true">{t("x.open")}</span></RowLink>,
        }
      case "moreAgents":
        return { text: s("home.needs.moreAgents", { n: number(row.n) }), actions: <RowLink href={failedRequestsHref(row.cause)}><span data-main="true">{t("x.open")}</span></RowLink> }
      case "alert": {
        const paused = row.alert.kind === "balance_depleted" || row.alert.kind === "debt"
        return {
          text: (
            <>
              <span className="x-home-item-main">{s(`home.alert.${row.alert.kind}`)}</span>
              <span className="x-home-item-note"> · {paused ? s("home.alert.paused") : ageText(row.alert.created_at, language, now)}</span>
            </>
          ),
          actions: <RowLink href={placeHref("settings.usage")}><span data-main="true">{openLabel("settings.usage")}</span></RowLink>,
        }
      }
      case "moreAlerts":
        return { text: s("home.needs.moreAlerts", { n: tallyText(row.n, language) }), actions: <RowLink href={placeHref("settings.usage")}><span data-main="true">{openLabel("settings.usage")}</span></RowLink> }
      case "usage":
        return {
          text: (
            <>
              <span className="x-home-item-main">{s("home.needs.usage", { n: number(row.percent) })}</span>
              <span className="x-home-item-note"> · {s("home.needs.resets", { date: new Date(row.resets).toLocaleDateString(localeOf(language), { month: "short", day: "numeric", timeZone: "UTC" }) })}</span>
            </>
          ),
          actions: <RowLink href={placeHref("settings.usage")}><span data-main="true">{openLabel("settings.usage")}</span></RowLink>,
        }
      case "space": {
        const values = { space: row.name, n: tallyText(row.failed, language), m: tallyText(row.review, language) }
        const key = row.failed.n > 0 && row.review.n > 0 ? "home.needs.space" : row.failed.n > 0 ? "home.needs.spaceFailed" : "home.needs.spaceReview"
        return { text: s(key, values), actions: <RowLink href={spaceHref("/", row.spaceId)}><span data-main="true">{t("x.open")}</span></RowLink> }
      }
      case "moreSpaces":
        return { text: s("home.needs.moreSpaces", { n: number(row.n) }), actions: <RowLink href={placeHref("settings.spaces")}><span data-main="true">{t("x.open")}</span></RowLink> }
      case "reviews":
        return { text: s("home.needs.reviews", { n: number(row.n) }), actions: <RowLink href="/reviews"><span data-main="true">{openLabel("reviews")}</span></RowLink> }
    }
  }

  const hint = keysOn && !coarse && rows.find((row) => row.key === focused)?.type === "memory" && !decided.has(focused?.slice("memory:".length) ?? "")
  return (
    <section className="x-home-block" data-block="needs" aria-labelledby="x-home-needs">
      <div className="x-home-head">
        <h2 id="x-home-needs" className="x-lab">{s("home.needs")}</h2>
        <span className="x-spacer" />
        <span className="x-home-hint" aria-hidden={hint ? undefined : true} data-on={hint ? "true" : undefined}>
          <kbd className="x-kbd">Y</kbd>{s("home.hint.confirm")}<kbd className="x-kbd">N</kbd>{s("home.hint.reject")}<kbd className="x-kbd">E</kbd>{s("home.hint.correct")}
        </span>
      </div>
      <ul
        ref={list} className="x-home-needs" data-keys="list" data-testid="needs"
        onFocus={(event) => {
          const target = event.target as HTMLElement
          const row = target.closest<HTMLElement>("[data-row]")
          if (row === null) return
          setActive(row.dataset["row"])
          // The letters work on the row itself, not on a button inside it: the hint stands only then.
          setFocused(target === row ? row.dataset["row"] : undefined)
        }}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined) }}
      >
        {rows.map((row) => {
          const { text, actions, done } = draw(row)
          return (
            <li key={row.key} className="x-home-item" data-row={row.key} data-type={row.type} data-done={done === true ? "true" : undefined} tabIndex={row.key === stop ? 0 : -1}>
              <i className="x-icon" data-icon={ICON[row.type]} aria-hidden="true" />
              <span className="x-home-item-text">{text}</span>
              <span className="x-home-item-actions">{actions}</span>
            </li>
          )
        })}
      </ul>
      {partial && (
        <p className="x-home-partial">
          <span>{s("home.needs.partial")}</span>
          <button type="button" className="x-button x-home-bare" data-size="small" onClick={onRetry}>{t("common.retry")}</button>
        </p>
      )}
    </section>
  )
}
