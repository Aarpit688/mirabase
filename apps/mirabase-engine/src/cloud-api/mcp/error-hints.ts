import { mcpSessionClient } from "../../request-logs/client.js"
import {
  gettingStartedHint, guideLink, makeHint, mcpHostOf, missingCapabilitySteps, readOnlySteps, sayFor, SPEND_CAP_SAY_ZH,
  type AgentGuideEdition, type Hint, type McpHost, type Say, type TryNeeds,
} from "./agent-guide.js"

/**
 * The hint a failed tool result carries, decided on the server from the real error code, so the agent relays one
 * sentence instead of working out what a code means. A code with no hint here keeps the plain text it always had.
 */
export type HintEnv = { readonly guide?: AgentGuideEdition | undefined; readonly host?: McpHost | undefined }

/** The host of the MCP client of this request, from the session id issued at `initialize`. */
export function hostOfRequest(source: Request | undefined): McpHost {
  return mcpHostOf(mcpSessionClient(source?.headers.get("mcp-session-id"))?.name)
}

/** The fields of an error envelope the hints read. */
export type HintedError = {
  readonly code: string
  readonly message: string
  readonly retryable?: boolean
  readonly cap?: unknown
  readonly retry_after_seconds?: unknown
}

type SpendCap = keyof typeof SPEND_CAP_SAY_ZH

const SPEND_CAP_OF_CODE: Readonly<Record<string, SpendCap>> = {
  balance_insufficient: "balance", budget_exceeded: "budget", key_token_limit_reached: "key_limit",
}

const MAX_RETRY_SECONDS = 3600

function spendCapOf(error: HintedError): SpendCap | undefined {
  const named = typeof error.cap === "string" && error.cap in SPEND_CAP_SAY_ZH ? error.cap as SpendCap : undefined
  return named ?? SPEND_CAP_OF_CODE[error.code]
}

export function errorHint(error: HintedError, env: HintEnv): Hint | undefined {
  const cap = spendCapOf(error)
  if (cap !== undefined && error.code in SPEND_CAP_OF_CODE) {
    // The English sentence is the server's own message, which names the cap that applies. The link is the page that
    // fixes it, in an edition that has one; there is no retry, because waiting does not lift a cap on its own.
    const link = guideLink(env.guide, cap === "key_limit" ? "keys" : "billing")
    return makeHint("spend_cap", {
      say: { en: error.message, zh: SPEND_CAP_SAY_ZH[cap] }, ...(link === undefined ? {} : { link }), data: { code: error.code, cap },
    })
  }
  if (error.code === "rate_limited") {
    const given = typeof error.retry_after_seconds === "number" ? Math.ceil(error.retry_after_seconds) : 1
    const seconds = Math.min(MAX_RETRY_SECONDS, Math.max(1, given))
    return makeHint("rate_limited", { values: { seconds }, retry: { after_seconds: seconds } })
  }
  if (error.code === "answer_not_configured") return makeHint("answer_not_configured")
  return undefined
}

/** Why an OAuth connection that holds the write scope still cannot write (`writes_blocked` of the grant). */
export type WritesBlocked = "connection_read_only" | "account_writes_disabled"

const CONNECTION_READ_ONLY_STEPS: Say = {
  en: "In the Mirabase console, open Agents, choose this connection and set it to Read and write.",
  zh: "请在 Mirabase 控制台的「Agent」页选中这个连接，改为「读取和写入」。",
}
const ACCOUNT_WRITES_DISABLED_STEPS: Say = {
  en: "An Owner or Admin can turn on Allow writes over MCP in the Mirabase console: open Agents, choose an agent that signed in, then Credential.",
  zh: "请账户的所有者或管理员在 Mirabase 控制台的「Agent」页选中一个通过登录连接的 Agent，在「凭证」里打开「允许通过 MCP 写入」。",
}

/**
 * Writes are blocked for a connection that was granted `mcp:write`: reconnecting does not help. The connection's own switch
 * is turned on in the console (Agents); the account's switch only by an Owner or Admin.
 */
export function writesBlockedHint(reason: WritesBlocked, env: HintEnv): Hint {
  const link = guideLink(env.guide, "connections")
  const connection = reason === "connection_read_only"
  const steps = connection ? CONNECTION_READ_ONLY_STEPS : ACCOUNT_WRITES_DISABLED_STEPS
  const code = connection ? "read_only" : "writes_disabled"
  const base = sayFor(code, { steps: "{steps}" })
  return makeHint(code, {
    say: { en: base.en.replace("{steps}", steps.en), zh: base.zh.replace("{steps}", steps.zh) },
    ...(link === undefined ? {} : { link }), data: { reason },
  })
}

/**
 * The connection cannot write: a viewer key, or an OAuth connection that was not granted write access. The steps are
 * numbered and specific to the host; an edition without a console names the page by its label. A grant whose writes are
 * blocked has its own hint (`writesBlockedHint`), which is where `blocked` leads.
 */
export function readOnlyHint(env: HintEnv, blocked?: WritesBlocked): Hint {
  if (blocked !== undefined) return writesBlockedHint(blocked, env)
  const steps = readOnlySteps(env.host ?? "unknown", env.guide)
  const base = sayFor("read_only", { steps: "{steps}" })
  const link = guideLink(env.guide, env.host === "terminal" ? "keys" : "connections")
  return makeHint("read_only", {
    say: { en: base.en.replace("{steps}", steps.en), zh: base.zh.replace("{steps}", steps.zh) },
    ...(link === undefined ? {} : { link }),
  })
}

/** The connection lacks a capability that is not plain write access (memory confirmation, answers). */
export function missingCapabilityHint(scope: string, env: HintEnv): Hint {
  const steps = missingCapabilitySteps(env.host ?? "unknown", env.guide)
  const base = sayFor("missing_capability", { scope, steps: "{steps}" })
  const link = guideLink(env.guide, "connections")
  return makeHint("missing_capability", {
    say: { en: base.en.replace("{steps}", steps.en), zh: base.zh.replace("{steps}", steps.zh) },
    ...(link === undefined ? {} : { link }), data: { scope },
  })
}

/**
 * The `getting_started` hint of a connection that can write, and for one that cannot, the hint that says why not: a grant
 * whose writes are blocked names the switch to turn on (`writesBlockedHint`), any other read-only connection the steps to
 * connect again with saving allowed (`readOnlyHint`).
 */
export function gettingStartedFor(verbs: ReadonlySet<TryNeeds>, empty: boolean, env: HintEnv, canWrite: boolean, blocked?: WritesBlocked): Hint {
  if (canWrite) return gettingStartedHint(verbs, empty, env.guide)
  const hint = blocked === undefined ? readOnlyHint(env) : writesBlockedHint(blocked, env)
  return gettingStartedHint(verbs, empty, env.guide, hint.code === "writes_disabled" ? "writes_disabled" : "read_only", hint.say)
}
