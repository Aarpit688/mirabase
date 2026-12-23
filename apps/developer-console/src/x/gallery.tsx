/**
 * The gallery of the shared parts: every part in every state, with the long Spanish labels, on one page of the dev
 * server (`/src/x/gallery.html`). It is how the parts are looked at without a page around them; no build includes it.
 */
import { StrictMode, useEffect, useMemo, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"

import type { Api } from "../api.ts"
import { LanguageContext, loadLanguage, languageReady, translator, type Language } from "../i18n.ts"
import "../styles.css"
import { atLeast, exactly } from "../tally.ts"
import { CameFrom } from "./CameFrom.tsx"
import { ConfirmFoot } from "./ConfirmFoot.tsx"
import { FilterBar } from "./FilterBar.tsx"
import { FilterPicker } from "./FilterPicker.tsx"
import { Inspector, useMayLeave } from "./Inspector.tsx"
import { LeaveQuestion } from "./LeaveQuestion.tsx"
import { List, type Column } from "./List.tsx"
import { Menu } from "./Menu.tsx"
import { hrefOf, useAddress, useOpen } from "./open.ts"
import { PageBar } from "./PageBar.tsx"
import { RadioGroup } from "./RadioGroup.tsx"
import { capsOf, registerVerbs, useVerbContext, useVerbs, verbSetOf, type Verb, type VerbScope } from "./registry.ts"
import { SelectionBar } from "./SelectionBar.tsx"
import { SourceStamp } from "./SourceStamp.tsx"
import { StageMeter } from "./StageMeter.tsx"
import { StateMark } from "./StateMark.tsx"
import { Tabs } from "./Tabs.tsx"
import type { BoardState, IconName } from "./types.ts"
import { VerbButtons, type VerbAsk } from "./VerbButtons.tsx"
import "./x.css"

type Row = {
  readonly id: string
  readonly name: string
  readonly level: number
  readonly folder?: boolean
  readonly open?: boolean
  readonly count?: number
  readonly summary?: string
  readonly state?: "parsing" | "failed"
  readonly failed?: number
  readonly modified: string
}

const file = (name: string, summary: string, modified: string, state?: Row["state"]): Row => ({ id: name, name, level: 1, summary, modified, ...(state === undefined ? {} : { state }) })
const TREE: readonly Row[] = [
  { id: "data/", name: "data/", level: 0, folder: true, open: false, modified: "2 d ago" },
  { id: "eng/", name: "eng/", level: 0, folder: true, open: false, failed: 1, modified: "Yesterday" },
  { id: "meetings/", name: "meetings/", level: 0, folder: true, open: false, modified: "Yesterday" },
  { id: "product/", name: "product/", level: 0, folder: true, open: true, count: 8, modified: "" },
  file("changelog.md", "Changes by version since 2.0.", "4 d ago"),
  file("competitor-notes.md", "Notes on four competing products.", "3 w ago"),
  file("launch-plan.md", "Version 3.0 launch: dates, owners, security review.", "Yesterday"),
  file("onboarding-flow.pdf", "12 pages · 18 passages", "1 mo ago"),
  file("positioning.md", "Who the product is for and how we describe it.", "2 w ago"),
  file("pricing.md", "Plans and prices from 2027-01-01, discounts, refunds.", "2 h ago"),
  file("release-checklist.md", "Steps before each release and who signs off.", "Yesterday"),
  file("roadmap-2027.md", "Roadmap for 2027 by quarter, with owners.", "3 d ago"),
  { id: "research/", name: "research/", level: 0, folder: true, open: false, modified: "3 w ago" },
  { id: "support/", name: "support/", level: 0, folder: true, open: true, count: 6, modified: "" },
  file("escalation-runbook.md", "", "4 min ago", "parsing"),
  file("faq.md", "Answers to the 40 most asked support questions.", "5 d ago"),
  file("macros.csv", "2 sheets · 24 rows", "1 w ago"),
  file("refund-policy.md", "When and how purchases are refunded.", "2 w ago"),
  file("sla.md", "Response times by plan and severity.", "1 mo ago"),
  file("tone-guide.md", "How support writes: sentence case, no exclamation marks.", "1 mo ago"),
]
const LONG: readonly Row[] = Array.from({ length: 3000 }, (_, index) => ({
  id: `f${String(index)}`, name: `report-${String(index + 1).padStart(4, "0")}.md`, level: 0,
  summary: `Weekly report ${String(index + 1)}: requests, errors and what changed.`, modified: `${String((index % 28) + 1)} d ago`,
}))

const iconOf = (row: Row): IconName => (row.folder === true ? "folder" : row.name.endsWith(".csv") ? "table" : "file")

/** What the gallery's verbs do: nothing is sent anywhere; a notice-free stand-in for the pages' verbs. */
const DEMO_VERBS: readonly Verb<Row>[] = [
  { id: "reprocess", label: "verb.reprocess", foot: true, allowed: (_caps, row) => (row.state === "parsing" ? { reason: () => "Available when the file is ready" } : true), run: async () => undefined },
  { id: "download", label: "verb.download", foot: true, allowed: () => true, run: async () => undefined },
  { id: "edit", label: "verb.edit", many: false, allowed: () => true, run: async () => undefined },
  { id: "rename", label: "verb.rename", many: false, allowed: () => true, run: async () => undefined },
  { id: "move", label: "verb.move", allowed: () => true, run: async () => undefined },
  { id: "copyPath", label: "verb.copyPath", many: false, allowed: () => true, run: async () => undefined },
  { id: "copyId", label: "verb.copyFileId", many: false, allowed: () => true, run: async () => undefined },
  { id: "trash", label: "verb.trash", key: "Delete", danger: true, foot: true, allowed: () => true, run: async () => undefined },
  {
    id: "purge", label: "verb.purge", danger: true, allowed: () => true, run: async () => undefined,
    confirm: (items) => ({ title: `Deletes ${String(items.length)} files and everything learned from them. This cannot be undone.`, confirm: "Delete permanently" }),
  },
]
registerVerbs<Row>("file", () => Promise.resolve(DEMO_VERBS))

const SCOPE: VerbScope = {
  api: {} as Api, spaceId: "demo",
  caps: capsOf({ role: "owner" }, undefined, { fileWrites: true, fileReads: true }),
}

function summaryCell(row: Row): ReactNode {
  if (row.state === "parsing") return <StageMeter step={1} label="Parsing" note="1 min left" />
  if (row.state === "failed") return <StageMeter step={0} failed label="Failed" note="The file is empty" />
  if (row.failed !== undefined) return <><span className="x-dot" data-tone="bad" /><span style={{ color: "var(--danger)" }}>{row.failed} failed</span></>
  return row.summary === undefined || row.summary === "" ? null : <span>{row.summary}</span>
}

const COLUMNS: readonly Column<Row>[] = [
  { id: "summary", head: "Summary", width: "minmax(0, 2.5fr)", hideBelow: 560, cell: summaryCell },
  { id: "modified", head: "Modified", width: "76px", align: "end", cell: (row) => row.modified },
]
const TABS = [{ id: "content", label: "Content" }, { id: "learned", label: "Learned", count: exactly(8) }, { id: "used", label: "Used by", count: exactly(41) }, { id: "history", label: "History", count: exactly(3) }]

function FilesDemo({ rows, tree, long }: { readonly rows: readonly Row[]; readonly tree: boolean; readonly long?: boolean }) {
  const { params, set } = useAddress()
  const { ref, step } = useOpen()
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set(rows.filter((row) => row.folder === true && row.open !== true).map((row) => row.id)))
  const [ask, setAsk] = useState<VerbAsk | undefined>(undefined)
  const [sort, setSort] = useState<"asc" | "desc">("asc")
  const [loaded, setLoaded] = useState(long === true ? 300 : rows.length)
  const q = params.get("q") ?? ""
  const shown = useMemo(() => {
    const out: Row[] = []
    let hidden = false
    for (const row of rows.slice(0, loaded)) {
      if (row.folder === true) hidden = closed.has(row.id)
      else if (tree && row.level > 0 && hidden) continue
      if (q !== "" && !row.name.includes(q)) continue
      out.push(row)
    }
    return out
  }, [rows, closed, q, tree, loaded])
  const open = ref?.kind === "file" ? rows.find((row) => row.id === ref.id) : undefined
  const openVerbs = useVerbs("file", useMemo(() => (open === undefined ? [] : [open]), [open]), SCOPE)
  const bulkVerbs = useVerbs("file", useMemo(() => rows.filter((row) => ticked.has(row.id)), [rows, ticked]), SCOPE)
  const rowVerbs = useVerbContext<Row>("file", SCOPE)
  const state: BoardState = shown.length === 0
    ? { kind: "empty", title: "No files match", action: <button type="button" className="x-link" onClick={() => { set({ q: undefined }) }}>Clear filters</button> }
    : { kind: "ready" }
  const stepTo = (dir: -1 | 1) => {
    const files = shown.filter((row) => row.folder !== true)
    const next = files[files.findIndex((row) => row.id === open?.id) + dir]
    if (next !== undefined) step({ kind: "file", id: next.id, ...(ref?.tab === undefined ? {} : { tab: ref.tab }) })
  }
  return (
    <div className="x-page">
      <PageBar title="Files" count={long === true ? `${loaded.toLocaleString("en")} of 3,000 loaded` : "34 files · 2.9 MB"}>
        <button type="button" className="x-button">New file</button>
        <button type="button" className="x-button" data-primary="true"><i className="x-icon" data-icon="upload" data-size="12" aria-hidden="true" />Upload files</button>
      </PageBar>
      {ask !== undefined
        ? <div className="x-selectionbar"><ConfirmFoot text={ask.text} danger={ask.danger} onConfirm={ask.confirm} onCancel={ask.cancel} /></div>
        : ticked.size > 0
          ? <SelectionBar count={ticked.size} set={bulkVerbs} onClear={() => { setTicked(new Set()) }} />
          : (
            <FilterBar
              field={{ value: q, onChange: (value) => { set({ q: value }, { replace: true }) }, label: "Filter by name or path" }}
              left={<button type="button" className="x-chip" data-add="true"><i className="x-icon" data-icon="plus" data-size="10" aria-hidden="true" />Filter</button>}
              chips={[
                { id: "failed", label: "Failed", count: exactly(1), tone: "bad", on: params.get("state") === "failed", onToggle: () => { set({ state: params.get("state") === "failed" ? undefined : "failed" }) } },
                { id: "processing", label: "Processing", count: exactly(1), tone: "info", on: false, onToggle: () => undefined },
              ]}
              right={<>
                <span className="x-seg" role="group" aria-label="View"><button type="button" aria-pressed={tree}>Folders</button><button type="button" aria-pressed={!tree}>Flat</button></span>
                <span className="x-muted"><i className="x-icon" data-icon="trash" data-size="12" aria-hidden="true" /> <a className="x-link" href="#trash">Trash</a> <b className="x-chip-count">4</b></span>
              </>}
            />
          )}
      <div className="x-split">
        <div className="x-split-main">
          <List
            rows={shown} idOf={(row) => row.id} nameOf={(row) => row.name} hrefOf={(row) => hrefOf(location.pathname, { kind: "file", id: row.id }, params)}
            columns={COLUMNS} label="Files" iconOf={iconOf} openId={open?.id} selected={ticked} onSelect={setTicked} state={state}
            nameSort={{ dir: sort, onSort: () => { setSort(sort === "asc" ? "desc" : "asc") } }}
            afterName={(row) => (row.count === undefined ? null : <span className="x-row-after">{row.count}</span>)}
            {...(tree ? { tree: { levelOf: (row: Row) => row.level, expanded: (row: Row) => (row.folder === true ? !closed.has(row.id) : undefined), toggle: (row: Row) => { setClosed((now) => { const next = new Set(now); if (!next.delete(row.id)) next.add(row.id); return next }) } } } : {})}
            menuOf={(row) => <VerbButtons set={verbSetOf("file", rowVerbs.verbs, [row], rowVerbs.ctx)} list="menu" max={0} onAsk={setAsk} />}
            foot={long === true ? undefined : <span>6 folders</span>}
            {...(long === true && loaded < rows.length ? { more: { loaded, total: exactly(rows.length), load: () => { setLoaded(Math.min(rows.length, loaded + 300)) }, loadAll: () => { setLoaded(rows.length) } } } : {})}
          />
        </div>
        {open !== undefined && (
          <Inspector
            icon="file" title={open.name} crumb="/product/" tabs={TABS} tab={ref?.tab} verbs={openVerbs} onStep={stepTo}
            meta={<><StageMeter step={3} label="Ready" /><span>4.1 kB</span><span>v3 · changed 2 h ago</span></>}
          >
            <p>{open.summary}</p>
            <div className="x-sec x-lab">Details</div>
            <dl className="x-kv"><dt>Path</dt><dd className="x-mono">/product/{open.name}</dd><dt>Type</dt><dd>Markdown</dd><dt>Source</dt><dd><SourceStamp path={`product/${open.name}`} fileId={open.id} /></dd></dl>
            <div className="x-sec x-lab">Used by</div>
            <div className="x-line"><span className="x-line-main">support-widget <span className="x-muted">· Dana</span></span><span className="x-line-side x-num">22</span></div>
            <div className="x-line"><span className="x-line-main">Claude Code <span className="x-muted">· Dana</span></span><span className="x-line-side x-num">12</span></div>
            <blockquote className="x-quote">Pro plan costs 29 USD per seat per month.</blockquote>
          </Inspector>
        )}
      </div>
    </div>
  )
}

function Cell({ title, fixed = true, children }: { readonly title: string; readonly fixed?: boolean; readonly children: ReactNode }) {
  return <div className="g-cell"><h3 className="x-lab">{title}</h3><div className="g-box x-page" {...(fixed ? { "data-fixed": "" } : {})}>{children}</div></div>
}

const FEW = TREE.filter((row) => row.folder !== true).slice(0, 4)
const small = (state: BoardState | undefined, extra: Partial<Parameters<typeof List<Row>>[0]> = {}) => (
  <List rows={state === undefined || state.kind === "ready" ? FEW : []} idOf={(row) => row.id} nameOf={(row) => row.name} hrefOf={() => "#"} columns={COLUMNS} iconOf={iconOf} state={state} label="Files" {...extra} />
)

function Draft() {
  const [text, setText] = useState("")
  useMayLeave(() => text !== "")
  return <label className="g-row">Unsaved text <input value={text} onChange={(event) => { setText(event.target.value) }} placeholder="Type, then press Esc or follow a link" /></label>
}

function States() {
  const retry = () => undefined
  return (
    <section className="g-section">
      <h2>List states</h2>
      <div className="g-grid">
        <Cell title="Ready">{small(undefined, { foot: <span>4 files</span> })}</Cell>
        <Cell title="Loading">{small({ kind: "loading" })}</Cell>
        <Cell title="Empty">{small({ kind: "empty", title: "No files yet." })}</Cell>
        <Cell title="Filtered to nothing">{small({ kind: "empty", title: "No files match", action: <button type="button" className="x-link">Clear filters</button> })}</Cell>
        <Cell title="Failed, with Retry">{small({ kind: "error", title: "The files could not be read.", message: "The server did not answer. Try again in a moment.", retry })}</Cell>
        <Cell title="No permission">{small({ kind: "denied", title: "You cannot see files in this Space.", body: "Ask the Space owner." })}</Cell>
        <Cell title="Partly loaded">{small(undefined, { more: { loaded: 300, total: exactly(4000), load: retry, loadAll: retry } })}</Cell>
        <Cell title="Partly loaded, total unknown, busy">{small(undefined, { more: { loaded: 100, load: retry, busy: true }, hints: false })}</Cell>
        <Cell title="Two lines, settled row, own hints">
          {small(undefined, { lines: "two", columns: [COLUMNS[1] as Column<Row>], markOf: (row) => (row.id === "changelog.md" ? "settled" : undefined), afterName: (row) => <SourceStamp path={`product/${row.name}`} fileId={row.id} />, hints: [{ keys: ["J", "K"], label: "move" }, { keys: ["Y"], label: "confirm" }, { keys: ["N"], label: "reject" }] })}
        </Cell>
        <Cell title="Read-only: no checkboxes, no menu">{small(undefined, { foot: <span>Read-only · ask the Space owner for access</span> })}</Cell>
      </div>
    </section>
  )
}

function Parts() {
  const [tab, setTab] = useState("learned")
  const [value, setValue] = useState("")
  const [asked, setAsked] = useState(true)
  const [picked, setPicked] = useState<Readonly<Record<string, string | undefined>>>({ state: "review" })
  const [view, setView] = useState<"list" | "graph">("list")
  const [sorted, setSorted] = useState("name")
  const one = useVerbs("file", useMemo(() => [TREE[9] as Row], []), SCOPE)
  const busy = useVerbs("file", useMemo(() => [TREE[14] as Row], []), SCOPE)
  const many = useVerbs("file", useMemo(() => FEW, []), SCOPE)
  const none = useVerbs("file", useMemo(() => [] as Row[], []), SCOPE)
  return (
    <section className="g-section">
      <h2>Parts</h2>
      <div className="g-grid">
        <Cell title="Page bar" fixed={false}>
          <PageBar title="Files" count={atLeast(300)}><button type="button" className="x-button">New file</button><button type="button" className="x-button" data-primary="true">Upload files</button></PageBar>
          <PageBar title="Memory" count="224 in effect"><button type="button" className="x-button" data-primary="true" disabled>Add memory</button></PageBar>
        </Cell>
        <Cell title="Filter bar" fixed={false}>
          <FilterBar id="g-filter-1" field={{ value, onChange: setValue, label: "Filter by name or path", note: "in loaded files" }} chips={[{ id: "a", label: "Failed", count: exactly(2), tone: "bad", on: true, onToggle: () => undefined }, { id: "b", label: "To review", count: atLeast(100), tone: "info", href: "#review" }]} />
          <FilterBar id="g-filter-2" chips={[{ id: "a", label: "Con error", count: exactly(1), tone: "bad" }, { id: "b", label: "En proceso", count: exactly(1), tone: "info" }]} right={<span className="x-seg"><button type="button" aria-pressed="true">Carpetas</button><button type="button" aria-pressed="false">Lista</button></span>} />
        </Cell>
        <Cell title="Selection bar" fixed={false}>
          <SelectionBar count={4} set={many} onClear={() => undefined} />
          <SelectionBar count={0} set={none} onClear={() => undefined} />
        </Cell>
        <Cell title="Confirm" fixed={false}>
          {asked
            ? <div className="x-selectionbar"><ConfirmFoot text={{ title: "Deletes 3 files and everything learned from them. This cannot be undone.", confirm: "Delete permanently" }} onConfirm={() => { setAsked(false) }} onCancel={() => { setAsked(false) }} /></div>
            : <div className="g-row"><button type="button" className="x-button" onClick={() => { setAsked(true) }}>Ask again</button></div>}
        </Cell>
        <Cell title="Tabs" fixed={false}>
          <Tabs name="g" label="Record" tabs={TABS} tab={tab} onTab={setTab} />
          <Tabs name="g2" label="Record" tabs={[{ id: "a", label: "Contenido" }, { id: "b", label: "Aprendido", count: exactly(9) }, { id: "c", label: "Usado por", count: atLeast(100) }, { id: "d", label: "Historial", count: exactly(2) }]} tab="a" onTab={() => undefined} />
        </Cell>
        <Cell title="Inspector foot at 420 px: fit" fixed={false}>
          <div className="g-narrow"><div className="x-inspector-foot"><VerbButtons set={one} list="foot" /></div></div>
          <div className="g-narrow"><div className="x-inspector-foot"><VerbButtons set={busy} list="foot" /></div></div>
          <div className="g-narrow" style={{ width: 300 }}><div className="x-inspector-foot"><VerbButtons set={one} list="foot" /></div></div>
        </Cell>
        <Cell title="Menus" fixed={false}>
          <div className="g-row">
            <Menu label="More actions" items={[{ id: "a", label: "Rename", hint: "R", onSelect: () => undefined }, { id: "b", label: "Move", reason: "Available when the file is ready", onSelect: () => undefined }, { id: "c", label: "Delete permanently", danger: true, hint: "Del", onSelect: () => undefined }]} />
            <Menu label="Kind" align="start" items={[{ id: "a", label: "Fact", onSelect: () => undefined }, { id: "b", label: "Decision", onSelect: () => undefined }]}>Kind</Menu>
            <Menu label="More actions" items={[]} />
          </div>
        </Cell>
        <Cell title="Pickers, radio group, state marks" fixed={false}>
          <div className="x-filterbar">
            <FilterPicker
              label="Filter" values={picked} onPick={(group, option) => { setPicked((now) => ({ ...now, [group]: option })) }}
              groups={[
                { id: "type", label: "Type", options: [{ id: "fact", label: "Fact", count: exactly(128) }, { id: "decision", label: "Decision", count: exactly(14) }, { id: "preference", label: "Preference", count: exactly(0) }] },
                { id: "state", label: "State", options: [{ id: "review", label: "To review", count: exactly(22) }, { id: "replaced", label: "Replaced", count: atLeast(100) }] },
              ]}
            />
            <FilterPicker label="Sort" required named values={{ sort: sorted }} onPick={(_group, option) => { setSorted(option ?? "name") }} groups={[{ id: "sort", options: [{ id: "name", label: "Name" }, { id: "modified", label: "Modified" }, { id: "size", label: "Size" }] }]} />
            <RadioGroup label="View" value={view} onChange={setView} options={[{ id: "list", label: "List" }, { id: "graph", label: "Graph" }]} />
          </div>
          <div className="g-row">
            <StateMark state="review" /><StateMark state="replaced" /><StateMark state="rejected" /><StateMark state="failed" /><StateMark state="processing" /><StateMark state="review" quiet />
          </div>
          <CameFrom fileId="f1" spaceId="demo" path="/product/pricing.md" quotes={["Pro plan costs 29 USD per seat per month."]} opens icon="file" />
          <CameFrom fileId="f2" spaceId="demo" path="/support/a-very-long-folder-name-for-a-quarter/escalation-runbook-for-the-support-team-2027.md" opens={false} icon="file" />
        </Cell>
        <Cell title="Buttons, chips, tags, keys" fixed={false}>
          <div className="g-row">
            <button type="button" className="x-button" data-primary="true">Upload files</button><button type="button" className="x-button">New file</button><button type="button" className="x-button" disabled>Download</button>
            <button type="button" className="x-button" data-danger="true">Discard</button><button type="button" className="x-button" data-size="small">Ask about this file</button>
            <button type="button" className="x-icon-button" aria-label="Close"><i className="x-icon" data-icon="close" data-size="12" /></button><button type="button" className="x-link">Load more</button>
          </div>
          <div className="g-row">
            <button type="button" className="x-chip" data-add="true">Kind</button><button type="button" className="x-chip" aria-pressed="true">With figures</button>
            <span className="x-tag">Fact</span><span className="x-tag" data-tone="info">To review</span><span className="x-tag" data-tone="bad">Failed</span>
            <kbd className="x-kbd">⌘K</kbd><kbd className="x-kbd">↵</kbd><span className="x-lab">Came from</span>
          </div>
        </Cell>
        <Cell title="Stage meter and source stamp" fixed={false}>
          <div className="g-row"><StageMeter step={0} label="Queued" /><StageMeter step={1} label="Parsing" note="1 min left" /><StageMeter step={2} label="Searchable" /><StageMeter step={3} label="Ready" /><StageMeter step={1} failed label="Failed" note="The file is empty" /></div>
          <div className="g-row"><SourceStamp path="product/pricing.md" fileId="ent_1" /><SourceStamp path="support/a-very-long-folder-name/and-a-long-file-name-that-does-not-fit.md" fileId="ent_2" at="mem_1" /></div>
        </Cell>
        <Cell title="Unsaved text: Keep editing | Discard" fixed={false}>
          <Draft />
          <div className="x-inspector-foot"><LeaveQuestion /></div>
        </Cell>
        <Cell title="Icons" fixed={false}>
          <div className="g-row">
            {["file", "folder", "fact", "table", "memory", "agent", "key", "request", "space", "person", "profile", "home", "knowledge", "context", "activity", "settings", "search", "help", "check", "alert", "upload", "trash", "up", "down", "right", "left", "close", "link", "more", "plus", "narrow", "wide", "pdf", "image", "list", "graph", "timeline", "cards", "map", "download", "copy", "filter"].map((icon) => <i key={icon} className="x-icon" data-icon={icon} title={icon} />)}
          </div>
        </Cell>
      </div>
    </section>
  )
}

function Gallery() {
  const params = new URLSearchParams(location.search)
  const show = params.get("show") ?? "all"
  const wanted = (["en", "zh", "es"] as const).find((name) => name === params.get("lang")) ?? "en"
  const [language, setLanguage] = useState<Language>(languageReady(wanted) ? wanted : "en")
  useEffect(() => {
    document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light"
    if (!languageReady(wanted)) void loadLanguage(wanted).then((ready) => { if (ready) setLanguage(wanted) })
  }, [])
  useEffect(() => { document.documentElement.lang = language }, [language])
  const i18n = useMemo(() => ({ language, t: translator(language), setLanguage }), [language])
  return (
    <LanguageContext.Provider value={i18n}>
      <div className="g-app">
        <div className="g-side" />
        <main id="main" className="g-main" tabIndex={-1}>
          {show === "files" && <FilesDemo rows={TREE} tree />}
          {show === "long" && <FilesDemo rows={LONG} tree={false} long />}
          {(show === "all" || show === "states" || show === "parts") && (
            <div className="g-scroll">
              {show !== "parts" && <States />}
              {show !== "states" && <Parts />}
            </div>
          )}
        </main>
      </div>
    </LanguageContext.Provider>
  )
}

const root = document.getElementById("root")
if (root !== null) createRoot(root).render(<StrictMode><Gallery /></StrictMode>)
