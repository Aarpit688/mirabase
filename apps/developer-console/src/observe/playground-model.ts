import type { ExplainSummary, ResultHit, RouteReport } from "./types.ts"

/**
 * 检索测试台的纯函数：表单到请求体、请求体到三种代码、结果归一、关键词高亮、回答里的引用号。不碰网络和 DOM，
 * `observe.test.ts` 直接测。
 */

export const MODES = ["search", "context", "answer"] as const
export type Mode = (typeof MODES)[number]

export const TIERS = ["fast", "standard", "deep"] as const
export const PURPOSES = ["task", "coding", "research", "audit"] as const
export const SOURCES = ["memory", "agent_profile", "skills", "files", "changes", "knowledge"] as const
export type Source = (typeof SOURCES)[number]

export type PlaygroundForm = {
  readonly mode: Mode
  readonly query: string
  readonly spaceIds: readonly string[]
  readonly explain: boolean
  /** search */
  readonly limit: string
  readonly path: string
  readonly includeMemory: boolean
  /** context、answer */
  readonly tier: "" | (typeof TIERS)[number]
  readonly purpose: "" | (typeof PURPOSES)[number]
  readonly budgetTokens: string
  readonly weights: Readonly<Partial<Record<Source, string>>>
  /** context */
  readonly render: boolean
  /** answer */
  readonly includeEvidence: boolean
  readonly stream: boolean
  /** 三种都收 */
  readonly metadata: string
  readonly sourceTypes: string
  readonly occurredFrom: string
  readonly occurredTo: string
  readonly referenceTime: string
  readonly timezone: string
}

export const EMPTY_FORM: PlaygroundForm = {
  mode: "search", query: "", spaceIds: [], explain: true,
  limit: "", path: "", includeMemory: false,
  tier: "", purpose: "", budgetTokens: "", weights: {}, render: false,
  includeEvidence: true, stream: true,
  metadata: "", sourceTypes: "", occurredFrom: "", occurredTo: "", referenceTime: "", timezone: "",
}

export const ENDPOINTS: Readonly<Record<Mode, string>> = {
  search: "/v2/retrieval/search",
  context: "/v2/retrieval/context",
  answer: "/v2/retrieval/answer",
}

/** Which field is not filled in correctly; the page marks that field. `spaces`: "Selected Spaces" with none ticked. */
export type FormProblem = { readonly field: keyof PlaygroundForm | `weights.${Source}`; readonly reason: "required" | "number" | "json" | "date" | "spaces" }

export type BuiltRequest =
  | { readonly ok: true; readonly path: string; readonly body: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly problem: FormProblem }

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u

/** 本地时间（`datetime-local` 的值，没有时区）或带时区的 RFC 3339，都换成带时区的。 */
export function toInstant(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  if (DATE_TIME.test(trimmed)) return trimmed
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u.test(trimmed)) {
    const date = new Date(trimmed)
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
  }
  return undefined
}

function intOf(value: string): number | undefined | null {
  const trimmed = value.trim()
  if (trimmed === "") return undefined
  return /^\d{1,6}$/u.test(trimmed) ? Number(trimmed) : null
}

/** 表单换成请求体。空着的字段不发，由服务端用默认值；格式不对的停在第一个。 */
export function buildRequest(form: PlaygroundForm): BuiltRequest {
  const fail = (field: FormProblem["field"], reason: FormProblem["reason"]): BuiltRequest => ({ ok: false, problem: { field, reason } })
  const text = form.query.trim()
  if (text === "") return fail("query", "required")
  const body: Record<string, unknown> = { [form.mode === "search" ? "query" : form.mode === "context" ? "task" : "question"]: text }
  if (form.spaceIds.length > 0) body["space_ids"] = [...form.spaceIds]
  if (form.mode === "search") {
    const limit = intOf(form.limit)
    if (limit === null || (limit !== undefined && (limit < 1 || limit > 50))) return fail("limit", "number")
    if (limit !== undefined) body["limit"] = limit
    if (form.path.trim() !== "") body["path"] = form.path.trim()
    if (form.includeMemory) body["include"] = ["memory"]
  } else {
    if (form.tier !== "") body["tier"] = form.tier
    if (form.purpose !== "") body["purpose"] = form.purpose
    const budget = intOf(form.budgetTokens)
    if (budget === null || (budget !== undefined && (budget < 500 || budget > 16_000))) return fail("budgetTokens", "number")
    if (budget !== undefined) body["budget_tokens"] = budget
    const weights: Record<string, number> = {}
    for (const source of SOURCES) {
      const raw = form.weights[source]?.trim() ?? ""
      if (raw === "") continue
      const value = Number(raw)
      if (!Number.isFinite(value) || value < 0 || value > 1) return fail(`weights.${source}`, "number")
      weights[source] = value
    }
    if (Object.keys(weights).length > 0) body["weights"] = weights
    if (form.mode === "context" && form.render) body["render"] = "text"
    if (form.mode === "answer") {
      if (form.includeEvidence) body["include"] = ["evidence"]
      if (form.stream) body["stream"] = true
    }
  }
  const filter: Record<string, unknown> = {}
  if (form.metadata.trim() !== "") {
    let parsed: unknown
    try {
      parsed = JSON.parse(form.metadata)
    } catch {
      return fail("metadata", "json")
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return fail("metadata", "json")
    filter["metadata"] = parsed
  }
  const sourceTypes = form.sourceTypes.split(/[,\s]+/u).map((part) => part.trim()).filter((part) => part !== "")
  if (sourceTypes.length > 0) filter["source_types"] = sourceTypes
  for (const [field, key] of [["occurredFrom", "occurred_from"], ["occurredTo", "occurred_to"]] as const) {
    if (form[field].trim() === "") continue
    const instant = toInstant(form[field])
    if (instant === undefined) return fail(field, "date")
    filter[key] = instant
  }
  if (Object.keys(filter).length > 0) body["filter"] = filter
  if (form.referenceTime.trim() !== "") {
    const instant = toInstant(form.referenceTime)
    if (instant === undefined) return fail("referenceTime", "date")
    body["reference_time"] = instant
  }
  if (form.timezone.trim() !== "") body["timezone"] = form.timezone.trim()
  if (form.explain) body["explain"] = true
  return { ok: true, path: ENDPOINTS[form.mode], body }
}

/** 单引号里只有一种字符要转义。 */
function shellQuoted(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

function pythonLiteral(value: unknown, indent = 0): string {
  const pad = " ".repeat(indent + 4)
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  if (typeof value === "number") return String(value)
  if (typeof value === "string") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => pythonLiteral(item, indent)).join(", ")}]`
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return "{}"
  return `{\n${entries.map(([key, item]) => `${pad}${JSON.stringify(key)}: ${pythonLiteral(item, indent + 4)}`).join(",\n")},\n${" ".repeat(indent)}}`
}

export type Snippets = { readonly curl: string; readonly typescript: string; readonly python: string }

/**
 * 当前请求的三种写法，Key 一律写成环境变量。SDK 的写法：第一个参数是问题，其余字段原样放进选项（两个 SDK 收的就是请求体的字段名），
 * `space_ids` 改成 `spaces`；流式回答换成 `answer.stream`。
 */
export function snippets(apiUrl: string, mode: Mode, body: Readonly<Record<string, unknown>>): Snippets {
  const accept = mode === "answer" && body["stream"] === true ? " \\\n  -H 'Accept: text/event-stream' -N" : ""
  const curl = `curl -X POST ${shellQuoted(`${apiUrl}${ENDPOINTS[mode]}`)} \\\n  -H "Authorization: Bearer $MIRABASE_API_KEY" \\\n  -H 'Content-Type: application/json'${accept} \\\n  -d ${shellQuoted(JSON.stringify(body))}`
  const questionKey = mode === "search" ? "query" : mode === "context" ? "task" : "question"
  const { [questionKey]: question, space_ids: spaceIds, stream, ...rest } = body
  const options: Record<string, unknown> = { ...(spaceIds === undefined ? {} : { spaces: spaceIds }), ...rest }
  const streaming = mode === "answer" && stream === true
  const hasOptions = Object.keys(options).length > 0
  const tsOptions = hasOptions ? `, ${JSON.stringify(options, null, 2).replaceAll("\n", "\n")}` : ""
  const tsCall = streaming
    ? `const stream = mb.answer.stream(${JSON.stringify(question)}${tsOptions});\nfor await (const event of stream) {\n  if (event.type === "delta") process.stdout.write(event.text);\n  if (event.type === "final") console.log(event.answer.citations);\n}`
    : `const result = await mb.${mode}(${JSON.stringify(question)}${tsOptions});\nconsole.log(result);`
  const typescript = `import { Mirabase } from "@mirabase/sdk/developer";\n\nconst mb = new Mirabase(); // reads MIRABASE_API_KEY\n${tsCall}`
  const kwargs = Object.entries(options).map(([key, value]) => `    ${key}=${pythonLiteral(value, 4)},`).join("\n")
  const pyArgs = hasOptions ? `(\n    ${JSON.stringify(question)},\n${kwargs}\n)` : `(${JSON.stringify(question)})`
  const pyCall = streaming
    ? `with mb.answer.stream${pyArgs} as stream:\n    for event in stream:\n        if event["type"] == "delta":\n            print(event["text"], end="")`
    : `result = mb.${mode}${pyArgs}\nprint(result)`
  const python = `from mirabase import Mirabase\n\nmb = Mirabase()  # reads MIRABASE_API_KEY\n${pyCall}`
  return { curl, typescript, python }
}

/** 三种响应归一成命中清单，次序就是响应的次序。 */
export function hitsOf(mode: Mode, response: Readonly<Record<string, unknown>>): readonly ResultHit[] {
  if (mode === "search") return (response["data"] as readonly ResultHit[] | undefined) ?? []
  if (mode === "context") return (response["items"] as readonly ResultHit[] | undefined) ?? []
  // 回答：有证据清单（不带正文）时按它列，被引用的那几条从 citations 补上正文。
  const citations = (response["citations"] as readonly ResultHit[] | undefined) ?? []
  const evidence = response["evidence"] as readonly ResultHit[] | undefined
  if (evidence === undefined) return citations
  const cited = new Map(citations.map((citation) => [citation.citation_id, citation]))
  return evidence.map((item) => ({ ...item, ...(cited.get(item.citation_id) ?? {}) }))
}

export function summaryOf(response: Readonly<Record<string, unknown>>): ExplainSummary | undefined {
  return response["explain"] as ExplainSummary | undefined
}

export function routeOf(response: Readonly<Record<string, unknown>>): RouteReport | undefined {
  return response["route"] as RouteReport | undefined
}

export type Segment = { readonly text: string; readonly match: boolean }

/**
 * 把命中的词项在正文里标出来，不分大小写。词项是服务端给的（中文是两个字一组），重叠的合并成一段。
 */
export function highlight(text: string, terms: readonly string[]): readonly Segment[] {
  const wanted = [...new Set(terms.map((term) => term.trim().toLowerCase()).filter((term) => term.length > 0))]
  if (wanted.length === 0 || text === "") return [{ text, match: false }]
  const lower = text.toLowerCase()
  const marked = new Uint8Array(text.length)
  for (const term of wanted) {
    let from = 0
    for (;;) {
      const at = lower.indexOf(term, from)
      if (at < 0) break
      marked.fill(1, at, at + term.length)
      from = at + 1
    }
  }
  const segments: Segment[] = []
  let start = 0
  for (let index = 1; index <= text.length; index += 1) {
    if (index === text.length || marked[index] !== marked[start]) {
      segments.push({ text: text.slice(start, index), match: marked[start] === 1 })
      start = index
    }
  }
  return segments
}

export type AnswerPart = { readonly kind: "text"; readonly text: string } | { readonly kind: "cite"; readonly id: string }

/** 回答正文拆成文字和引用号，引用号画成能点的链接。 */
export function answerParts(answer: string): readonly AnswerPart[] {
  const parts: AnswerPart[] = []
  let last = 0
  for (const match of answer.matchAll(/\[(c[1-9]\d*)\]/gu)) {
    if (match.index > last) parts.push({ kind: "text", text: answer.slice(last, match.index) })
    parts.push({ kind: "cite", id: match[1]! })
    last = match.index + match[0].length
  }
  if (last < answer.length) parts.push({ kind: "text", text: answer.slice(last) })
  return parts
}

/** 原文里引文所在的位置：先找整段，找不到找第一行（引文可能被收窄成几行），都找不到就没有。 */
export function quoteSpan(content: string, quote: string): readonly [number, number] | undefined {
  const exact = quote.trim()
  if (exact === "") return undefined
  const at = content.indexOf(exact)
  if (at >= 0) return [at, at + exact.length]
  const first = exact.split("\n").map((line) => line.trim()).find((line) => line.length >= 8)
  if (first === undefined) return undefined
  const lineAt = content.indexOf(first)
  return lineAt >= 0 ? [lineAt, lineAt + first.length] : undefined
}

export type RecentQuery = { readonly mode: Mode; readonly query: string; readonly spaceIds: readonly string[]; readonly at: string }

export const RECENT_KEY = "mirabase-console-playground-recent"
export const RECENT_MAX = 8

/** The storage key of one account's recent queries: another account signed in on the same browser never reads them. */
export function recentKey(owner: string): string {
  return owner === "" ? RECENT_KEY : `${RECENT_KEY}:${owner}`
}

/**
 * Removes every account's recent queries except `owner`'s (all of them when `owner` is empty: signed out), the unkeyed
 * copy of older consoles included. Runs when the signed-in account changes.
 */
export function forgetRecentExcept(storage: Pick<Storage, "key" | "length" | "removeItem"> | undefined, owner: string): void {
  if (storage === undefined) return
  try {
    const keep = owner === "" ? undefined : recentKey(owner)
    const doomed: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null && (key === RECENT_KEY || key.startsWith(`${RECENT_KEY}:`)) && key !== keep) doomed.push(key)
    }
    for (const key of doomed) storage.removeItem(key)
  } catch {
    // Storage that cannot be read (private mode) holds nothing to remove.
  }
}

/**
 * The recent queries kept in this browser for one account (`key`): question, mode and Spaces, never the key or the
 * results. `spaces`, when given, drops the Spaces the account no longer has.
 */
export function readRecent(storage: Pick<Storage, "getItem"> | undefined, key: string = RECENT_KEY, spaces?: ReadonlySet<string>): readonly RecentQuery[] {
  try {
    const raw = storage?.getItem(key)
    if (raw === null || raw === undefined) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item: unknown) => {
      if (typeof item !== "object" || item === null) return []
      const { mode, query, spaceIds, at } = item as Record<string, unknown>
      if (!MODES.includes(mode as Mode) || typeof query !== "string" || typeof at !== "string") return []
      const ids = Array.isArray(spaceIds) ? spaceIds.filter((id): id is string => typeof id === "string" && (spaces === undefined || spaces.has(id))) : []
      return [{ mode: mode as Mode, query, spaceIds: ids, at }]
    }).slice(0, RECENT_MAX)
  } catch {
    return []
  }
}

export function rememberRecent(storage: Pick<Storage, "getItem" | "setItem"> | undefined, entry: RecentQuery, key: string = RECENT_KEY): readonly RecentQuery[] {
  const same = (item: RecentQuery): boolean => item.mode === entry.mode && item.query === entry.query && item.spaceIds.join(",") === entry.spaceIds.join(",")
  const next = [entry, ...readRecent(storage, key).filter((item) => !same(item))].slice(0, RECENT_MAX)
  try {
    storage?.setItem(key, JSON.stringify(next))
  } catch {
    // Storage that is full or unavailable (private mode, quota) does not stop the page.
  }
  return next
}

/** 流式回答的事件：`event:` 名和 `data:` 的 JSON。按行切，跨块的半行留到下一块。 */
export function createSseReader(onEvent: (event: string, data: unknown) => void): { push(chunk: string): void; end(): void } {
  let buffer = ""
  let event = "message"
  let data: string[] = []
  const dispatch = (): void => {
    if (data.length > 0) {
      const text = data.join("\n")
      let parsed: unknown = text
      try {
        parsed = JSON.parse(text)
      } catch {
        // 不是 JSON 的就原样交出去。
      }
      onEvent(event, parsed)
    }
    event = "message"
    data = []
  }
  const line = (raw: string): void => {
    const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (text === "") { dispatch(); return }
    if (text.startsWith(":")) return
    const colon = text.indexOf(":")
    const field = colon < 0 ? text : text.slice(0, colon)
    const value = colon < 0 ? "" : text.slice(colon + 1).replace(/^ /u, "")
    if (field === "event") event = value
    else if (field === "data") data.push(value)
  }
  return {
    push(chunk) {
      buffer += chunk
      let at = buffer.indexOf("\n")
      while (at >= 0) {
        line(buffer.slice(0, at))
        buffer = buffer.slice(at + 1)
        at = buffer.indexOf("\n")
      }
    },
    end() {
      if (buffer !== "") line(buffer)
      buffer = ""
      dispatch()
    },
  }
}
