/**
 * The command palette (`⌘K`): one field over the records of a Space or of every Space, the pages, and the actions.
 *
 * Sections stand in a fixed order. An empty field: Continue (the records opened last), Actions, Go to. A text: Files,
 * Memory, Knowledge (read by `shell/palette-results.tsx`, which loads when the palette opens), then Ask, Go to and
 * Actions, which need no read. The verbs of the page's record stand under a head of their own that names the record.
 * Typing never sends a billed request: the Ask row is an address that runs one request when chosen. Enter opens the
 * first record, page or action; while Files and Memory have not answered it waits for them, so the row it runs is the
 * one the person will see highlighted.
 */
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"

import { edition } from "#edition"
import { managesTeam, type Api, type Session, type Space } from "../api.ts"
import { addsContent } from "../edition/types.ts"
import { chooseTheme, readThemeChoice, type ThemeChoice } from "../color-scheme.ts"
import { guideStatus, setGuideHidden } from "../guide-store.ts"
import { htmlLang, LANGUAGE_NAMES, LANGUAGES, translator, useI18n, useStrings, type Language } from "../i18n.ts"
import type { FactItem } from "../knowledge-api.ts"
import { browserStorage } from "../mcp-toolsets.ts"
import { GROUP_LABELS, SPACE_ROUTES, type ROUTES, type RoutePath } from "../routes.ts"
import { pixelIconPath } from "../section-icons.ts"
import type { Entry, Memory } from "../space-data.ts"
import { isComposing } from "../x/composing.ts"
import { ConfirmFoot } from "../x/ConfirmFoot.tsx"
import { followLink, spaceHref } from "../x/open.ts"
import { useOfferedVerbs, VERBS, type Verb, type VerbSet } from "../x/registry.ts"
import type { Capabilities, IconName } from "../x/types.ts"
import { useCaps } from "../x/use-caps.ts"
import { keyHint, useVerbRun } from "../x/VerbButtons.tsx"
import { writeReason } from "./drop.ts"
import { focusedNow, giveBack } from "./focus.ts"
import { useModalLayer } from "./modal-store.ts"
import { askNewSpace } from "./new-space.ts"
import {
  ADDS_CONTENT, askHref, autoRow, compileHref, CREATE_ROWS, filteredFilesHref, filterPaletteItems, markParts, PAGE_KEYWORDS, pastedId, pastedPage, queryOf, recordName, searchable, stepRow,
} from "./palette.ts"
import { PALETTE_STRINGS } from "./palette.strings.ts"
import { NavIcon } from "./sidebar.ts"
import { askUpload } from "./upload-store.ts"

/** What the frame gives the palette. */
export type CommandPaletteProps = {
  readonly open: boolean
  readonly onClose: () => void
  /** For the result reads (`findEntries`, `findMemories`, `knowledgeApi.facts`); none is made before two characters. */
  readonly api: Api
  readonly session: Session
  /** The Space in view: the scope of the results and of `Ask <Space>`. */
  readonly space: Space | undefined
  /** `knowledge_map` decides whether facts can be searched. */
  readonly features: ReadonlySet<string> | undefined
  readonly routes: readonly (typeof ROUTES)[number][]
  readonly current: RoutePath | undefined
}

/** A record a result row stands for: `→` lists its verbs. */
export type RecordTarget =
  | { readonly kind: "file"; readonly item: Entry; readonly spaceId: string | undefined; readonly name: string }
  | { readonly kind: "memory"; readonly item: Memory; readonly spaceId: string | undefined; readonly name: string }
  | { readonly kind: "fact"; readonly item: FactItem; readonly spaceId: string | undefined; readonly name: string }

/** A row as the keyboard sees it: what Enter does, and whether it is passed by. */
export type NavRow = {
  readonly id: string
  readonly run: () => void
  /**
   * A row that is there for any text (the two Ask rows, Files filtered by the text): never the row Enter runs by itself
   * while a row that matches the text is listed.
   */
  readonly ask?: boolean
  /** Shown, not runnable (a verb with a reason, a row still loading). */
  readonly disabled?: boolean
  readonly record?: RecordTarget
}

/** What the result sections tell the palette: their rows in order, and whether Enter must wait for them. */
export type ResultsReport = {
  readonly rows: readonly NavRow[]
  readonly busy: boolean
  /** Every record read answered and none found a row: the palette says so. */
  readonly none: boolean
  readonly flush: () => void
}

export type ResultsProps = {
  readonly api: Api
  readonly session: Session
  readonly space: Space | undefined
  readonly features: ReadonlySet<string> | undefined
  readonly query: string
  readonly all: boolean
  readonly listId: string
  readonly activeId: string | undefined
  readonly onReport: (report: ResultsReport) => void
  readonly onPick: (id: string) => void
  /** Closes the palette and opens an address of the console. */
  readonly go: (href: string) => void
}

const Results = lazy(() => import("./palette-results.tsx").then((module) => ({ default: module.PaletteResults })))
const RecordVerbs = lazy(() => import("./palette-results.tsx").then((module) => ({ default: module.RecordVerbs })))

/** Other names a language is searched by, besides its own name (the label). */
const LANGUAGE_KEYWORDS: Readonly<Record<Language, string>> = {
  en: "en english inglés 英文 英语",
  zh: "zh chinese chino 中文 汉语",
  es: "es spanish español espanol 西班牙语",
}

const THEMES: readonly { readonly choice: ThemeChoice; readonly label: "pal.theme.light" | "pal.theme.dark" | "pal.theme.system"; readonly keywords: string }[] = [
  { choice: "light", label: "pal.theme.light", keywords: "light bright 浅色 亮色 claro" },
  { choice: "dark", label: "pal.theme.dark", keywords: "dark night 深色 暗色 oscuro" },
  { choice: "system", label: "pal.theme.system", keywords: "system auto automatic 系统 自动 sistema" },
]

const PAGE_ICONS: Readonly<Record<string, IconName>> = {
  "/": "home", "/files": "file", "/knowledge": "knowledge", "/memory": "memory", "/context": "context",
  "/agents": "agent", "/activity": "activity",
  "/reviews": "check",
  "/spaces": "space", "/team": "person", "/usage": "settings", "/billing": "settings",
}

/** A record's name in the head of its actions and in the crumb: this many characters of a sentence. */
const NAME_CHARS = 48
export const shortName = (text: string): string => ([...text].length > NAME_CHARS ? `${[...text].slice(0, NAME_CHARS).join("")}…` : text)

/** The scope control's chevron, drawn like the frame's pixel icons. */
const CHEVRON = pixelIconPath([".....", "#...#", ".#.#.", "..#..", "....."])

/** The DOM id of a row's option, for `aria-activedescendant`. */
export function optionId(listId: string, rowId: string): string {
  return `${listId}-${rowId}`
}

/** A text with every occurrence of the query marked. */
export function Marked({ text, query }: { readonly text: string; readonly query: string }) {
  return <>{markParts(text, query).map((part, at) => (part.hit ? <mark key={at}>{part.text}</mark> : part.text))}</>
}

/** A section of the list: its name in mono caps after a slash, and the number of rows shown. */
export function PaletteGroup({ id, label, count, busy = false, children }: {
  readonly id: string
  readonly label: ReactNode
  readonly count?: string | undefined
  readonly busy?: boolean
  readonly children: ReactNode
}) {
  return (
    <div role="group" className="x-pal-group" aria-labelledby={id} aria-busy={busy} data-section={id.slice(id.lastIndexOf("-") + 1)}>
      <div className="x-pal-label" id={id}>
        <span className="x-pal-name">{label}</span>
        {count !== undefined && <span className="x-pal-count">{count}</span>}
      </div>
      {children}
    </div>
  )
}

/** One row: icon, text (what is muted goes in `.x-pal-meta`), and what stands at the right. */
export function PaletteRow({ id, active, icon, children, extra, reason, danger = false, lang, onRun, onPick }: {
  readonly id: string
  readonly active: boolean
  readonly icon: IconName
  readonly children: ReactNode
  readonly extra?: ReactNode
  /** Why the row cannot be run now: drawn disabled, with this as visible text. */
  readonly reason?: string | undefined
  readonly danger?: boolean
  readonly lang?: string | undefined
  readonly onRun: () => void
  readonly onPick: () => void
}) {
  const row = useRef<HTMLDivElement>(null)
  // The highlighted row is kept in view while the keyboard moves it.
  useEffect(() => { if (active) row.current?.scrollIntoView?.({ block: "nearest" }) }, [active])
  return (
    <div
      ref={row} id={id} role="option" className="x-pal-row" aria-selected={active} aria-disabled={reason === undefined ? undefined : true}
      data-danger={danger ? "true" : undefined}
      // The field keeps the focus: a row is pressed, not focused.
      onMouseDown={(event) => { event.preventDefault() }}
      onMouseMove={onPick}
      onClick={() => { if (reason === undefined) onRun() }}
    >
      <i className="x-icon" data-icon={icon} aria-hidden="true" />
      <span className="x-pal-text" lang={lang}>{children}{reason !== undefined && <span className="x-pal-meta"> {reason}</span>}</span>
      <span className="x-pal-extra">{extra}{active && reason === undefined && <kbd aria-hidden="true">↵</kbd>}</span>
    </div>
  )
}

/** A row the palette draws itself (Ask, Go to, Actions, the options of Theme and Language). */
type OwnRow = NavRow & {
  readonly icon: IconName
  readonly label: string
  readonly meta?: string | undefined
  readonly keywords: string
  readonly group: string
  readonly lang?: string | undefined
  readonly current?: boolean
  readonly reason?: string | undefined
  readonly danger?: boolean
  readonly hint?: string | undefined
}
/** `of`: what the actions are for; the head writes it as it is, not in capitals. */
type OwnGroup = { readonly id: string; readonly label: string; readonly of?: string | undefined; readonly rows: readonly OwnRow[] }

/** The head of a section with the name of its record in the hand it was written in: a path in capitals is another path. */
function headOf(group: OwnGroup): ReactNode {
  const at = group.of === undefined ? -1 : group.label.indexOf(group.of)
  if (group.of === undefined || at < 0) return group.label
  return <>{group.label.slice(0, at)}<span className="x-pal-of">{group.of}</span>{group.label.slice(at + group.of.length)}</>
}

type View = { readonly kind: "root" } | { readonly kind: "theme" } | { readonly kind: "language" } | { readonly kind: "record"; readonly record: RecordTarget }
const ROOT: View = { kind: "root" }
const NO_REPORT: ResultsReport = { rows: [], busy: false, none: false, flush: () => undefined }

type AnyVerb = Verb<{ readonly id: string }>
type AnySet = VerbSet<{ readonly id: string }>

export function CommandPalette(props: CommandPaletteProps) {
  // Read here, not in the dialog: an opening then knows at once what may be added, and no row leaves the list.
  const caps = useCaps(props.api, props.session, props.space)
  // Mounted while open: every opening starts from an empty field, the Space in view and the first view.
  return props.open ? <PaletteDialog {...props} caps={caps} /> : null
}

function PaletteDialog({ onClose, api, session, space, features, routes, current, caps }: CommandPaletteProps & { readonly caps: Capabilities }) {
  const { t, language, setLanguage } = useI18n()
  const s = useStrings(PALETTE_STRINGS)
  const [text, setText] = useState("")
  const [all, setAll] = useState(space === undefined)
  const [view, setView] = useState<View>(ROOT)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [report, setReport] = useState<ResultsReport>(NO_REPORT)
  const [recordSet, setRecordSet] = useState<AnySet | undefined>(undefined)
  // Enter pressed while Files and Memory had not answered: run when they have.
  const [entered, setEntered] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const query = queryOf(text)
  useModalLayer(true)

  // Focus goes to the field, and back to where it was when the palette closes.
  useLayoutEffect(() => {
    const before = focusedNow()
    input.current?.focus()
    return () => { giveBack(before?.isConnected === true ? before : null) }
  }, [])

  const go = useCallback((href: string) => {
    onClose()
    followLink(href)
  }, [onClose])

  const offered = useOfferedVerbs()
  const verbSet = view.kind === "record" ? recordSet : offered
  const verbs = useVerbRun<{ readonly id: string }>(verbSet)
  const startVerb = (set: AnySet, verb: AnyVerb) => {
    const asks = set.confirmOf(verb) !== undefined
    verbs.start(verb)
    // A verb that confirms asks in the foot of this dialog; any other runs at once and the palette is done.
    if (!asks) onClose()
  }

  const groups = useMemo<readonly OwnGroup[]>(() => {
    const english = translator("en")
    const verbRows = (set: AnySet | undefined, shown: boolean): readonly OwnRow[] => {
      if (set === undefined) return []
      const list = set.items.length > 1 ? set.bulk : set.palette
      // Until the verbs' chunk is read the names are known (`VERBS`): the rows hold their place, not yet runnable.
      if (!set.ready) return shown ? VERBS[set.kind].map((info) => ({ id: `verb:${info.id}`, icon: set.kind, label: t(info.label), keywords: "", group: s("pal.actions"), disabled: true, run: () => undefined })) : []
      return list.map((verb) => {
        const reason = set.reasonOf(verb)
        return {
          id: `verb:${verb.id}`, icon: set.kind, label: t(verb.label), keywords: english(verb.label), group: s("pal.actions"),
          danger: verb.danger === true, hint: keyHint(verb.key), reason, disabled: reason !== undefined,
          run: () => { startVerb(set, verb) },
        }
      })
    }
    if (view.kind === "record") {
      return [{ id: "actions", label: s("pal.actionsFor", { name: view.record.name }), of: view.record.name, rows: filterPaletteItems(verbRows(recordSet, true), query) }]
    }
    if (view.kind === "theme") {
      const now = readThemeChoice()
      const rows = THEMES.map((theme): OwnRow => ({
        id: `theme:${theme.choice}`, icon: "settings", label: s(theme.label), keywords: theme.keywords, group: t("nav.themeLabel"), current: theme.choice === now,
        run: () => { chooseTheme(theme.choice); onClose() },
      }))
      return [{ id: "actions", label: t("nav.themeLabel"), rows: filterPaletteItems(rows, query) }]
    }
    if (view.kind === "language") {
      const rows = LANGUAGES.map((each): OwnRow => ({
        id: `language:${each}`, icon: "settings", label: LANGUAGE_NAMES[each], lang: htmlLang(each), keywords: LANGUAGE_KEYWORDS[each], group: t("nav.languageMenu"), current: each === language,
        run: () => { setLanguage(each); onClose() },
      }))
      return [{ id: "actions", label: t("nav.languageMenu"), rows: filterPaletteItems(rows, query) }]
    }

    const asking = space !== undefined && searchable(query) && pastedId(query) === undefined
    const ask: readonly OwnRow[] = !asking ? [] : [
      { id: "ask:answer", ask: true, icon: "ask", label: s("pal.askRow", { space: space.name, q: query }), meta: s("pal.askMeta"), keywords: "", group: s("pal.ask"), run: () => { go(askHref(space.id, query)) } },
      { id: "ask:context", ask: true, icon: "context", label: s("pal.compileRow", { q: query }), meta: s("pal.openIn", { page: t(edition.navLabels?.["/context"] ?? "nav.context") }), keywords: "", group: s("pal.ask"), run: () => { go(compileHref(space.id, query)) } },
    ]

    // With nothing typed the page in view is not a place to go to; typed, it is found like any other and opens without
    // the filters of the address, like its link in the sidebar.
    const pages = routes.filter((item) => query !== "" || item.path !== current).map((item): OwnRow => {
      const label = edition.navLabels?.[item.path] ?? item.label
      return {
        id: `route:${item.path}`, icon: PAGE_ICONS[item.path] ?? "settings", label: t(label), keywords: `${english(label)} ${item.keywords} ${PAGE_KEYWORDS[item.path] ?? ""}`, group: t(GROUP_LABELS[item.group]),
        current: item.path === current,
        run: () => { go(SPACE_ROUTES.has(item.path) && space !== undefined ? spaceHref(item.path, space.id) : item.path) },
      }
    })
    const filtered: readonly OwnRow[] = asking && routes.some((item) => item.path === "/files") ? [{
      id: "goto:files-filtered", ask: true, icon: "file", label: t(edition.navLabels?.["/files"] ?? "nav.files"), meta: s("pal.filtered", { q: query }), keywords: "", group: s("pal.goto"),
      run: () => { go(filteredFilesHref(space.id, query)) },
    }] : []

    // Where this console adds no content, or this person may add none to the Space, the rows that would are not listed.
    const folder = space?.write_root ?? "/"
    const adds = writeReason(addsContent(edition), caps.known ? [...caps.granted] : undefined, space, folder) === undefined
    const creates = CREATE_ROWS.flatMap((row): OwnRow[] => {
      if ((!adds && ADDS_CONTENT.has(row.id)) || (row.id === "new:space" && !managesTeam(session))) return []
      const target = row.target(space?.id, folder)
      // A page this session does not have (a Member has no Team page) offers nothing to create there.
      if (target === undefined || (row.page !== undefined && !routes.some((item) => item.path === row.page))) return []
      const label = row.label === "x.uploadFiles" ? t(row.label) : s(row.label)
      return [{
        id: row.id, icon: row.icon, label, keywords: row.keywords, group: s("pal.actions"),
        run: () => {
          if ("href" in target) { go(target.href); return }
          onClose()
          if ("upload" in target) askUpload(target.upload)
          else askNewSpace()
        },
      }]
    })
    const themeNow = THEMES.find((theme) => theme.choice === readThemeChoice())
    const settings: readonly OwnRow[] = [
      {
        id: "action:theme", icon: "settings", label: t("nav.themeLabel"), meta: themeNow === undefined ? undefined : s(themeNow.label), group: s("pal.actions"),
        keywords: "theme dark light system mode appearance 主题 深色 浅色 外观 tema oscuro claro apariencia",
        run: () => { setText(""); setPicked(undefined); setView({ kind: "theme" }) },
      },
      {
        id: "action:language", icon: "settings", label: t("nav.languageMenu"), meta: LANGUAGE_NAMES[language], group: s("pal.actions"),
        keywords: `language idioma locale 语言 ${Object.values(LANGUAGE_KEYWORDS).join(" ")} ${Object.values(LANGUAGE_NAMES).join(" ")}`,
        run: () => { setText(""); setPicked(undefined); setView({ kind: "language" }) },
      },
      // Brings Home's setup steps back after they were hidden: where the edition draws them, or once Home has published them.
      ...(edition.HomeSetup !== undefined || guideStatus() !== undefined ? [{
        id: "action:setup", icon: "check" as const, label: s("pal.setup"), group: s("pal.actions"),
        keywords: "setup steps get started guide checklist onboarding 上手 开始使用 设置 步骤 引导 pasos configuración guía",
        run: () => {
          setGuideHidden(browserStorage(), false)
          go(space === undefined ? "/" : spaceHref("/", space.id))
        },
      }] : []),
    ]
    // A request id or a key that was pasted: the page it belongs on, by that page's own name, with the id looked up there.
    const pasted = pastedId(query)
    const page = pasted === undefined ? undefined : pastedPage(pasted)
    const first = offered?.items[0]
    const name = first === undefined || offered === undefined || offered.items.length > 1 ? undefined : shortName(recordName(first))
    const ofRecord: OwnGroup = {
      id: "record", label: name === undefined ? s("pal.actionsForMany", { n: offered?.items.length ?? 0 }) : s("pal.actionsFor", { name }), of: name,
      rows: filterPaletteItems(verbRows(offered, false), query),
    }
    const goto: OwnGroup = {
      id: "goto", label: s("pal.goto"),
      rows: page !== undefined ? pages.filter((row) => row.id === `route:${page.path}`).map((row) => ({ ...row, run: () => { go(page.href) } })) : [...filterPaletteItems(pages, query), ...filtered],
    }
    const actions: OwnGroup = { id: "actions", label: s("pal.actions"), rows: filterPaletteItems([...creates, ...settings], query) }
    const inOrder = query === "" ? [ofRecord, actions, goto] : [{ id: "ask", label: s("pal.ask"), rows: ask }, goto, ofRecord, actions]
    return inOrder.filter((group) => group.rows.length > 0)
  // `startVerb` reads only what is listed here; the theme is read when the list is built (the palette closes on a change).
  }, [view, query, space, routes, current, language, offered, recordSet, caps, session, t, s, go, onClose, setLanguage])

  const top = view.kind === "root" ? report : NO_REPORT
  const rows = useMemo<readonly NavRow[]>(() => [...top.rows, ...groups.flatMap((group) => group.rows)], [top.rows, groups])
  const auto = autoRow(rows)
  // While the record reads are under way the first row is not known yet: nothing but a record row is highlighted.
  const active = rows.find((row) => row.id === picked && row.disabled !== true) ?? (top.busy && auto !== undefined && !top.rows.includes(auto) ? undefined : auto)

  useEffect(() => {
    if (!entered || top.busy) return
    setEntered(false)
    autoRow(rows)?.run()
  }, [entered, top.busy, rows])

  const back = () => {
    setView(ROOT)
    setText("")
    setPicked(undefined)
    setRecordSet(undefined)
  }
  const type = (value: string) => {
    setText(value)
    setPicked(undefined)
    setEntered(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isComposing(event)) return
    if (event.key === "Escape") {
      // One level at a time: the question, then the view, then the palette. The page behind hears none of them.
      event.preventDefault()
      event.stopPropagation()
      if (verbs.asking !== undefined) verbs.cancel()
      else if (view.kind !== "root") back()
      else onClose()
      return
    }
    if (event.key === "Tab") {
      // Tab stays inside the dialog and moves the focus only; the scope changes by its own control.
      const stops = [...(dialog.current?.querySelectorAll<HTMLElement>("input, select, button") ?? [])].filter((stop) => !(stop as HTMLButtonElement).disabled)
      if (stops.length === 0) return
      const at = stops.indexOf(document.activeElement as HTMLElement)
      event.preventDefault()
      stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus()
      return
    }
    if (event.target !== input.current || verbs.asking !== undefined) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const next = stepRow(rows, active?.id, event.key === "ArrowDown" ? 1 : -1)
      if (next !== undefined) setPicked(next.id)
    } else if (event.key === "Enter") {
      event.preventDefault()
      const chosen = rows.find((row) => row.id === picked && row.disabled !== true)
      if (chosen !== undefined) chosen.run()
      else if (top.busy) { top.flush(); setEntered(true) }
      else auto?.run()
    } else if (event.key === "ArrowRight") {
      // At the end of the text the arrow has nothing left to move over: it lists the record's actions.
      const field = input.current
      if (active?.record === undefined || field === null || field.selectionStart !== field.value.length || field.selectionEnd !== field.value.length) return
      event.preventDefault()
      setRecordSet(undefined)
      setText("")
      setPicked(undefined)
      setView({ kind: "record", record: active.record })
    } else if ((event.key === "ArrowLeft" || event.key === "Backspace") && view.kind !== "root" && text === "") {
      event.preventDefault()
      back()
    }
  }

  const crumb = view.kind === "record" ? view.record.name : view.kind === "theme" ? t("nav.themeLabel") : view.kind === "language" ? t("nav.languageMenu") : undefined
  const scopeName = all || space === undefined ? s("pal.allSpaces") : space.name
  // A page or an action that matches is an answer: the sentence stands only over the rows that are there for any text.
  const answered = groups.some((group) => group.rows.some((row) => row.ask !== true))
  const nothing = view.kind === "root" ? (top.none && !answered ? s("pal.none", { scope: scopeName, q: query }) : rows.length === 0 && !top.busy ? t("common.noMatch") : undefined)
    : view.kind === "record" && recordSet?.ready === true && rows.length === 0 && query === "" ? s("pal.noActions")
      : rows.length === 0 && (view.kind !== "record" || recordSet?.ready === true) ? t("common.noMatch") : undefined

  return (
    <div className="x-pal-layer" data-command-palette onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialog} className="x-pal" role="dialog" aria-modal="true" aria-label={s("pal.title")} onKeyDown={onKeyDown}>
        <div className="x-pal-head">
          <i className="x-icon" data-icon="search" aria-hidden="true" />
          {crumb !== undefined && (
            <button type="button" className="x-pal-crumb" aria-label={`${s("pal.back")}: ${crumb}`} onClick={() => { back(); input.current?.focus() }}>
              <span aria-hidden="true">‹</span><span className="x-pal-crumb-name">{crumb}</span>
            </button>
          )}
          <input
            ref={input} type="text" className="x-pal-input" role="combobox" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            placeholder={view.kind === "root" ? s("pal.placeholder") : t("x.filter")} value={text} maxLength={400}
            aria-label={crumb === undefined ? s("pal.title") : crumb} aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active === undefined ? undefined : optionId(listId, active.id)}
            onChange={(event) => { type(event.target.value) }}
          />
          {/* The scope keeps its box in every view: outside the first view it is not what is being chosen. */}
          <span className="x-pal-scope">
            <select
              aria-label={s("pal.scope")} value={all || space === undefined ? "all" : "space"} disabled={view.kind !== "root" || space === undefined}
              onChange={(event) => { setAll(event.target.value === "all"); setPicked(undefined); setEntered(false) }}
            >
              {space !== undefined && <option value="space">{space.name}</option>}
              <option value="all">{s("pal.allSpaces")}</option>
            </select>
            <svg className="x-pal-chevron" viewBox="0 0 7 7" shapeRendering="crispEdges" aria-hidden="true"><path fill="currentColor" d={CHEVRON} /></svg>
          </span>
          <button type="button" className="x-pal-esc" aria-label={t("common.close")} onClick={onClose}><kbd aria-hidden="true">Esc</kbd><NavIcon name="close" size={14} /></button>
        </div>

        <p className="x-pal-status" role="status">{nothing}</p>

        <div id={listId} role="listbox" className="x-pal-list" aria-label={s("pal.results")} aria-busy={top.busy} inert={verbs.asking !== undefined}>
          <Suspense fallback={null}>
            {view.kind === "root" && (
              <Results
                api={api} session={session} space={space} features={features} query={text} all={all || space === undefined} listId={listId}
                activeId={active?.id} onReport={setReport} onPick={setPicked} go={go}
              />
            )}
            {view.kind === "record" && <RecordVerbs api={api} session={session} record={view.record} onSet={setRecordSet} />}
          </Suspense>
          {groups.map((group) => group.rows.length > 0 && (
            <PaletteGroup key={group.id} id={optionId(listId, group.id)} label={headOf(group)} busy={view.kind === "record" && recordSet?.ready !== true}>
              {group.rows.map((row) => (
                <PaletteRow
                  key={row.id} id={optionId(listId, row.id)} active={row.id === active?.id} icon={row.icon} lang={row.lang} danger={row.danger === true} reason={row.reason}
                  extra={<>{row.current === true && <span className="x-pal-tag">{s("pal.current")}</span>}{row.hint !== undefined && row.reason === undefined && <kbd aria-hidden="true">{row.hint}</kbd>}</>}
                  onRun={row.run} onPick={() => { if (row.disabled !== true) setPicked(row.id) }}
                >
                  {view.kind === "root" && row.ask !== true ? <Marked text={row.label} query={query} /> : row.label}
                  {row.meta !== undefined && <span className="x-pal-meta"> {row.meta}</span>}
                </PaletteRow>
              ))}
            </PaletteGroup>
          ))}
        </div>

        {verbs.asking !== undefined ? (
          <div className="x-pal-foot" data-asking="true">
            <ConfirmFoot
              text={verbs.asking.text} danger={verbs.asking.verb.danger === true} returnTo={() => input.current}
              onConfirm={async () => { await verbs.confirm(); onClose() }} onCancel={verbs.cancel}
            />
          </div>
        ) : (
          <div className="x-pal-foot" aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd>{t("x.hint.move")}</span>
            <span><kbd>↵</kbd>{view.kind === "root" ? t("x.hint.open") : s("pal.hint.choose")}</span>
            {/* `→` lists the actions of a record: named only while a record is highlighted. */}
            {view.kind !== "root" ? <span><kbd>Esc</kbd>{s("pal.hint.back")}</span> : active?.record !== undefined && <span><kbd>→</kbd>{t("x.hint.actions")}</span>}
          </div>
        )}
      </div>
    </div>
  )
}
