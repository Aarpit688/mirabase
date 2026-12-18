/**
 * The console's pages and the sidebar, in one place the tests can read without mounting the app.
 *
 * The data pages follow the chain the service builds: files are stored, knowledge is
 * extracted from them, memories are distilled from both, and context is what an agent receives. Task records come
 * after context: they are what an agent did with it, and they exist only where the deployment has `experience`.
 *
 * Both editions share every page here except four: Team, Billing and Connected apps are Mirabase Cloud's
 * (`edition/hosted.tsx`), and the processing queue is the local edition's (`edition/local.tsx`). `edition.hasRoute`
 * says which of them an edition has.
 */
import type { MessageKey } from "./i18n.ts"
import { EXPERIENCE_FEATURE } from "./knowledge-api.ts"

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
}

export const ROUTES = [
  { path: "/", label: "nav.overview", group: "nav.start", purpose: "page.overview.purpose", docs: "/concepts", keywords: "home dashboard status 首页 概览 状态" },
  { path: "/quickstart", label: "nav.quickstart", group: "nav.start", purpose: "page.quickstart.purpose", docs: "/quickstart", keywords: "start setup getting started onboarding 上手 开始" },
  { path: "/files", label: "nav.files", group: "nav.data", purpose: "page.files.purpose", docs: "/files", keywords: "documents upload trash processing 文档 上传 废纸篓" },
  { path: "/knowledge", label: "nav.knowledge", group: "nav.data", purpose: "page.knowledge.purpose", docs: "/concepts#knowledge", keywords: "facts tables topics entities 事实 表格 主题" },
  { path: "/memory", label: "nav.memory", group: "nav.data", purpose: "page.memory.purpose", docs: "/memory", keywords: "memories profile forget 记忆 画像 遗忘" },
  { path: "/context", label: "nav.context", group: "nav.data", purpose: "page.context.purpose", docs: "/retrieval", keywords: "retrieval search answer playground inspect 检索 搜索 回答" },
  // Only where the deployment has task records (`experience`), see `routeShown`.
  { path: "/tasks", label: "nav.tasks", group: "nav.data", purpose: "page.tasks.purpose", docs: "/agents", keywords: "task records experience agent 任务记录" },
  { path: "/keys", label: "nav.keys", group: "nav.manage", purpose: "page.keys.purpose", docs: "/authentication", keywords: "api key token secret credential 密钥 凭据" },
  { path: "/spaces", label: "nav.spaces", group: "nav.manage", purpose: "page.spaces.purpose", docs: "/permissions", keywords: "space access members 空间 访问" },
  // Only in the hosted edition (`edition.hasRoute`), like Billing and Connected apps below.
  { path: "/team", label: "nav.team", group: "nav.manage", purpose: "page.team.purpose", docs: "/permissions", keywords: "team members invite roles people 团队 成员 邀请 角色" },
  // File changes proposed by agents that write in proposal mode, waiting for a decision (`pages/Reviews.tsx`).
  { path: "/reviews", label: "nav.reviews", group: "nav.manage", purpose: "page.reviews.purpose", docs: "/permissions", keywords: "review proposals approve reject 提案 批准 驳回" },
  { path: "/usage", label: "nav.usage", group: "nav.manage", purpose: "page.usage.purpose", docs: "/conventions", keywords: "quota limits tokens storage requests billing 配额 用量 计费" },
  // Only where the deployment sells tokens (`GET /v2/billing/balance` is not 404), see `Shell`. Its docs page is not
  // published yet: add `docs: "/billing"` when it is.
  { path: "/billing", label: "nav.billing", group: "nav.manage", purpose: "page.billing.purpose", keywords: "billing payment tokens buy balance invoice 计费 充值 付款" },
  // Only where the deployment has MCP OAuth (`GET /v2/oauth/settings` is not 404), see `Shell`.
  { path: "/connections", label: "nav.connections", group: "nav.manage", purpose: "page.connections.purpose", docs: "/agents", keywords: "mcp oauth agent app client connection 连接 应用" },
  { path: "/logs", label: "nav.logs", group: "nav.manage", purpose: "page.logs.purpose", docs: "/errors", keywords: "logs requests audit errors trace 日志 请求" },
  // Only in the local edition (`edition.hasRoute`): the processing queue of the engine `mirabase web` talks to.
  { path: "/processing", label: "nav.processing", group: "nav.manage", purpose: "page.processing.purpose", docs: "/processing", keywords: "queue jobs workers 队列 任务" },
] as const satisfies readonly RouteEntry[]

export type RoutePath = (typeof ROUTES)[number]["path"]

/** Sidebar groups: how to start, the chain of one Space's data, day-to-day management. */
export const GROUPS = ["nav.start", "nav.data", "nav.manage"] as const satisfies readonly MessageKey[]

/** Pages that lay a list or a graph beside a detail card, wider than the text pages. */
export const WIDE: ReadonlySet<string> = new Set(["/", "/files", "/knowledge", "/memory", "/context", "/tasks", "/logs"])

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
  return ROUTES.find((route) => route.path === path)?.path ?? ALIASES[path]
}

/** The entry of a page, typed as `RouteEntry` (an entry without `docs` has none). */
export function routeEntry(path: RoutePath): RouteEntry {
  return ROUTES.find((route) => route.path === path) as RouteEntry
}

/**
 * Whether a page is in the sidebar for this deployment. `features` is `undefined` until the handshake document is
 * read: a page that depends on a feature stays out until then, so it never appears and then goes away.
 */
export function routeShown(path: string, features: ReadonlySet<string> | undefined): boolean {
  if (path === "/tasks") return features?.has(EXPERIENCE_FEATURE) === true
  return true
}
