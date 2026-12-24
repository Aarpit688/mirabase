/**
 * The console's pages and the sidebar, in one place the tests can read without mounting the app.
 *
 * The five pages of one Space come first: Home, then the chain the service builds (files are stored, knowledge is
 * extracted from them, memories are distilled from both, context is what an agent receives). The account's pages follow.
 *
 * Batch 1 of the redesign: the Space pages are final. The account group still lists the pages of today at their old
 * addresses, in the order of the three pages that take them over (Agents: Quickstart, Connected agents, API keys;
 * Activity: Request logs, Processing; then Reviews; Settings: Spaces, Team, Usage, Billing). Task records are a folder
 * of the Files page (`REDIRECTS`). `PLACES` names where the final pages are today.
 *
 * Both editions share every page here except four: Team, Billing and Connected apps are Mirabase Cloud's
 * (`edition/hosted.tsx`), and the processing queue is the local edition's (`edition/local.tsx`). `edition.hasRoute`
 * says which of them an edition has.
 */
import type { MessageKey } from "./i18n.ts"

/**
 * One page of the console. `purpose` is the page's one-line lead (`PageHeader`), the sidebar link's `title` and the
 * command palette row's meta. `docs` is the path of its page in the developer docs on mirabase.io (`docsUrl`); a page
 * whose docs are not published has none. `keywords` are extra words the command palette matches (synonyms in both
 * languages), never shown.
 */
export type RouteEntry = {
  readonly path: string
  readonly label: MessageKey
  readonly group: MessageKey
  readonly purpose: MessageKey
  readonly docs?: string
  readonly keywords: string
  /** The page has sections in its path (`/settings/<section>`): `knownRoute` matches every address under it. */
  readonly sections?: true
}

export const ROUTES = [
  { path: "/", label: "nav.home", group: "nav.data", purpose: "page.overview.purpose", docs: "/concepts", keywords: "home overview dashboard status 首页 概览 状态 inicio" },
  { path: "/files", label: "nav.files", group: "nav.data", purpose: "page.files.purpose", docs: "/files", keywords: "documents upload trash processing 文档 上传 废纸篓" },
  { path: "/knowledge", label: "nav.knowledge", group: "nav.data", purpose: "page.knowledge.purpose", docs: "/concepts#knowledge", keywords: "facts tables topics entities 事实 表格 主题" },
  { path: "/memory", label: "nav.memory", group: "nav.data", purpose: "page.memory.purpose", docs: "/memory", keywords: "memories profile forget 记忆 画像 遗忘" },
  { path: "/context", label: "nav.context", group: "nav.data", purpose: "page.context.purpose", docs: "/retrieval", keywords: "retrieval search answer playground inspect 检索 搜索 回答" },
  { path: "/quickstart", label: "nav.quickstart", group: "nav.manage", purpose: "page.quickstart.purpose", docs: "/quickstart", keywords: "start setup getting started onboarding 上手 开始" },
  // Only where the deployment has MCP OAuth (`GET /v2/oauth/settings` is not 404), see `Shell`.
  { path: "/connections", label: "nav.connections", group: "nav.manage", purpose: "page.connections.purpose", docs: "/agents", keywords: "mcp oauth agent app client connection 连接 应用" },
  { path: "/keys", label: "nav.keys", group: "nav.manage", purpose: "page.keys.purpose", docs: "/authentication", keywords: "api key token secret credential 密钥 凭据" },
  { path: "/logs", label: "nav.logs", group: "nav.manage", purpose: "page.logs.purpose", docs: "/errors", keywords: "logs requests audit errors trace 日志 请求" },
  // Only in the local edition (`edition.hasRoute`): the processing queue of the engine `mirabase web` talks to.
  { path: "/processing", label: "nav.processing", group: "nav.manage", purpose: "page.processing.purpose", docs: "/processing", keywords: "queue jobs workers 队列 任务" },
  // File changes proposed by agents that write in proposal mode, waiting for a decision (`pages/Reviews.tsx`).
  { path: "/reviews", label: "nav.reviews", group: "nav.manage", purpose: "page.reviews.purpose", docs: "/permissions", keywords: "review proposals approve reject 提案 批准 驳回" },
  { path: "/spaces", label: "nav.spaces", group: "nav.manage", purpose: "page.spaces.purpose", docs: "/permissions", keywords: "space access members 空间 访问" },
  // Only in the hosted edition (`edition.hasRoute`), like Billing below; the local edition words it Members.
  { path: "/team", label: "nav.team", group: "nav.manage", purpose: "page.team.purpose", docs: "/permissions", keywords: "team members invite roles people 团队 成员 邀请 角色" },
  { path: "/usage", label: "nav.usage", group: "nav.manage", purpose: "page.usage.purpose", docs: "/conventions", keywords: "quota limits tokens storage requests billing 配额 用量 计费" },
  // Only where the deployment sells tokens (`GET /v2/billing/balance` is not 404), see `Shell`. Its docs page is not
  // published yet: add `docs: "/billing"` when it is.
  { path: "/billing", label: "nav.billing", group: "nav.manage", purpose: "page.billing.purpose", keywords: "billing payment tokens buy balance invoice 计费 充值 付款" },
] as const satisfies readonly RouteEntry[]

export type RoutePath = (typeof ROUTES)[number]["path"]

/** Sidebar groups: the pages of the current Space, then the pages of the account. */
export const GROUPS = ["nav.data", "nav.manage"] as const satisfies readonly MessageKey[]

/** What the frame writes over each group: `/ SPACE` and `/ ACCOUNT`. */
export const GROUP_LABELS = { "nav.data": "nav.space", "nav.manage": "nav.account" } as const satisfies Readonly<Record<(typeof GROUPS)[number], MessageKey>>

/**
 * The pages that show one Space: they carry `?space=<id>` and are drawn again when the Space changes (`pageKey`). On
 * every other page choosing a Space opens that Space's Home.
 */
export const SPACE_ROUTES: ReadonlySet<string> = new Set(["/", "/files", "/knowledge", "/memory", "/context"])

/** Pages with a list, a graph or a table wider than the text pages: the actions of a Space need the width. Leaves with the old frame. */
export const WIDE: ReadonlySet<string> = new Set(["/", "/files", "/knowledge", "/memory", "/context", "/logs", "/spaces"])

/**
 * Old addresses that still open a page. The retrieval playground became the Context page; links from request logs
 * (`/playground?trace=…`) keep working.
 */
export const ALIASES: Readonly<Record<string, RoutePath>> = { "/playground": "/context" }

/** The page an address opens, or `/` for one the console does not have (see `knownRoute`). */
export function routeOf(pathname: string): RoutePath {
  return knownRoute(pathname) ?? "/"
}

/** The page an address opens, or `undefined` for an address the console has no page for. */
export function knownRoute(pathname: string): RoutePath | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname
  const exact = ROUTES.find((route) => route.path === path)?.path ?? ALIASES[path]
  if (exact !== undefined) return exact
  // `/settings/usage` opens `/settings`: one level of section under a page that has sections.
  const parts = path.split("/")
  if (parts.length !== 3 || parts[2] === "") return undefined
  return ROUTES.find((route) => (route as RouteEntry).sections === true && route.path === `/${parts[1] ?? ""}`)?.path
}

/** The section an address names under a page with sections (`usage` in `/settings/usage`), or `undefined`. */
export function sectionOf(pathname: string): string | undefined {
  const parts = pathname.replace(/\/+$/u, "").split("/")
  return parts.length === 3 && parts[2] !== "" ? parts[2] : undefined
}

/** The entry of a page, typed as `RouteEntry` (an entry without `docs` has none). */
export function routeEntry(path: RoutePath): RouteEntry {
  return ROUTES.find((route) => route.path === path) as RouteEntry
}

/**
 * Whether a page is in the sidebar for this deployment. `features` is `undefined` until the handshake document is
 * read: a page that depends on a feature stays out until then, so it never appears and then goes away. No page of
 * today depends on one; the seam stays for the pages that will.
 */
export function routeShown(_path: string, _features: ReadonlySet<string> | undefined): boolean {
  return true
}

/**
 * The key of the page element. A Space page is drawn again when its Space changes, so rows, ticks, drafts and late
 * answers of the old Space cannot act on the new one; a change of parameters on the same page keeps it. The first
 * Space a page learns of (the list arriving after the page) is not a change.
 */
export type PageTurn = { readonly route: string; readonly space: string | undefined; readonly turn: number }

export function pageTurn(before: PageTurn | undefined, route: string, space: string | undefined): PageTurn {
  if (before === undefined || before.route !== route) return { route, space, turn: 0 }
  if (before.space === space || !SPACE_ROUTES.has(route)) return before.space === space ? before : { ...before, space }
  return { route, space, turn: before.space === undefined ? before.turn : before.turn + 1 }
}

export function pageKey(turn: PageTurn): string {
  return `${turn.route}#${String(turn.turn)}`
}

/**
 * Where the pages of the next batches are today. A link to Agents, Activity or Settings is written with `placeHref`,
 * so it opens the page that does the job now and the final page once its batch has landed (one table to change).
 */
type PlaceEntry = {
  readonly now: string
  readonly then: string
  /** While `now` is in force: the final page's parameter names as the page of today reads them. */
  readonly params?: Readonly<Record<string, string>>
  /** The same for values, by final parameter name. */
  readonly values?: Readonly<Record<string, Readonly<Record<string, string>>>>
}

export const PLACES = {
  agents: { now: "/connections", then: "/agents" },
  "agents.connect": { now: "/quickstart", then: "/agents?connect=1" },
  "agents.keys": { now: "/keys", then: "/agents?kind=key" },
  "agents.newKey": { now: "/keys", then: "/agents?new=key" },
  // The Logs page of today filters by `key=` and knows `status=5xx`, not `agent=` and `status=failed`.
  activity: { now: "/logs", then: "/activity", params: { agent: "key" }, values: { status: { failed: "5xx" } } },
  "settings.spaces": { now: "/spaces", then: "/settings/spaces" },
  "settings.team": { now: "/team", then: "/settings/team" },
  "settings.usage": { now: "/usage", then: "/settings/usage" },
} as const satisfies Readonly<Record<string, PlaceEntry>>

export type Place = keyof typeof PLACES

/**
 * The address of a place, with extra parameters written as the final page names them
 * (`placeHref("activity", { agent: id, status: "failed" })`); today they are translated for the page of today.
 */
export function placeHref(place: Place, params: Readonly<Record<string, string | undefined>> = {}): string {
  const entry: PlaceEntry = PLACES[place]
  const url = new URL(entry.now, "https://console.invalid")
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") url.searchParams.set(entry.params?.[name] ?? name, entry.values?.[name]?.[value] ?? value)
  }
  return `${url.pathname}${queryText(url.searchParams)}`
}

/**
 * A query string as the console writes it: `?open=file:ent_1&path=/notes/`, with `:` and `/` left readable (both are
 * legal in a query). Empty for no parameters.
 */
export function queryText(params: URLSearchParams): string {
  const text = params.toString().replace(/%3A/gu, ":").replace(/%2F/gu, "/")
  return text === "" ? "" : `?${text}`
}

/** The page a place is on today, for `edition.hasRoute` and the page filter. */
export function placePath(place: Place): string {
  return new URL(PLACES[place].now, "https://console.invalid").pathname
}

// ---- Old addresses ----

/** What a redirect waits for: the Files or Memory page of batch 1 (both are in), or a later batch. */
export type RedirectNeed = "files" | "memory" | "batch2" | "batch3"

type Redirect = {
  /** The old address as the table of the specification writes it. */
  readonly from: string
  readonly needs: RedirectNeed
  /** Changes `url` in place and returns true when the row applies. */
  readonly apply: (url: URL) => boolean
}

function moveParam(url: URL, from: string, to: string): void {
  const value = url.searchParams.get(from)
  url.searchParams.delete(from)
  if (value !== null && value !== "") url.searchParams.set(to, value)
}

/** `select=file:<id>` and `node=memory:<id>` hold a record the way `open=` does. */
function recordOf(value: string | null): { readonly kind: "file" | "memory"; readonly id: string } | undefined {
  const at = value?.indexOf(":") ?? -1
  if (value === null || at < 1 || at === value.length - 1) return undefined
  const kind = value.slice(0, at)
  return kind === "file" || kind === "memory" ? { kind, id: value.slice(at + 1) } : undefined
}

const path = (url: URL): string => (url.pathname.length > 1 ? url.pathname.replace(/\/+$/u, "") : url.pathname)
const to = (url: URL, pathname: string): true => { url.pathname = pathname; return true }

/** The Home graph's `?node=` opens the record on its own page. */
function nodeTo(url: URL, kind: "file" | "memory", page: string): boolean {
  const record = path(url) === "/" ? recordOf(url.searchParams.get("node")) : undefined
  if (record?.kind !== kind) return false
  url.searchParams.delete("node")
  url.searchParams.set("open", `${record.kind}:${record.id}`)
  return to(url, page)
}

/** The old memory filters that are a status of the new page; the others (`live`, `in_effect`, `all`) are its default. */
const MEMORY_STATUS: Readonly<Record<string, string>> = {
  candidate: "candidate", confirmed: "confirmed", replaced: "replaced", closed: "replaced", superseded: "replaced", rejected: "rejected", dormant: "dormant", forgotten: "forgotten",
}

/**
 * Every row of the redirect table, in the order they are tried. A row keeps the parameters it does not name. The rows
 * of batch 1 are switched on (`LIVE_REDIRECTS`), the rows of batches 2 and 3 with their batch.
 */
export const REDIRECTS: readonly Redirect[] = [
  { from: "/?node=memory:<id>", needs: "memory", apply: (url) => nodeTo(url, "memory", "/memory") },
  { from: "/?node=file:<id>", needs: "files", apply: (url) => nodeTo(url, "file", "/files") },
  { from: "/tasks", needs: "files", apply: (url) => {
    if (path(url) !== "/tasks") return false
    url.searchParams.set("path", "/.mirabase/tasks/")
    url.searchParams.set("view", "flat")
    return to(url, "/files")
  } },
  { from: "/files?tab=trash", needs: "files", apply: (url) => {
    if (path(url) !== "/files" || url.searchParams.get("tab") !== "trash") return false
    url.searchParams.delete("tab")
    url.searchParams.set("view", "trash")
    return true
  } },
  { from: "/files?select=file:<id>&preview=1&version=<v>", needs: "files", apply: (url) => {
    if (path(url) !== "/files" || !url.searchParams.has("select")) return false
    const record = recordOf(url.searchParams.get("select"))
    const preview = url.searchParams.get("preview") === "1" || url.searchParams.has("version")
    url.searchParams.delete("select")
    url.searchParams.delete("preview")
    if (record === undefined) { url.searchParams.delete("version"); return true }
    url.searchParams.set("open", `${record.kind}:${record.id}`)
    if (preview && record.kind === "file") url.searchParams.set("tab", "content")
    else url.searchParams.delete("version")
    return true
  } },
  { from: "/memory?select=memory:<id>", needs: "memory", apply: (url) => {
    if (path(url) !== "/memory" || !url.searchParams.has("select")) return false
    const record = recordOf(url.searchParams.get("select"))
    url.searchParams.delete("select")
    if (record !== undefined) url.searchParams.set("open", `${record.kind}:${record.id}`)
    return true
  } },
  { from: "/memory?tab=lifecycle", needs: "memory", apply: (url) => {
    if (path(url) !== "/memory" || url.searchParams.get("tab") !== "lifecycle") return false
    url.searchParams.delete("tab")
    url.searchParams.set("view", "timeline")
    return true
  } },
  { from: "/memory?tab=forgotten", needs: "memory", apply: (url) => {
    if (path(url) !== "/memory" || url.searchParams.get("tab") !== "forgotten") return false
    url.searchParams.delete("tab")
    url.searchParams.set("status", "forgotten")
    return true
  } },
  { from: "/memory?filter=<s>", needs: "memory", apply: (url) => {
    if (path(url) !== "/memory") return false
    const old = url.searchParams.get("filter")
    const status = url.searchParams.get("status")
    const wanted = MEMORY_STATUS[status ?? old ?? ""]
    if (old === null && (status === null || status === wanted)) return false
    url.searchParams.delete("filter")
    if (wanted === undefined) url.searchParams.delete("status")
    else url.searchParams.set("status", wanted)
    return true
  } },
  { from: "/knowledge#kn-attention", needs: "files", apply: (url) => {
    if (path(url) !== "/knowledge" || url.hash !== "#kn-attention") return false
    url.hash = ""
    url.searchParams.set("state", "failed")
    return to(url, "/files")
  } },

  // ---- Batch 2: Agents, Activity, Context ----
  { from: "/?start=<client>", needs: "batch2", apply: (url) => {
    const start = path(url) === "/" ? url.searchParams.get("start") : null
    if (start === null || start === "" || start === "add" || start === "ask") return false
    url.searchParams.delete("start")
    url.searchParams.set("connect", start === "connect" ? "1" : start)
    return to(url, "/agents")
  } },
  { from: "/quickstart", needs: "batch2", apply: (url) => {
    if (path(url) !== "/quickstart") return false
    url.searchParams.set("connect", url.hash === "#agent" ? "1" : "code")
    url.hash = ""
    return to(url, "/agents")
  } },
  { from: "/keys", needs: "batch2", apply: (url) => {
    if (path(url) !== "/keys") return false
    url.searchParams.set("kind", "key")
    return to(url, "/agents")
  } },
  { from: "/connections", needs: "batch2", apply: (url) => path(url) === "/connections" && to(url, "/agents") },
  { from: "/logs?key=<id>&route=<name>", needs: "batch2", apply: (url) => {
    if (path(url) !== "/logs") return false
    moveParam(url, "key", "agent")
    moveParam(url, "route", "operation")
    return to(url, "/activity")
  } },
  { from: "/playground?trace=<id>", needs: "batch2", apply: (url) => {
    if (path(url) !== "/playground" && !(path(url) === "/context" && url.searchParams.has("trace"))) return false
    moveParam(url, "trace", "run")
    return to(url, "/context")
  } },
  { from: "/processing", needs: "batch2", apply: (url) => {
    if (path(url) !== "/processing") return false
    url.searchParams.set("view", "queue")
    return to(url, "/activity")
  } },

  // ---- Batch 3: Settings ----
  { from: "/spaces", needs: "batch3", apply: (url) => path(url) === "/spaces" && to(url, "/settings/spaces") },
  { from: "/team", needs: "batch3", apply: (url) => (path(url) === "/team" || path(url) === "/members") && to(url, "/settings/team") },
  { from: "/usage", needs: "batch3", apply: (url) => (path(url) === "/usage" || path(url) === "/billing") && to(url, "/settings/usage") },
  { from: "/settings", needs: "batch3", apply: (url) => path(url) === "/settings" && to(url, "/settings/spaces") },
]

/** The rows that are switched on: the new Files and Memory pages read their new addresses. */
export const LIVE_REDIRECTS: ReadonlySet<RedirectNeed> = new Set(["files", "memory"])

/** Every need, for a test of the whole table. */
export const ALL_REDIRECTS: ReadonlySet<RedirectNeed> = new Set(["files", "memory", "batch2", "batch3"])

/**
 * The new address of an old one (path, query and hash), or `undefined` when the address stays. Other parameters are
 * kept. Run before the first render and on `popstate`, applied with `replaceState` (`x/open.ts`). `live` names the
 * rows that are switched on: by default those of batch 1 (`LIVE_REDIRECTS`).
 */
export function redirectOf(url: URL, live: ReadonlySet<RedirectNeed> = LIVE_REDIRECTS): string | undefined {
  const next = new URL(url.href)
  let moved = false
  // A row may lead to another (`/?node=file:…` to Files, whose own rows then apply); the table has no cycle.
  for (let round = 0; round < 4; round += 1) {
    const row = REDIRECTS.find((candidate) => live.has(candidate.needs) && candidate.apply(next))
    if (row === undefined) break
    moved = true
  }
  if (!moved) return undefined
  const address = `${next.pathname}${queryText(next.searchParams)}${next.hash}`
  return address === `${url.pathname}${url.search}${url.hash}` ? undefined : address
}
