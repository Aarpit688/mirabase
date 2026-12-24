import type { AgentKeyRequest, IssuedAgentKey } from "./connect-agent.ts"
import type { MetadataScope } from "./metadata-scope.ts"
import type { OnboardingState, ServerStep } from "./onboarding.ts"
import type { SpaceProcessingSummary } from "./processing.ts"
import { HISTORY_LISTS, MEMORY_LISTS, type Entry, type HistoryList, type KnowledgeState, type ListKind, type Memory, type MemoryList, type Snapshot, type TreeItem } from "./space-data.ts"
import type { AuditEvent, AuditFilters, RequestLog, RequestLogFilters, RequestLogPage, RetrievalTrace } from "./observe/types.ts"

export type AuthConfig = {
  readonly github: boolean
  readonly email: boolean
  readonly signup_enabled: boolean
  readonly terms_version: string
  readonly turnstile_site_key?: string
  /** Present, and `true`, only when the deployment has switched on password sign-in for its reviewer account. */
  readonly reviewer_login?: boolean
}

export type TeamRole = "owner" | "admin" | "member"

/**
 * Where a new account came from, sent with the sign-in requests of the hosted edition (`first-touch.ts` builds it,
 * and declares the same shape). Here so that the client does not depend on that module.
 */
export type SignupSource = { readonly [key in "src_ref" | "src_entry" | "utm_source" | "utm_medium" | "utm_campaign"]?: string }

export type Session = {
  readonly account_id: string
  readonly tenant_id: string
  readonly principal_id: string
  /** 这个人在团队里的角色。没被邀请过的账号是自己团队的 owner。 */
  readonly role: TeamRole
  /** 团队名；还没起名就没有。 */
  readonly team_name?: string
  readonly email?: string
  readonly providers: readonly string[]
  readonly current_terms_version: string
  readonly terms_accepted: boolean
  /** 只有部署要审批时才有。 */
  readonly approval_status?: "pending" | "approved" | "rejected"
  readonly created_at: string
}

/** 普通成员进不了租户级的面：Key 的列表和创建、审计都只认团队的 Owner 和 Admin。 */
export function managesTeam(session: Pick<Session, "role">): boolean {
  return session.role !== "member"
}

/** 账号在等 owner 审批，这时 Key 建得出来但调不通。 */
export function isAwaitingApproval(session: Pick<Session, "approval_status">): boolean {
  return session.approval_status === "pending"
}

export const CAPABILITIES = [
  "knowledge:read", "knowledge:answer", "knowledge:write", "knowledge:manage", "memory:candidate", "memory:confirm",
] as const
export type Capability = (typeof CAPABILITIES)[number]

export type ApiKey = {
  readonly id: string
  readonly name: string
  readonly prefix: string
  readonly capabilities: readonly Capability[]
  readonly allowed_space_ids?: readonly string[]
  /** 元数据范围：有它的 Key 只读得到带这些元数据的 Entry，只能读取、搜索、回答和写入。签发后不变，轮换沿用。 */
  readonly metadata_scope?: MetadataScope
  readonly expires_at?: string
  readonly revoked_at?: string
  /** 最近一次调用接口的时间，精度一分钟；还没用过就没有。 */
  readonly last_used_at?: string
  readonly created_at: string
  /** 部署卖预付费 token 时：这把 Key 的 token 上限（没有就不限）和用了多少。 */
  readonly token_limit?: KeyTokenLimit
  readonly token_usage?: { readonly month_tokens: number; readonly total_tokens: number }
  /** The principal the key acts as: a person (the caller, a team member) or an agent. */
  readonly principal_id?: string
  /** The principal that issued the key. */
  readonly created_by?: string
  /** Whether an administrator can show the token again (`POST /v2/api-keys/{id}/reveal`); absent from older engines. */
  readonly revealable?: boolean
  /** Why it cannot be shown again, when `revealable` is false. */
  readonly reveal_unavailable?: RevealUnavailable
}

export type RevealUnavailable = "managed" | "not_live" | "not_configured" | "opted_out" | "not_sealed" | "seal_key_retired"

export type KeyTokenLimit = { readonly tokens: number; readonly period: "monthly" | "total" }

export type IssuedKey = ApiKey & { readonly token?: string }

export type NewKey = {
  readonly actor_id: string
  readonly name: string
  readonly grant_capabilities: readonly Capability[]
  readonly allowed_space_ids?: readonly string[]
  readonly metadata_scope?: MetadataScope
  readonly expires_at?: string
  /** `false`: the token is shown only when the key is issued. Absent: the deployment's default. */
  readonly revealable?: boolean
}

export type Space = {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly is_default: boolean
  readonly access_role: string
  /** Your own write root in this Space (`DevSpace.write_root`): writes outside it return 403 `outside_write_root`. */
  readonly write_root?: string
  readonly created_at: string
}

export type Page<T> = { readonly data: readonly T[]; readonly next_cursor?: string }

// ---- MCP OAuth（部署打开 `MIRABASE_MCP_OAUTH` 时才有这几条接口，关着时回 404）----

export type McpScope = "mcp:read" | "mcp:write" | "mcp:memory" | "mcp:answer"

export type McpClient = {
  readonly name: string
  readonly client_id: string
  readonly registration: "dcr" | "cimd" | "first_party"
  /** 第一方，或元数据文档在运营列出的主机上。动态注册的应用可以自称任何名字，永远不算。 */
  readonly verified: boolean
  /** 没验证过、名字像某个知名产品时：那个产品名（同意页提醒“自称 X，无法确认”）。 */
  readonly resembles?: string
  readonly client_uri?: string
  readonly logo_uri?: string
}

export type McpAuthorizationRequest = {
  readonly client: McpClient
  readonly redirect_uri: string
  readonly redirect_host: string
  readonly loopback: boolean
  readonly custom_scheme: boolean
  readonly requested_scopes: readonly McpScope[]
  readonly default_scopes: readonly McpScope[]
  readonly resource: string
  readonly toolset: "lean" | "full"
  readonly existing_connection?: { readonly id: string; readonly scopes: readonly McpScope[] }
}

export type McpConsent = {
  readonly decision: "approve" | "deny"
  readonly scopes?: readonly McpScope[]
  readonly spaces?: "all" | readonly string[]
  readonly read_only?: boolean
}

export type McpConnection = {
  readonly id: string
  readonly client: McpClient
  readonly principal_id: string
  readonly key_id: string
  readonly scopes: readonly McpScope[]
  readonly toolset: "lean" | "full"
  readonly read_only: boolean
  /** 谁设的只读（Owner、Admin 设的，普通成员改不回来）。 */
  readonly read_only_by?: string
  readonly spaces: "all" | readonly string[]
  readonly status: "active" | "revoked"
  readonly created_at: string
  readonly last_used_at?: string
  readonly revoked_at?: string
}

export type McpSettings = {
  readonly mcp_writes_enabled: boolean
  readonly default_connection_token_limit: number | null
}

export type Team = {
  readonly tenant_id: string
  readonly name?: string
  readonly role: TeamRole
  readonly member_count: number
  /** 只有 Owner 和 Admin 拿得到。 */
  readonly pending_invitations?: number
}

/** 关闭账号的确认：团队的 id，起过名的团队还要把名称原样打回来。 */
export type TeamClosureConfirmation = {
  readonly confirm_tenant_id: string
  readonly team_name?: string
}

export type UsageHistoryGroup = "day" | "key" | "operation"

/** 近 30 天的用量，一行是一天、一把 Key 或一种操作。只有数量。 */
export type UsageHistoryRow = {
  readonly day?: string
  /** `null` 是没有经过 Key 的那部分（控制台里的请求）。 */
  readonly api_key_id?: string | null
  readonly operation?: string
  /** 按操作分组时没有请求数这三项。 */
  readonly requests?: number
  readonly client_errors?: number
  readonly server_errors?: number
  readonly model_calls: number
  readonly model_errors: number
  readonly input_tokens: number
  readonly output_tokens: number
  readonly total_tokens: number
  readonly audio_seconds: number
  readonly images: number
  readonly pages: number
}

export type UsageHistoryPage = Page<UsageHistoryRow> & {
  readonly group_by: UsageHistoryGroup
  readonly from: string
  readonly to: string
}

/** 普通成员只拿到前三项。 */
export type TeamMember = {
  readonly principal_id: string
  readonly label: string
  readonly role: TeamRole
  readonly account_id?: string
  readonly email?: string
  readonly github_login?: string
  readonly capabilities?: readonly Capability[]
  readonly status?: "active" | "suspended"
  readonly joined_at?: string
}

/** 移除一个成员（或自己离开）之后收掉了什么。 */
export type MemberRemoval = {
  readonly principal_id: string
  readonly account_id: string
  readonly keys_revoked: number
  readonly connections_revoked: number
  readonly delegations_revoked: number
  readonly spaces_transferred: number
  readonly spaces_transferred_to: string
  /** 他的默认 Space：也交给了接手的人，成了普通 Space。 */
  readonly default_space_id?: string
  /** 他的账户记忆：属于他个人，删除，不交给别人。 */
  readonly account_memories_erased: number
  readonly memberships_removed: number
  readonly invitations_revoked: number
  /** 他（直接或经他的 Agent）建的 Agent 和最终用户。 */
  readonly agents: number
  /** 这些 Agent 的 Key：他见过明文，所以吊销（轮换时只算没法轮换的）。 */
  readonly agent_keys_revoked: number
  readonly agent_memberships_removed: number
  /** 他给别的主体发的 Key：他见过明文，所以吊销（轮换时只算没法轮换的）。 */
  readonly issued_keys_revoked: number
  /** 只在 `rotate_agent_keys=true` 时有：新 Key 和明文，只给这一次。 */
  readonly rotated_agent_keys?: readonly RotatedKey[]
  readonly webhooks_disabled: number
  readonly jobs_cancelled: number
}

/** 改角色或移除时轮换出的新 Key：明文只给这一次。 */
export type RotatedKey = { readonly principal_id: string; readonly previous_key_id: string; readonly key_id: string; readonly name: string; readonly token: string }

/**
 * 改角色的回答。转让 Owner 时多一个 `previous_owner`；转让和设为管理员时多 `foreign_keys_revoked`（他人为这个人发的 Key，已吊销）；
 * 转让和降管理员时多 `issued_keys_revoked`（转出的 Owner、被降的管理员为别人发的 Key，已吊销）；Owner 降别的管理员时
 * 多 `rotated_issued_keys`（那个管理员为 Agent 发的 Key 换了新的，明文只给这一次）。
 */
/** 改角色之前的预览：服务端照改角色跑一遍再回滚，只有计数，没有明文。 */
export type MemberRoleChangePreview = {
  readonly role: TeamRole
  readonly foreign_keys_revoked: number
  readonly issued_keys_revoked: number
  readonly issued_keys_rotated: number
  readonly agent_memberships_removed: number
  readonly own_memberships_removed: number
  readonly team_spaces_transferred: number
}

export type MemberRoleChange = {
  readonly member: TeamMember
  readonly previous_owner?: TeamMember
  readonly foreign_keys_revoked?: number
  readonly issued_keys_revoked?: number
  readonly rotated_issued_keys?: readonly RotatedKey[]
  readonly agent_memberships_removed?: number
  readonly own_memberships_removed?: number
  readonly team_spaces_transferred?: number
}

export type InvitedRole = "admin" | "member"

export type Invitation = {
  readonly id: string
  readonly email: string
  readonly role: InvitedRole
  readonly capabilities: readonly Capability[]
  readonly status: "pending" | "expired"
  readonly invited_by: string
  readonly expires_at: string
  readonly created_at: string
}

/** `token` 只在创建和重发的响应里出现这一次。 */
export type IssuedInvitation = Invitation & { readonly token: string }

export type NewInvitation = {
  readonly email: string
  readonly role: InvitedRole
  readonly grant_capabilities: readonly Capability[]
}

/** 落地页认领邀请的回答。`login_nonce` 带着邀请去登录时原样交回。 */
export type InvitationSummary = {
  readonly team_name: string
  readonly role: InvitedRole
  readonly invited_email_masked: string
  readonly expires_at: string
  readonly login_nonce: string
}

/**
 * 看板一次读这么多页（每页 100 条），也就是 300 个。剩下的按游标“加载更多”，每次再读这么多。
 * 这是一次加载的量，不是 Space 的上限：Space 没有文件数上限，只有存储上限。
 */
export const SNAPSHOT_PAGES = 3
export const SNAPSHOT_BATCH = SNAPSHOT_PAGES * 100

/**
 * Memories are read one page (100) at a time: the first page draws the board, the next is read when the list is
 * scrolled to its end or "Load more" is pressed. A page of memories costs the server far more than a page of files,
 * and the board no longer reads further pages only to count them: a list not read to its end says "100+".
 */
export const MEMORY_PAGES = 1

/** How many pages one read of a board list takes: one for memories, `SNAPSHOT_PAGES` for the file lists. */
export function batchPages(kind: ListKind): number {
  return kind === "tree" || kind === "entries" ? SNAPSHOT_PAGES : MEMORY_PAGES
}

/** How many items one read of a board list adds (`list.batch`). */
export function batchSize(kind: ListKind): number {
  return batchPages(kind) * 100
}

export type { ListKind } from "./space-data.ts"

/** 一批：读到的这些，和接着读要用的游标（读完了就没有）。 */
export type Batch<T> = { readonly items: readonly T[]; readonly next?: string }
/** One page of a memory search over every list (`findMemories`). `unread`: the lists that could not be read for it. */
export type MemoryFind = Page<Memory> & { readonly unread?: readonly MemoryList[] }

/** 在服务端筛 Entry：`q` 比标题和路径，`state` 比处理状态（`GET /v2/entries?q=&state=`）。 */
export type EntryQuery = { readonly q?: string; readonly state?: KnowledgeState }

/**
 * The `status` values `GET /v2/memories` takes, and `in_effect`, which is this client's name for asking without one:
 * the API then lists candidates and confirmed memories (the default list), filtered by `q` and `kind`.
 */
export type MemoryQueryStatus = "in_effect" | "candidate" | "confirmed" | "rejected" | "superseded" | "forgotten"
/** A memory search: text the memory contains (1 to 200 characters), one status, one kind. */
export type MemoryQuery = { readonly q?: string; readonly status?: MemoryQueryStatus; readonly kind?: string }
/** The kinds a memory written through `POST /v2/memories` may have. */
export const WRITTEN_MEMORY_KINDS = ["preference", "decision", "progress"] as const
export type WrittenMemoryKind = (typeof WRITTEN_MEMORY_KINDS)[number]

export type UsageFigure = {
  readonly metric: string
  readonly window_start: string
  readonly used: number
  readonly limit?: number
}

export type UsagePage = Page<UsageFigure & { readonly space_id: string }> & {
  readonly tenant_totals?: readonly UsageFigure[]
}

export type Limit = { readonly name: string; readonly value: number }

/** 预付费 token（`/v2/billing`，部署打开了才有；关着时 404）。 */
export type TokenPack = { readonly id: string; readonly tokens: number; readonly price_minor: number; readonly currency: string }

export type PriceSheet = {
  readonly version: string
  readonly packs: readonly TokenPack[]
  readonly signup_grant: { readonly tokens: number; readonly valid_days: number }
  /** Absent on a deployment older than the price sheet of 2026-11-30. */
  readonly monthly_grant?: { readonly tokens: number }
  readonly purchased_valid_days: number
  readonly requests: readonly { readonly operation: string; readonly tokens: number }[]
  readonly model_work: readonly {
    readonly operation: string
    readonly per_1k_input_tokens?: number
    readonly per_1k_output_tokens?: number
    readonly per_unit?: Readonly<Record<string, number>>
  }[]
  readonly storage: { readonly free_bytes: number; readonly tokens_per_gib_day: number }
}

export type BillingBalance = {
  readonly billing: "prepaid" | "unmetered"
  readonly plan: "free" | "standard" | "legacy"
  readonly tokens?: number
  readonly purchased_tokens?: number
  readonly grant_tokens?: number
  readonly held_tokens?: number
  readonly available_tokens?: number
  readonly debt_tokens?: number
  readonly writes_blocked?: boolean
  readonly storage_grace_until?: string
  readonly tier?: "paid" | "grant" | "empty"
  readonly low_balance?: boolean
  readonly next_expiry?: { readonly at: string; readonly tokens: number }
  readonly recent_checkouts?: readonly RecentCheckout[]
  readonly price_sheet: PriceSheet
}

/** 用量控制（`/v2/billing/controls` 等，部署卖 token 时才有）。 */
export type BillingControls = {
  readonly monthly_budget_tokens: number | null
  readonly alert_thresholds: readonly number[]
  readonly low_balance_tokens: number
  readonly email_alerts: boolean
  readonly webhook: { readonly url: string; readonly created_at: string } | null
  readonly month: { readonly period: string; readonly used_tokens: number; readonly starts_at: string; readonly resets_at: string }
  readonly budget_reached: boolean
}

export type BillingControlsUpdate = {
  readonly monthly_budget_tokens?: number | null
  readonly alert_thresholds?: readonly number[]
  readonly low_balance_tokens?: number | null
  readonly email_alerts?: boolean
}

export type BillingAlert = {
  readonly id: string
  readonly kind: "low_balance" | "balance_depleted" | "budget_threshold" | "key_limit_reached" | "debt"
  readonly data: Readonly<Record<string, unknown>>
  readonly created_at: string
  readonly acknowledged_at?: string
  readonly delivery: { readonly email: string; readonly webhook: string }
}

export type BillingAlertPage = Page<BillingAlert> & { readonly unacknowledged: number }

export type UsageCategory = "writes" | "retrieval" | "context" | "answers" | "model_stages" | "storage"
export type TokenUsageDimension = "day" | "api_key" | "space" | "category" | "operation"

export type TokenUsageRow = {
  readonly day?: string
  readonly api_key_id?: string | null
  readonly space_id?: string | null
  readonly category?: UsageCategory
  readonly operation?: string
  readonly tokens: number
  readonly charges: number
}

export type TokenUsagePage = Page<TokenUsageRow> & {
  readonly group_by: readonly TokenUsageDimension[]
  readonly from: string
  readonly to: string
  readonly totals?: { readonly tokens: number; readonly charges: number }
}

export type TokenUsageQuery = {
  readonly groupBy: readonly TokenUsageDimension[]
  readonly from?: string
  readonly to?: string
  readonly category?: UsageCategory
}

function tokenUsageSearch(query: TokenUsageQuery): URLSearchParams {
  const search = new URLSearchParams({ group_by: query.groupBy.join(",") })
  if (query.from !== undefined) search.set("from", query.from)
  if (query.to !== undefined) search.set("to", query.to)
  if (query.category !== undefined) search.set("category", query.category)
  return search
}

export type RecentCheckout = {
  readonly checkout_id: string
  readonly pack: string
  readonly tokens: number
  readonly status: string
  readonly reason?: string
  /** 套餐标价（分），不含税。 */
  readonly price_minor?: number
  readonly currency?: string
  /** 支付服务商开的发票（PDF），经接口自己的路由取（`api.billingReceipt`），只有付过款的订单有。 */
  readonly receipt_url?: string
  readonly created_at: string
}

export type LedgerEntry = {
  readonly id: string
  readonly kind: "grant" | "purchase" | "debit" | "refund" | "chargeback" | "adjustment" | "expiry" | "debt"
  readonly amount: number
  readonly shortfall?: number
  readonly debt_change?: number
  readonly operation: string
  readonly quantity?: number
  readonly unit?: string
  readonly reference?: string
  /** 购买的发票、退款的贷项凭证（PDF），经接口自己的路由取（`api.billingReceipt`）。 */
  readonly receipt_url?: string
  readonly expires_at?: string
  readonly created_at: string
}

export type Checkout = { readonly checkout_id: string; readonly checkout_url: string; readonly pack: string; readonly tokens: number }

export type { OnboardingState, OnboardingStep } from "./onboarding.ts"
/** 会话这次能做什么：主体的能力和 Key 的交集。会话没有 Key，就是主体自己的能力。 */
export type Whoami = {
  readonly tenant_id: string
  readonly principal: { readonly id: string; readonly roles?: readonly string[] }
  /** The key the request came with; absent for a console session. Narrowed keys name their Spaces or metadata scope. */
  readonly key?: {
    readonly capabilities: readonly Capability[]
    readonly allowed_space_ids?: readonly string[]
    readonly metadata_scope?: MetadataScope
  }
  readonly effective_capabilities: readonly Capability[]
}

/** 用户在对话里要求遗忘的一条（`GET /v2/forget-requests`），连同它退役的记忆。 */
export type ForgetRequest = {
  readonly id: string
  readonly space_id: string
  readonly entry_id: string
  readonly text: string
  readonly keywords: readonly string[]
  readonly requested_at: string
  readonly memories: readonly {
    readonly id: string
    readonly entry_id: string
    readonly kind: string
    readonly text: string
    readonly forgotten_at: string
  }[]
}

/** What forgetting a memory answers: whether it can be restored, and until when. */
export type MemoryForgetReceipt = { readonly memory_id: string; readonly status: string; readonly restorable?: boolean; readonly erases_at?: string }

/** 撤销一条遗忘请求后回来的记忆。 */
export type ForgetRequestUndo = { readonly id: string; readonly status: "undone"; readonly restored: readonly Memory[] }

/** 废纸篓里的一条：`trash` 写明原来的路径、什么时候、谁删的、多大。 */
export type TrashedEntry = Entry & {
  readonly trash: {
    readonly deleted_at: string
    readonly path?: string
    readonly delete_batch_id?: string
    readonly deleted_by?: string
    readonly size?: number
  }
}

/** 一次路径删除：`delete_batch_id` 能把这次删掉的一起恢复。 */
export type TreeOperation =
  | { readonly op: "delete"; readonly path: string; readonly recursive?: boolean }
  | { readonly op: "restore"; readonly delete_batch_id: string }
  /** Rename or move a path. With an API key only: a console session is answered 403 `api_key_required`. */
  | { readonly op: "move"; readonly from: string; readonly to: string }

/** `GET /v2/spaces/{id}/activity`: the change feed summed per actor. An actor without a principal is the system. */
export type SpaceActivity = {
  readonly since: string
  /** The look-back hit its cap: earlier changes in the window are not counted. */
  readonly truncated: boolean
  readonly data: readonly {
    readonly principal_id?: string
    readonly display_name?: string | null
    readonly last_changed_at: string
    readonly change_count: number
    /** The files changed, newest first, at most 50 (`files_truncated` beyond). */
    readonly files: readonly { readonly entry_id: string; readonly path?: string; readonly op: string; readonly changed_at: string; readonly change_count: number }[]
    readonly files_truncated?: true
  }[]
}

/** 同步做完是 `delete_batch_id`；超过同步上限、带了 `Prefer: respond-async` 时是一个任务。 */
export type TreeResult = { readonly delete_batch_id?: string } | { readonly job_id: string }

export type Job = {
  readonly id: string
  readonly kind: "processing" | "tree" | "dream"
  readonly status: "queued" | "running" | "succeeded" | "failed" | "cancelled"
  readonly stage: string
  readonly error?: { readonly code: string; readonly message: string }
  readonly progress?: { readonly done: number; readonly total?: number }
  readonly result?: { readonly delete_batch_id?: string; readonly restored?: number }
}

/** The account's processing queue. Counts are jobs, not files: one file is several jobs. */
export type AccountQueue = {
  readonly queued: number
  readonly due: number
  readonly delayed: number
  readonly running: number
  readonly paused: boolean
  readonly paused_at?: string
  readonly oldest_queued_seconds?: number
  readonly eta_seconds?: number
  readonly limit: number
  readonly as_of: string
}

/** 一份资料处理到哪一步（`GET /v2/entries/{id}/processing`）。 */
export type EntryProcessing = {
  readonly entry_id: string
  readonly version_id: string
  readonly status: "accepted" | "processing" | "published" | "no_recallable_content" | "failed" | "discarded"
  readonly knowledge_state: "readable" | "searchable" | "indexed" | "failed"
  readonly error?: { readonly code: string; readonly message: string }
  readonly memory?: { readonly state: "pending" | "ready" | "skipped" | "failed"; readonly count?: number; readonly reason?: string }
  /** 钉在这一版上的处理状态（设计 01），与写入回执的 `status` 同一个形状。老部署没有它。 */
  readonly write_status?: WriteStatus
}

/** 一版的处理状态（`GET /v2/versions/{id}/status`、写入回执的 `status`）。控制台只读用得到的几项。 */
export type WriteStatus = {
  readonly version_id: string
  readonly state: "accepted" | "searchable" | "processed" | "no_content" | "failed" | "discarded" | "superseded"
  /** Whether search finds this version now: also true for some `failed` versions, found by their words only. */
  readonly searchable?: boolean
  readonly degraded: boolean
  readonly attempt: number
  readonly enrichments?: Readonly<Record<"relations" | "classification" | "summary" | "memory", "pending" | "succeeded" | "failed" | "parked" | "skipped">>
}

export type SpaceDeletion = { readonly space_id: string; readonly deleted: true; readonly entries: number }
export type PurgeReceipt = { readonly purged: readonly { readonly entry_id: string; readonly job_id: string }[]; readonly has_more: boolean }

export class ApiError extends Error {
  override readonly name = "ApiError"
  readonly status: number
  readonly code: string
  /** 信封里的 `field`：校验没过的是请求的哪一项。不是每个错误都有。 */
  readonly field: string | undefined
  /** `required_capability` of a 403 from a capability check: the capability the credential lacks. */
  readonly requiredCapability: string | undefined

  constructor(status: number, code: string, message: string, field?: string, requiredCapability?: string) {
    super(message)
    this.status = status
    this.code = code
    this.field = field
    this.requiredCapability = requiredCapability
  }
}

/** 接口错误走信封；网关回的 HTML 也变成一个 `ApiError`，界面只处理这一种。 */
export async function errorOf(response: Response): Promise<ApiError> {
  try {
    const body = await response.json() as { error?: { code?: unknown; message?: unknown; field?: unknown; required_capability?: unknown } }
    const { code, message, field, required_capability: capability } = body.error ?? {}
    if (typeof code === "string" && typeof message === "string") {
      return new ApiError(response.status, code, message, typeof field === "string" ? field : undefined, typeof capability === "string" ? capability : undefined)
    }
  } catch {
    // 落到下面的通用错误。
  }
  return new ApiError(response.status, "unexpected_response", `unexpected response (${response.status})`)
}

const RECEIPT_PATH = /^\/v2\/billing\/(?:payments\/([A-Za-z0-9_-]{1,200})\/invoice|refunds\/([A-Za-z0-9_-]{1,200})\/credit-note)$/u

/** `receipt_url` 的路径部分，只认发票和退款凭证两种；别的（包括支付平台的旧地址）回 `undefined`。 */
export function receiptPathOf(receiptUrl: string): string | undefined {
  let url: URL
  try {
    url = new URL(receiptUrl, "https://receipt.invalid")
  } catch {
    return undefined
  }
  if (url.search !== "" || url.hash !== "" || !RECEIPT_PATH.test(url.pathname)) return undefined
  return url.pathname
}

/** 存下来的文件名：`mirabase-invoice-pay_….pdf`、`mirabase-credit-note-ref_….pdf`。 */
export function receiptFileName(path: string): string {
  const match = RECEIPT_PATH.exec(path)
  return match?.[1] !== undefined ? `mirabase-invoice-${match[1]}.pdf` : `mirabase-credit-note-${match?.[2] ?? "document"}.pdf`
}

/**
 * Every API key of the account, page after page: a reader that needs all keys (names in the token table, the
 * Key limits table, alert names) must not stop at the first page, or keys beyond it get no name and no limit.
 */
export async function readAllKeys(api: Pick<Api, "listKeys">): Promise<readonly ApiKey[]> {
  const keys: ApiKey[] = []
  let cursor: string | undefined
  do {
    const page = await api.listKeys(cursor)
    keys.push(...page.data)
    cursor = page.next_cursor
  } while (cursor !== undefined)
  return keys
}

/** 握手文档里的可选功能表；读不到或没有这个字段回 `undefined`。 */
async function readFeatures(baseUrl: string, fetchImpl: typeof fetch): Promise<ReadonlySet<string> | undefined> {
  try {
    const response = await fetchImpl(`${baseUrl}/.well-known/mirabase`, { credentials: "omit" })
    if (!response.ok) return undefined
    const body = await response.json() as { features?: unknown }
    if (!Array.isArray(body.features)) return undefined
    return new Set(body.features.filter((name): name is string => typeof name === "string"))
  } catch {
    return undefined
  }
}

/**
 * 这个部署的 `/mcp` 能不能让 Agent 登录（MCP OAuth，`MIRABASE_MCP_OAUTH`）：握手文档的 `features` 里有它就能。
 * 不去读受保护资源的元数据（`/.well-known/oauth-protected-resource/mcp`）：开关关着的部署回的是没有跨域头的 404，
 * 浏览器每次加载都记一条跨域失败。握手文档对谁都回 `Access-Control-Allow-Origin: *`。
 */
export const MCP_SIGN_IN_FEATURE = "mcp_oauth"

/** The deployment keeps sealed copies of keys, so they can be shown again (`MIRABASE_API_KEY_SEAL_KEYS`). */
export const KEY_REVEAL_FEATURE = "key_reveal"

export type Api = ReturnType<typeof createApi>

/**
 * `onSessionLost`：管理接口说会话没了（过期、被吊销）或条款换了版。`/v2/auth` 下的 401 是登录流程自己的回答，
 * 不算：启动时问 session 回 401 再通知一次，就成了死循环。
 *
 * `signupSource`：这台浏览器第一次打开控制台时的来源（`first-touch.ts`）。给了就跟着每个登录请求交上去：GitHub 登录
 * 地址的查询串，发验证码和验证的请求体里的 `attribution`（见下面的 `signIn`）。
 */
export function createApi(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  onSessionLost?: () => void,
  signupSource?: SignupSource,
) {
  async function request(path: string, init: { method?: string; body?: unknown; prefer?: string; keepalive?: boolean } = {}): Promise<Response> {
    let response: Response
    const headers: Record<string, string> = {
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...(init.prefer === undefined ? {} : { prefer: init.prefer }),
    }
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: init.method ?? "GET",
        credentials: "include",
        ...(init.keepalive === true ? { keepalive: true } : {}),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      })
    } catch {
      throw new ApiError(0, "network_error", "could not reach the API")
    }
    if (response.ok) return response
    const error = await errorOf(response)
    if (!path.startsWith("/v2/auth/") && (error.status === 401 || error.code === "terms_required")) onSessionLost?.()
    throw error
  }
  const json = async <T>(path: string, init?: { method?: string; body?: unknown; prefer?: string; keepalive?: boolean }): Promise<T> =>
    await (await request(path, init)).json() as T

  /**
   * 邮箱登录的两个请求：带着来源发；接口不收来源，就不带来源再发一次，
   * 以那一次的回答为准。只认“校验没过、而且不是别的字段的事”：`field` 缺席（多出来的键）或指着 `attribution`。邮箱、
   * 验证码填错的 422 不重发。校验在接口取验证码、过人机验证、计次之前，所以重发不多耗一次。登录不能因为来源失败。
   */
  const signIn = async <T>(path: string, body: Readonly<Record<string, unknown>>): Promise<T> => {
    if (signupSource === undefined) return json<T>(path, { method: "POST", body })
    try {
      return await json<T>(path, { method: "POST", body: { ...body, attribution: signupSource } })
    } catch (error) {
      const refused = error instanceof ApiError && error.status === 422 && error.code === "validation_error"
        && (error.field === undefined || error.field === "attribution" || error.field.startsWith("attribution."))
      if (!refused) throw error
      return json<T>(path, { method: "POST", body })
    }
  }

  let features: Promise<ReadonlySet<string>> | undefined
  const readFeaturesOnce = (): Promise<ReadonlySet<string>> => {
    features ??= readFeatures(baseUrl, fetchImpl).then((found) => {
      if (found === undefined) features = undefined
      return found ?? new Set<string>()
    })
    return features
  }

  return {
    baseUrl,
    /** 和其余接口同一个传输：检索测试台的流式回答自己读响应体，用它发请求（示例模式里是示例数据）。 */
    fetch: fetchImpl,
    /**
     * 这个部署打开了哪些可选功能（握手文档 `/.well-known/mirabase` 的 `features`，如 `knowledge_map`）。页面按它决定
     * 显示哪几块：会话闸在路由之前就回 403，探路由分不清“部署没开”和“只认 Key”。公开文档，不带 Cookie。
     * 读不到、或者引擎还没有这个字段，都当作一个都没开；读到的那一次记住，读失败的下次再问。
     */
    features: readFeaturesOnce,
    /** Agent 能不能经登录接入 `/mcp`（见 `MCP_SIGN_IN_FEATURE`）。与功能表同一次读：读到的记住，读失败的下次再问。 */
    mcpSignIn: async (): Promise<boolean> => (await readFeaturesOnce()).has(MCP_SIGN_IN_FEATURE),
    /** `invitation`：认领邀请时拿到的 `login_nonce`。带上它，这次登录才算“来接受邀请的”。 */
    githubStartUrl: (turnstileToken?: string, invitation?: string): string => {
      const query = new URLSearchParams()
      if (turnstileToken !== undefined) query.set("turnstile_token", turnstileToken)
      if (invitation !== undefined) query.set("invitation", invitation)
      for (const [key, value] of Object.entries(signupSource ?? {})) query.set(key, value)
      const text = query.toString()
      return `${baseUrl}/v2/auth/github/start${text === "" ? "" : `?${text}`}`
    },
    config: () => json<AuthConfig>("/v2/auth/config"),
    session: () => json<Session>("/v2/auth/session"),
    sendCode: (email: string, turnstileToken?: string) => signIn<unknown>("/v2/auth/email/code", {
      email, ...(turnstileToken === undefined ? {} : { turnstile_token: turnstileToken }),
    }),
    verifyCode: (email: string, code: string, invitation?: string) => signIn<Session>("/v2/auth/email/verify", {
      email, code, ...(invitation === undefined ? {} : { invitation }),
    }),
    reviewerSignIn: (email: string, password: string) => signIn<Session>("/v2/auth/reviewer/login", { email, password }),
    claimInvitation: (token: string) => json<InvitationSummary>("/v2/auth/invitations/claim", { method: "POST", body: { token } }),
    acceptInvitation: (token: string) => json<Session>("/v2/auth/invitations/accept", { method: "POST", body: { token } }),
    acceptTerms: (version: string) => json<Session>("/v2/auth/terms", { method: "POST", body: { version } }),
    logout: async (): Promise<void> => { await request("/v2/auth/logout", { method: "POST" }) },

    listKeys: (cursor?: string) => json<Page<ApiKey>>(pagePath("/v2/api-keys", cursor)),
    createKey: (input: NewKey) => json<IssuedKey>("/v2/api-keys", { method: "POST", body: input }),
    /**
     * The agent-keys recipe (`connect-agent.ts`): an Agent principal, its membership of each Space and a key limited to
     * those Spaces, in one request. An engine without the route answers 404; `issueAgentKey` then issues a person's key.
     */
    createAgentKey: (input: AgentKeyRequest) => json<IssuedAgentKey>("/v2/agent-keys", { method: "POST", body: input }),
    rotateKey: (id: string) => json<IssuedKey>(`/v2/api-keys/${encodeURIComponent(id)}/rotate`, { method: "POST" }),
    revealKey: (id: string) => json<IssuedKey>(`/v2/api-keys/${encodeURIComponent(id)}/reveal`, { method: "POST" }),
    revokeKey: (id: string) => json<ApiKey>(`/v2/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" }),

    /** `limit`: 1 to 100 (the server's default is 20). */
    listSpaces: (cursor?: string, limit?: number) => json<Page<Space>>(limit === undefined
      ? pagePath("/v2/spaces", cursor)
      : `/v2/spaces?limit=${String(limit)}${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`),
    createSpace: (name: string, description?: string) => json<Space>("/v2/spaces", {
      method: "POST", body: { name, ...(description === undefined ? {} : { description }) },
    }),
    /** 连同里面的一切删掉，不可撤销。默认 Space 是 409 `default_space_protected`。 */
    /** Renames a Space or changes its description (`null` clears it). Needs `knowledge:manage`. */
    updateSpace: (id: string, change: { readonly name?: string; readonly description?: string | null }) =>
      json<Space>(`/v2/spaces/${encodeURIComponent(id)}`, { method: "PATCH", body: change }),
    deleteSpace: (id: string) => json<SpaceDeletion>(`/v2/spaces/${encodeURIComponent(id)}`, { method: "DELETE" }),

    whoami: () => json<Whoami>("/v2/whoami"),

    // ---- 删除：进废纸篓、恢复、彻底删除。会话只能用这几条写数据面（服务端的白名单）。----
    trashEntry: async (id: string): Promise<void> => { await request(`/v2/entries/${encodeURIComponent(id)}`, { method: "DELETE" }) },
    restoreEntry: (id: string) => json<Entry>(`/v2/entries/${encodeURIComponent(id)}/restore`, { method: "POST" }),
    purgeEntry: (id: string) => json<{ readonly job_id: string }>(`/v2/entries/${encodeURIComponent(id)}/purge`, { method: "POST" }),
    /** 清空废纸篓：一次最多 100 条，`has_more` 时再调。给了批次只清那一次删除带走的。 */
    emptyTrash: (spaceId: string, deleteBatchId?: string) => json<PurgeReceipt>(`/v2/spaces/${encodeURIComponent(spaceId)}/trash/purge`, {
      method: "POST", body: deleteBatchId === undefined ? {} : { delete_batch_id: deleteBatchId },
    }),
    listTrash: (spaceId: string, cursor?: string) => json<Page<TrashedEntry>>(
      pageQuery(`/v2/entries?space_id=${encodeURIComponent(spaceId)}&trashed=true&limit=100`, cursor)),
    /** `async`：只有一条操作时可以带 `Prefer: respond-async`，超过同步上限就成了任务（202）。 */
    treeOperations: (spaceId: string, operations: readonly TreeOperation[], async = false) => json<TreeResult>(
      `/v2/spaces/${encodeURIComponent(spaceId)}/tree/operations`,
      { method: "POST", body: { operations }, ...(async ? { prefer: "respond-async" } : {}) },
    ),
    job: (id: string) => json<Job>(`/v2/jobs/${encodeURIComponent(id)}`),

    // ---- 处理进度 ----
    processing: (entryId: string) => json<EntryProcessing>(`/v2/entries/${encodeURIComponent(entryId)}/processing`),
    reprocess: (entryId: string) => json<{ readonly job_id: string }>(`/v2/entries/${encodeURIComponent(entryId)}/reprocess`, { method: "POST" }),
    /** Space 一级的进度汇总。还没有这条接口的部署回 404 或 403，由 `processing.ts` 改为逐条汇总。 */
    /** The account's processing queue (`GET /v2/queue`): a tenant administrator's key without Space limits. */
    queue: () => json<AccountQueue>("/v2/queue"),
    spaceProcessing: (spaceId: string) => json<SpaceProcessingSummary>(`/v2/spaces/${encodeURIComponent(spaceId)}/processing`),
    /**
     * 只读 Entry 列表（带解析状态）：进度条轮询用它，不必把目录树和记忆也重读一遍。`pages` 是读几页，最多十页；
     * 看板已经加载了多少就读多少，免得轮询一次读满一千条。
     */
    entries: async (spaceId: string, pages = PROGRESS_PAGES): Promise<{ readonly items: readonly Entry[]; readonly truncated: boolean }> =>
      await readPages<Entry>((cursor) => json(pageQuery(`/v2/entries?space_id=${encodeURIComponent(spaceId)}&limit=100`, cursor)), Math.min(pages, PROGRESS_PAGES)),
    /** 从游标接着读看板的一份列表，再读一批（`batchPages`：记忆一页，文件三页）。不给游标就从头读一批。`pages` 改一次读几页。 */
    more: async <K extends ListKind>(kind: K, spaceId: string, cursor?: string, pages = batchPages(kind)): Promise<Batch<ListItem<K>>> =>
      await readBatch<ListItem<K>>((from) => json(pageQuery(listPath(kind, spaceId), from)), cursor, pages),
    /** One file by id (`GET /v2/entries/{id}`): a deep link to a record the board has not loaded opens its card. */
    entry: (id: string) => json<Entry>(`/v2/entries/${encodeURIComponent(id)}`),
    /** One memory by id (`GET /v2/memories/{id}`), for the same deep link. */
    memory: (id: string) => json<Memory>(`/v2/memories/${encodeURIComponent(id)}`),
    /** 在服务端按名字或处理状态找 Entry，一页 100 个。看板没读完时，搜索和“只看失败的”走这里。 */
    findEntries: (spaceId: string, query: EntryQuery, cursor?: string) => json<Page<Entry>>(pageQuery(
      `/v2/entries?space_id=${encodeURIComponent(spaceId)}&limit=100${query.q === undefined ? "" : `&q=${encodeURIComponent(query.q)}`}${query.state === undefined ? "" : `&state=${query.state}`}`,
      cursor,
    )),
    /**
     * 在服务端按正文找记忆（`GET /v2/memories?q=`，字面包含，不分大小写），每份列表一页 100 条。
     *
     * Every list is asked, the history ones too (`MEMORY_LISTS`), so a search finds a replaced memory as it finds one in
     * effect. The cursor is this client's own: the cursors of the lists that have more, by list. A list that could not be
     * read is named in `unread`; the search fails only when no list answers.
     *
     * `query` is the text, or `{ q, status, kind }`: with a `status` only that list is read (`in_effect` is the default
     * list alone: one request per page; `forgotten` needs write and `memory:confirm`), `kind` is one of the memory
     * kinds the API has.
     */
    findMemories: async (spaceId: string, query: string | MemoryQuery, cursor?: string): Promise<MemoryFind> => {
      const { q, status, kind } = typeof query === "string" ? { q: query } as MemoryQuery : query
      const filter = `${q === undefined || q === "" ? "" : `&q=${encodeURIComponent(q)}`}${kind === undefined ? "" : `&kind=${encodeURIComponent(kind)}`}`
      // One status is one list of the server's; without one, every list is asked (those in effect and the history).
      const all: readonly (MemoryList | MemoryQueryStatus)[] = status === undefined ? MEMORY_LISTS : [status]
      const from = cursor === undefined ? undefined : JSON.parse(cursor) as Readonly<Partial<Record<string, string>>>
      const lists = all.filter((list) => from === undefined || from[list] !== undefined)
      const pathOf = (list: MemoryList | MemoryQueryStatus) => (
        list === "in_effect" ? listPath("memories", spaceId)
          : list === "memories" || list === "superseded" || list === "rejected" ? listPath(list, spaceId) : `/v2/memories?space_id=${encodeURIComponent(spaceId)}&limit=100&status=${list}`)
      // Each list answers for itself: one that fails does not take the others' results with it.
      const reads = await Promise.all(lists.map(async (list) => {
        const at = from?.[list]
        try {
          return { list, at, page: await json<Page<Memory>>(pageQuery(`${pathOf(list)}${filter}`, at === "" ? undefined : at)) }
        } catch (error) {
          return { list, at, error: error as unknown }
        }
      }))
      const answered = reads.flatMap((read) => (read.page === undefined ? [] : [{ list: read.list, page: read.page }]))
      const failed = reads.filter((read) => read.page === undefined)
      if (answered.length === 0 && failed[0] !== undefined) throw failed[0].error
      // A list that failed keeps its place in the cursor ("" is its start), so the result has more and the next read asks it again.
      const next = Object.fromEntries([
        ...answered.flatMap(({ list, page }) => (page.next_cursor === undefined ? [] : [[list, page.next_cursor]])),
        ...failed.map(({ list, at }) => [list, at ?? ""]),
      ])
      return {
        data: answered.flatMap(({ page }) => page.data),
        ...(Object.keys(next).length === 0 ? {} : { next_cursor: JSON.stringify(next) }),
        ...(failed.length === 0 ? {} : { unread: MEMORY_LISTS.filter((list) => failed.some((read) => read.list === list || (list === "memories" && read.list === "in_effect"))) }),
      }
    },
    /**
     * Memories of every Space the caller can read (`GET /v2/memories` without `space_id`), one page of 100: Home's
     * "to review" in other Spaces asks `status: "candidate"`, the palette's `All Spaces` asks `q`. Each memory carries
     * its `space_id`.
     */
    memoriesEverywhere: (query: MemoryQuery = {}, cursor?: string) => json<Page<Memory>>(pageQuery(
      `/v2/memories?limit=100${query.q === undefined || query.q === "" ? "" : `&q=${encodeURIComponent(query.q)}`}${query.status === undefined || query.status === "in_effect" ? "" : `&status=${query.status}`}${query.kind === undefined ? "" : `&kind=${encodeURIComponent(query.kind)}`}`, cursor)),
    /**
     * Files of every Space the caller can read (`GET /v2/entries` without `space_id`), one page of 100: Home's failed
     * files in other Spaces ask `state: "failed"`. Each Entry carries its `space_id`.
     */
    entriesEverywhere: (query: EntryQuery = {}, cursor?: string) => json<Page<Entry>>(pageQuery(
      `/v2/entries?limit=100${query.q === undefined ? "" : `&q=${encodeURIComponent(query.q)}`}${query.state === undefined ? "" : `&state=${query.state}`}`, cursor)),
    /** 因用户要求遗忘的条目：生效中的遗忘请求和它退役的记忆，一页 100 条。 */
    listForgetRequests: (spaceId: string, cursor?: string) => json<Page<ForgetRequest>>(pageQuery(
      `/v2/forget-requests?space_id=${encodeURIComponent(spaceId)}&limit=100`, cursor,
    )),
    /** 撤销一条遗忘请求：记忆恢复生效，请求撤回，留审计记录。 */
    undoForgetRequest: (id: string) => json<ForgetRequestUndo>(`/v2/forget-requests/${encodeURIComponent(id)}/undo`, { method: "POST" }),
    /**
     * Writes one memory of the Space (`POST /v2/memories`): a statement of the person, in effect at once. Writing one that
     * is already there returns it and adds nothing.
     */
    createMemory: (spaceId: string, text: string, kind: WrittenMemoryKind = "decision") => json<Memory>("/v2/memories", {
      method: "POST", body: { scope: "project", space_id: spaceId, kind, text },
    }),
    /** Confirms or rejects a candidate (`POST /v2/memories/{id}/review`, needs `memory:confirm`). */
    reviewMemory: (id: string, decision: "confirm" | "reject", how: { readonly keepalive?: boolean } = {}) =>
      json<Memory>(`/v2/memories/${encodeURIComponent(id)}/review`, { method: "POST", body: { decision }, ...(how.keepalive === true ? { keepalive: true } : {}) }),
    /** Replaces a memory's text with a corrected one (`POST /v2/memories/{id}/correct`, needs `memory:confirm`); the answer is the new memory. */
    correctMemory: (id: string, text: string, how: { readonly keepalive?: boolean } = {}) =>
      json<Memory>(`/v2/memories/${encodeURIComponent(id)}/correct`, { method: "POST", body: { text }, ...(how.keepalive === true ? { keepalive: true } : {}) }),
    /** Forgets a memory (`DELETE /v2/memories/{id}`): hidden at once and restorable for a while; an account memory is erased (`restorable: false`). */
    forgetMemory: (id: string) => json<MemoryForgetReceipt>(`/v2/memories/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** Takes a forget back (`POST /v2/memories/{id}/restore`). */
    restoreMemory: (id: string) => json<unknown>(`/v2/memories/${encodeURIComponent(id)}/restore`, { method: "POST" }),
    /** The children of one folder, a page of 100 (`GET /v2/spaces/{id}/tree?path=`, not recursive): a folder loads when opened. */
    folder: (spaceId: string, path: string, cursor?: string) => json<Page<TreeItem>>(pageQuery(
      `/v2/spaces/${encodeURIComponent(spaceId)}/tree?path=${encodeURIComponent(path)}&limit=100`, cursor)),
    /**
     * Who changed which files of a Space in the last `days` (`GET /v2/spaces/{id}/activity`), newest actor first. Local
     * edition's Home feed; a Cloud session is refused, and the feed then names no actor.
     */
    spaceActivity: (spaceId: string, days = 7) => json<SpaceActivity>(`/v2/spaces/${encodeURIComponent(spaceId)}/activity?days=${String(days)}`),
    /** 一个目录下面的全部节点（看板的目录树还没读完时，删目录前用它数清楚）。 */
    subtree: async (spaceId: string, path: string): Promise<{ readonly items: readonly TreeItem[]; readonly truncated: boolean }> =>
      await readPages<TreeItem>((cursor) => json(pageQuery(
        `/v2/spaces/${encodeURIComponent(spaceId)}/tree?path=${encodeURIComponent(path)}&recursive=true&limit=100`, cursor)), SUBTREE_PAGES),

    // ---- MCP OAuth：同意页和已连接的应用 ----
    /** 读同意页要显示的授权请求，同时把它绑在这个会话上。句柄只在请求体里，不进地址。 */
    mcpAuthorizationRequest: (handle: string) => json<McpAuthorizationRequest>("/v2/oauth/requests", {
      method: "POST", body: { authorization_request: handle },
    }),
    /** 同意或拒绝。回的 `redirect_to` 是应用的回调地址，浏览器要跳过去。 */
    mcpConsent: (handle: string, consent: McpConsent) => json<{ readonly redirect_to: string }>("/v2/oauth/consent", {
      method: "POST", body: { authorization_request: handle, ...consent },
    }),
    mcpConnections: () => json<{ readonly data: readonly McpConnection[] }>("/v2/oauth/connections"),
    setMcpConnectionReadOnly: (id: string, readOnly: boolean) => json<McpConnection>(`/v2/oauth/connections/${encodeURIComponent(id)}`, {
      method: "PATCH", body: { read_only: readOnly },
    }),
    revokeMcpConnection: (id: string) => json<McpConnection>(`/v2/oauth/connections/${encodeURIComponent(id)}`, { method: "DELETE" }),
    mcpSettings: () => json<McpSettings>("/v2/oauth/settings"),
    updateMcpSettings: (input: Partial<McpSettings>) => json<McpSettings>("/v2/oauth/settings", { method: "PATCH", body: input }),

    team: () => json<Team>("/v2/team"),
    renameTeam: (name: string) => json<Team>("/v2/team", { method: "PATCH", body: { name } }),
    listMembers: (cursor?: string) => json<Page<TeamMember>>(pagePath("/v2/team/members", cursor)),
    listInvitations: (cursor?: string) => json<Page<Invitation>>(pagePath("/v2/team/invitations", cursor)),
    createInvitation: (input: NewInvitation) => json<IssuedInvitation>("/v2/team/invitations", { method: "POST", body: input }),
    resendInvitation: (id: string) => json<IssuedInvitation>(`/v2/team/invitations/${encodeURIComponent(id)}/resend`, { method: "POST" }),
    revokeInvitation: async (id: string): Promise<void> => {
      await request(`/v2/team/invitations/${encodeURIComponent(id)}`, { method: "DELETE" })
    },

    /** 移除成员；移除自己就是离开。 */
    removeMember: (principalId: string) =>
      json<MemberRemoval>(`/v2/team/members/${encodeURIComponent(principalId)}`, { method: "DELETE" }),
    /** 改角色；`owner` 是转让 Owner，调用方自己变成管理员。 */
    /** 改角色会吊销、替换多少 Key，移除多少成员身份：服务端跑一遍再回滚，确认之前显示。是 POST：要过控制台的 Origin 校验。 */
    previewMemberRoleChange: (principalId: string, role: TeamRole) =>
      json<MemberRoleChangePreview>(`/v2/team/members/${encodeURIComponent(principalId)}/role-change-preview`, { method: "POST", body: { role } }),
    changeMemberRole: (principalId: string, role: TeamRole) =>
      json<MemberRoleChange>(`/v2/team/members/${encodeURIComponent(principalId)}`, { method: "PATCH", body: { role } }),
    /** 离开团队。成功之后会话已经失效，调用方要回到登录页。 */
    leaveTeam: () => json<MemberRemoval>("/v2/team/leave", { method: "POST" }),

    /** 关闭账号：只有 Owner。成功之后会话已经失效，调用方要回到登录页。 */
    closeTeam: async (confirmation: TeamClosureConfirmation): Promise<void> => {
      await request("/v2/team/closure", { method: "POST", body: confirmation })
    },

    usage: (cursor?: string) => json<UsagePage>(pagePath("/v2/usage", cursor)),
    /** 近 30 天的用量。一页 100 行：按天的 30 行一次读完。 */
    usageHistory: (groupBy: UsageHistoryGroup, cursor?: string) =>
      json<UsageHistoryPage>(pageQuery(`/v2/usage/history?group_by=${groupBy}&limit=100`, cursor)),
    /** 同一份用量的 CSV 原文，交给浏览器存成文件。 */
    usageHistoryCsv: async (groupBy: UsageHistoryGroup): Promise<string> =>
      await (await request(`/v2/usage/history/export?group_by=${groupBy}`)).text(),
    limits: () => json<Page<Limit>>("/v2/limits"),

    /** 预付费 token。部署没打开时 404，控制台据此不显示“计费”页。 */
    billingBalance: () => json<BillingBalance>("/v2/billing/balance"),
    billingLedger: (cursor?: string) => json<Page<LedgerEntry>>(pagePath("/v2/billing/ledger", cursor)),
    /**
     * 发票、退款凭证（PDF）：`receipt_url` 指向接口自己的路由（支付平台的地址要我们的 Key 才开）。只取它的路径，挂在这个
     * 控制台连的接口地址上、带着会话去取，所以凭据不会发到别的主机；不是这两种路径的一律不取。
     */
    billingReceipt: async (receiptUrl: string): Promise<{ readonly blob: Blob; readonly fileName: string }> => {
      const path = receiptPathOf(receiptUrl)
      if (path === undefined) throw new ApiError(0, "invalid_receipt_url", "not an invoice address of this API")
      const response = await request(path)
      return { blob: await response.blob(), fileName: receiptFileName(path) }
    },
    /** 买一个 token 包：服务端开一个支付平台的结账页，回它的地址。付款确认后 token 才到账，不看跳转。 */
    checkout: (pack: string) => json<Checkout>("/v2/billing/checkout", { method: "POST", body: { pack } }),
    /** 用量控制：月度预算、提醒阈值、低余额阈值、邮件开关、告警 webhook。只给 Owner、Admin。 */
    billingControls: () => json<BillingControls>("/v2/billing/controls"),
    updateBillingControls: (update: BillingControlsUpdate) => json<BillingControls>("/v2/billing/controls", { method: "PATCH", body: update }),
    billingAlerts: (cursor?: string) => json<BillingAlertPage>(pagePath("/v2/billing/alerts", cursor)),
    acknowledgeAlert: (id: string) => json<{ readonly acknowledged: number }>(`/v2/billing/alerts/${encodeURIComponent(id)}/acknowledge`, { method: "POST" }),
    acknowledgeAlerts: () => json<{ readonly acknowledged: number }>("/v2/billing/alerts/acknowledge", { method: "POST" }),
    /** 设告警 webhook：回签名密钥，只出现这一次。 */
    setAlertWebhook: (url: string) => json<{ readonly url: string; readonly secret: string }>("/v2/billing/alerts/webhook", { method: "PUT", body: { url } }),
    removeAlertWebhook: async (): Promise<void> => {
      await request("/v2/billing/alerts/webhook", { method: "DELETE" })
    },
    testAlertWebhook: () => json<{ readonly delivered: boolean; readonly status?: number; readonly error?: string }>("/v2/billing/alerts/webhook/test", { method: "POST" }),
    /** 扣了多少 token：按天、Key、Space、类别、操作。一页最多 1000 行。 */
    tokenUsage: (query: TokenUsageQuery, cursor?: string) => {
      const search = tokenUsageSearch(query)
      search.set("limit", "1000")
      if (cursor !== undefined) search.set("cursor", cursor)
      return json<TokenUsagePage>(`/v2/billing/usage?${search.toString()}`)
    },
    tokenUsageCsv: async (query: TokenUsageQuery): Promise<string> =>
      await (await request(`/v2/billing/usage/export?${tokenUsageSearch(query).toString()}`)).text(),
    /** 一把 Key 的 token 上限；`null` 是去掉。 */
    setKeyTokenLimit: (keyId: string, limit: KeyTokenLimit | null) =>
      json<{ readonly id: string; readonly token_limit?: KeyTokenLimit; readonly token_usage: { readonly month_tokens: number; readonly total_tokens: number } }>(
        `/v2/api-keys/${encodeURIComponent(keyId)}`, { method: "PATCH", body: { token_limit: limit } }),

    /** 首次使用清单的里程碑。只认控制台会话（Owner 和 Admin）。 */
    onboarding: () => json<OnboardingState>("/v2/onboarding"),
    /** 清单的某一步被看到了。只为统计漏斗，回 204。 */
    onboardingEvent: async (step: ServerStep): Promise<void> => {
      await request("/v2/onboarding/events", { method: "POST", body: { step } })
    },

    /** 请求流水和检索轨迹：只给团队的 Owner 和 Admin，会话读得到（服务端白名单里有这三条）。 */
    requestLogs: (filters: RequestLogFilters, cursor?: string, limit = 50) => {
      const query = new URLSearchParams({ limit: String(limit) })
      for (const [name, value] of Object.entries(filters)) if (typeof value === "string" && value !== "") query.set(name, value)
      if (cursor !== undefined) query.set("cursor", cursor)
      return json<RequestLogPage>(`/v2/request-logs?${query.toString()}`)
    },
    requestLog: (id: string) => json<RequestLog>(`/v2/request-logs/${encodeURIComponent(id)}`),
    retrievalTrace: (id: string) => json<RetrievalTrace>(`/v2/retrieval/traces/${encodeURIComponent(id)}`),
    /**
     * What was done in the account, newest first, 100 a page (the server's maximum). Only for an administrator whose
     * key names no Spaces: anyone else is answered 403, and an engine without the route 404. Reading a page adds an
     * event of its own (`audit.read`), so it is not for polling.
     */
    auditEvents: (filters: AuditFilters, cursor?: string) => {
      const query = new URLSearchParams({ limit: "100" })
      for (const [name, value] of Object.entries(filters)) if (typeof value === "string" && value !== "") query.set(name, value)
      if (cursor !== undefined) query.set("cursor", cursor)
      return json<Page<AuditEvent>>(`/v2/audit/events?${query.toString()}`)
    },

    /**
     * 一个 Space 的三样东西各读几页：目录树、Entry（带解析状态）、记忆（带出处）。
     * 这三条是数据面的只读接口，登录会话要在服务端的白名单里才读得到；读不到时抛 `api_key_required`。
     *
     * `history`: also the memories the default list leaves out (`HISTORY_LISTS`), one page of each. Only the Memory page
     * asks for them: each is a list query of its own on the server. One of them failing does not fail the snapshot.
     */
    snapshot: async (spaceId: string, options: { readonly history?: boolean } = {}): Promise<Snapshot> => {
      const read = <K extends ListKind>(kind: K) => readBatch<ListItem<K>>((cursor) => json(pageQuery(listPath(kind, spaceId), cursor)), undefined, batchPages(kind))
      // A history list that fails is left out and named in `unread`: the lists that were read are still shown.
      const past = (kind: HistoryList) => read(kind).catch(() => undefined)
      const [tree, entries, memories, superseded, rejected] = await Promise.all([
        read("tree"), read("entries"), read("memories"),
        ...(options.history === true ? [past("superseded"), past("rejected")] as const : []),
      ])
      const more = {
        ...(tree.next === undefined ? {} : { tree: tree.next }),
        ...(entries.next === undefined ? {} : { entries: entries.next }),
        ...(memories.next === undefined ? {} : { memories: memories.next }),
        ...(superseded?.next === undefined ? {} : { superseded: superseded.next }),
        ...(rejected?.next === undefined ? {} : { rejected: rejected.next }),
      }
      const unread = options.history === true ? HISTORY_LISTS.filter((list) => (list === "superseded" ? superseded : rejected) === undefined) : []
      return {
        tree: tree.items, entries: entries.items, memories: memories.items,
        ...(superseded === undefined ? {} : { superseded: superseded.items }), ...(rejected === undefined ? {} : { rejected: rejected.items }),
        ...(unread.length === 0 ? {} : { unread }),
        more, truncated: Object.keys(more).length > 0,
      }
    },
  }
}

/** 进度条轮询最多读这么多页 Entry；再多的写成“1,000+”，等 Space 汇总接口给全数。与 `processing.ts` 的同名常量相同。 */
const PROGRESS_PAGES = 10

/** 删目录前数文件最多读这么多页：一次删除的任务上限是 10000 个节点。 */
const SUBTREE_PAGES = 100

type ListItem<K extends ListKind> = K extends "tree" ? TreeItem : K extends "entries" ? Entry : Memory

/** 每份列表各自的地址。都是一页 100 条，游标另拼。 */
function listPath(kind: ListKind, spaceId: string): string {
  const space = encodeURIComponent(spaceId)
  if (kind === "tree") return `/v2/spaces/${space}/tree?recursive=true&limit=100`
  if (kind === "entries") return `/v2/entries?space_id=${space}&limit=100`
  // Without `status` the engine lists candidates and confirmed memories only; the history lists ask for theirs.
  return `/v2/memories?space_id=${space}&limit=100${kind === "memories" ? "" : `&status=${kind}`}`
}

/** 从 `cursor`（不给就从头）读一批，交回接着读的游标。 */
async function readBatch<T>(load: (cursor?: string) => Promise<Page<T>>, cursor?: string, pages = SNAPSHOT_PAGES): Promise<Batch<T>> {
  const items: T[] = []
  let next = cursor
  for (let page = 0; page < pages; page += 1) {
    const result = await load(next)
    items.push(...result.data)
    next = result.next_cursor
    if (next === undefined) return { items }
  }
  return next === undefined ? { items } : { items, next }
}

async function readPages<T>(load: (cursor?: string) => Promise<Page<T>>, pages = SNAPSHOT_PAGES): Promise<{ readonly items: readonly T[]; readonly truncated: boolean }> {
  const items: T[] = []
  let cursor: string | undefined
  for (let page = 0; page < pages; page += 1) {
    const result = await load(cursor)
    items.push(...result.data)
    cursor = result.next_cursor
    if (cursor === undefined) return { items, truncated: false }
  }
  return { items, truncated: true }
}

function pageQuery(path: string, cursor: string | undefined): string {
  return cursor === undefined ? path : `${path}&cursor=${encodeURIComponent(cursor)}`
}

function pagePath(path: string, cursor: string | undefined): string {
  return cursor === undefined ? path : `${path}?cursor=${encodeURIComponent(cursor)}`
}
