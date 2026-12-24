/** 请求流水、检索轨迹和检索测试台用到的接口形状（规格 `schema/developer/request-logs.tsp`、`retrieval.tsp`）。 */

export type RequestLog = {
  readonly id: string
  readonly created_at: string
  readonly method: string
  readonly route: string
  readonly status: number
  readonly error_code?: string
  readonly duration_ms: number
  readonly auth: "api_key" | "console" | "token"
  readonly principal_id: string
  readonly key_id?: string
  readonly key_name?: string
  readonly key_prefix?: string
  readonly space_id?: string
  readonly request_id: string
  readonly trace_id?: string
  readonly client: string
  readonly client_version?: string
  /** For `mcp`: the name the client gave itself (`claude-code`). */
  readonly client_name?: string
}

export type RequestLogPage = { readonly data: readonly RequestLog[]; readonly next_cursor?: string; readonly retention_days: number }

export type RequestLogFilters = {
  readonly auth?: "api_key" | "console" | "token"
  readonly status_class?: "2xx" | "3xx" | "4xx" | "5xx"
  readonly route?: string
  readonly key_id?: string
  readonly error_code?: string
  readonly client?: string
  readonly since?: string
  readonly until?: string
  readonly request_id?: string
  readonly trace_id?: string
}

export type RetrievalTrace = {
  readonly id: string
  readonly kind: "search" | "context" | "answer"
  readonly created_at: string
  readonly principal_id?: string
  /** The key that asked, and the client it named, where the trace holds them. */
  readonly key_id?: string
  readonly client?: string
  readonly client_name?: string
  readonly client_version?: string
  /** Searches only: what a context or answer request asked is not stored. */
  readonly query?: string
  readonly citations: readonly { readonly entry_id: string; readonly version_id: string; readonly citation_id?: string; readonly source?: string }[]
  readonly summary: {
    readonly candidates?: Readonly<Record<string, number>>
    readonly fused_count?: number
    readonly ranked_count?: number
    readonly final_count?: number
    readonly rerank_applied?: boolean
    readonly partial?: boolean
    readonly duration_ms?: number
    readonly stages?: readonly { readonly stage: string; readonly status: string; readonly duration_ms?: number }[]
    readonly purpose?: string
    readonly tier?: string
    readonly rules_fired?: readonly string[]
    readonly sources?: readonly { readonly source: string; readonly budget?: number; readonly used?: number; readonly picked?: number; readonly omitted?: number; readonly why?: string }[]
    readonly tokens_used?: number
    readonly budget_tokens?: number
  }
}

export type HitExplain = {
  readonly found_by: readonly { readonly branch: string; readonly rank: number }[]
  readonly fused?: { readonly rank: number; readonly score: number }
  readonly rerank?: { readonly rank: number; readonly score: number; readonly pass?: string }
  readonly matched_terms?: readonly string[]
  readonly lexical?: "strong" | "covered" | "partial"
  readonly admitted_by?: string
  readonly boosts?: readonly string[]
  readonly reordered_by_date?: string
  readonly computed_table?: true
}

export type ExplainSummary = {
  readonly terms: readonly string[]
  readonly candidates: readonly { readonly branch: string; readonly count: number }[]
  readonly fused_count: number
  readonly rerank: { readonly applied: boolean; readonly pool: number; readonly below_floor: number }
  readonly clauses?: readonly string[]
  readonly sentences?: readonly { readonly text: string; readonly citation_ids: readonly string[] }[]
}

/** 检索、上下文、回答三种结果里一条可引用的东西，归一成同一个形状给界面画。 */
export type ResultHit = {
  readonly citation_id: string
  readonly entry_id: string
  readonly version_id: string
  readonly space_id?: string
  readonly title: string
  /** 回答的证据清单不带正文。 */
  readonly text?: string
  readonly score?: number
  readonly source?: string
  readonly source_type?: string
  readonly path?: string
  readonly url?: string
  readonly occurred_at?: string
  readonly modified_at?: string
  readonly stated_date?: string
  readonly stated_date_from?: string
  readonly freshness?: string
  readonly index_failed?: boolean
  readonly memory?: { readonly id: string; readonly kind: string; readonly text: string }
  readonly explain?: HitExplain
}

export type RouteReport = {
  readonly purpose: string
  readonly tier: string
  readonly rules_fired: readonly string[]
  readonly sources: readonly { readonly source: string; readonly budget: number; readonly used: number; readonly picked: number; readonly omitted: number; readonly why: string }[]
  readonly unused_tokens: number
}

/**
 * One event of the audit log (`GET /v2/audit/events`). It names records by id: no title, no path. `action` is a word of
 * the server's (`entry.read`, `api_key.revoke`); a word this console does not know is shown as it is.
 */
export type AuditEvent = {
  readonly id: string
  readonly action: string
  readonly outcome: "allowed" | "denied" | "failed"
  readonly principal_id: string
  readonly key_id?: string
  readonly space_id?: string
  readonly resource_kind: string
  readonly resource_id?: string
  readonly version_id?: string
  readonly request_id?: string
  readonly client?: string
  readonly client_name?: string
  readonly client_version?: string
  readonly created_at: string
}

/** The filters the audit log takes. It has none for the action or the time. */
export type AuditFilters = {
  readonly space_id?: string
  readonly key_id?: string
  readonly actor_id?: string
}
