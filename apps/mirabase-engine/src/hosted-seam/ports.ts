import type { Db, Queryable, Transaction } from "@mirabase/database"

import type { OperatorNotifier } from "../costs/operator-notifier.js"
import type { Engine } from "../engine.js"
import type { DeveloperApiLimits } from "../developer-api/config.js"
import type { ProviderSpendGate } from "../observability/provider-calls.js"

/**
 * The hosted seam, deep half: what the hosted service adds below the HTTP composition —
 * prepaid tokens, usage control, account closure, product analytics — reached by open code through this one registry
 * instead of importing hosted-only modules. The HTTP half (console, team, operator and billing routes and middleware)
 * is `cloud-api/hosted-extension.ts`.
 *
 * The hosted build installs the ports once, when `app.ts` is loaded; every engine entry
 * of the hosted image (`server.ts`, the app factory the hosted test setup registers) loads it before it builds an
 * engine. The open build has no hosted-only modules and installs nothing: each port then has the open behaviour, which
 * is the hosted behaviour with the feature off. A port that only exists with prepaid tokens on (`billing`) is never
 * reached without them, and turning them on in a build without the ports fails at start (`app-shell.ts`); a call that
 * still got there fails with `HostedBuildRequiredError` rather than silently not charging.
 *
 * Every port is read at call time, never at module load: modules are evaluated before `app.ts` installs the ports.
 */

/**
 * Of a version's indexed text tokens, those whose chunks reused vectors already in the account's index instead of being
 * embedded for it: from other versions of the same entry (`fromSameEntry`) or from the versions with identical bytes
 * named in `fromVersionIds`. A meter can treat that text as already indexed rather than as new.
 */
export type CarriedIndexText = {
  readonly textTokens: number
  readonly fromSameEntry: boolean
  readonly fromVersionIds: readonly string[]
}

/** What one index commit put in the index (`billing.recordIndexedText`). */
export type IndexedTextRecord = {
  readonly tenant: string
  readonly entryId: string
  readonly versionId: string
  /** The version's document text, counted with the context tokenizer (`adapters/context-tokenizer.ts`). */
  readonly textTokens: number
  /**
   * The target version of an explicit reprocess (a `reprocess_requests` row) reuses nothing and reports no carried
   * text, even when its text is unchanged: the text really is embedded again. A meter that waives reprocesses checks
   * `reprocess_requests` itself.
   */
  readonly carried: CarriedIndexText
}

/** An operator notification on its way to the email channel. */
export type OperatorEmailMessage = { readonly to: string; readonly subject: string; readonly text: string }

/** Columns a closed account's tombstone carries into the month of the account that re-registered (account closure). */
export type CarriedUsageColumn = "writes_used" | "model_tokens_used" | "model_spend_micro_usd"

/** Product analytics events of the hosted sign-up funnel. The open build records none of them. */
export const PRODUCT_EVENTS = [
  "signup_started",
  "signup_blocked",
  "signup_completed",
  "first_key_created",
  "first_request",
  "first_write",
  "first_search",
  "first_answer_succeeded",
  "first_mcp_connection",
  // Reserved for an edition that records the onboarding milestones: an AI tool saved / found something through MCP.
  "first_mcp_write",
  "first_mcp_recall",
  "client_identified",
  "onboarding_step_viewed",
  "quota_hit",
  "weekly_active",
  "daily_active",
  "weekly_retrieval",
  "knowledge_repo_connected",
  "knowledge_repo_query",
  "reviewer_account_created",
] as const
export type ProductEvent = (typeof PRODUCT_EVENTS)[number]
export type ProductEventValue = string | number | boolean
export type ProductEventProperties = Readonly<Record<string, ProductEventValue>>

export type ProductEventInput = {
  readonly tenant: string | null
  readonly event: ProductEvent
  readonly properties?: ProductEventProperties
  /** At most one row per tenant and key. */
  readonly dedupeKey?: string
}

/** A key's token limit and usage (usage control), merged into the API key view when prepaid tokens are on. */
export type KeyTokenFigures = {
  readonly token_limit?: { readonly tokens: number; readonly period: "monthly" | "total" }
  readonly token_usage: { readonly month_tokens: number; readonly total_tokens: number }
}

/**
 * Who asks to see an API key again (`POST /v2/api-keys/{id}/reveal`), for the recent sign-in check. Identifiers only:
 * the check reads whatever it keeps about sign-ins itself.
 */
export type KeyRevealRequester = {
  readonly tenantId: string
  readonly principalId: string
  /** The key the request was made with. Absent for a console session or an OIDC token. */
  readonly keyId?: string | undefined
  /** The console session the request came in on. Absent for requests made with a key or an OIDC token. */
  readonly consoleSessionId?: string | undefined
}

/** One run of the hosted billing chores on the worker's retention timer, with its operator channel bound. */
export type BillingSweepRunner = (engine: Engine, signal: AbortSignal) => Promise<void>

export type HostedPorts = {
  /**
   * The usage a re-registered account carries over from its closed predecessor this month, as an SQL expression of the
   * tenant placeholder `tenant` (account closure). Open: `0`.
   */
  readonly carriedUsageSql: (column: CarriedUsageColumn, tenant: string) => string
  readonly productEvents: {
    /** Never throws and never waits on anything outside the database. */
    readonly record: (db: Queryable, input: ProductEventInput) => Promise<void>
    readonly answerSucceeded: (
      engine: Pick<Engine, "db" | "env">, tenantId: string, input: { readonly citations: number; readonly streamed: boolean },
    ) => Promise<void>
    /**
     * Shutdown: resolves once the hosted build has let go of the events it still holds in memory. It bounds its own
     * time, never throws, and resolves at once when it holds nothing.
     */
    readonly close: () => Promise<void>
  }
  /**
   * Requests that only shrink what an account stores are exempt from prepaid-token charges and balance checks; open
   * code enters and leaves that scope through these two (the billing code reads it). Open: run as is.
   */
  readonly shrinking: {
    readonly run: <T>(tenant: string, run: () => Promise<T>) => Promise<T>
    readonly outside: <T>(run: () => T) => T
  }
  readonly retention: {
    readonly sweepProductEvents: (engine: Pick<Engine, "db" | "env">, input: { readonly signal?: AbortSignal }) => Promise<number>
    /** Console sign-in traces: used login codes, failed verifications, expired sessions. */
    readonly sweepConsoleLoginTraces: (engine: Pick<Engine, "db" | "env">, input: { readonly signal?: AbortSignal }) => Promise<number>
    readonly sweepClosedAccounts: (db: Queryable) => Promise<{ readonly tombstones: number; readonly ledgerRows: number }>
    /** The billing chores; `runner` is the worker's (with its operator channel), absent on a path that has none. */
    readonly sweepBilling: (engine: Engine, signal: AbortSignal) => Promise<void>
    readonly billingSweepRunner: (env: Readonly<Record<string, string | undefined>>, notifier: OperatorNotifier | undefined) => BillingSweepRunner
    /** MCP OAuth: expired authorization requests, codes, tokens and unused client registrations (only with `MIRABASE_MCP_OAUTH=on`). */
    readonly sweepMcpOAuth?: (engine: Pick<Engine, "db">) => Promise<number>
  }
  /** Background services of the worker process (prepaid-token alerts). `undefined` when there is nothing to run. */
  readonly startWorkerServices: (engine: Engine, env: Readonly<Record<string, string | undefined>>) => { stop(): void } | undefined
  /** `MIRABASE_EMAIL_DELIVERY=log` is honoured for operator email (the hosted build allows it only with a local console). */
  readonly operatorEmailLogDelivery: (env: Readonly<Record<string, string | undefined>>) => boolean
  /**
   * Lays an operator notification email out in the hosted service's email template and adds the HTML alternative.
   * The open build has no template: it sends the notification as plain text, as written.
   */
  readonly operatorEmail?: (message: OperatorEmailMessage) => OperatorEmailMessage & { readonly html: string }
  /**
   * Showing an API key again needs a recent sign-in: the check throws (an `EngineError`) to refuse, and resolves to
   * allow. It runs inside the reveal transaction, after the authority checks and before anything is counted or
   * decrypted. Requests made with an API key never reach it in a hosted build (`assertCredentialMayShowKeys`): it sees a
   * console session or an OIDC token. Open: absent, so no check beyond the caller's own credential.
   *
   * Optional in the type so that a hosted build that keeps no sealed copies needs none, but a hosted build with
   * `MIRABASE_API_KEY_SEAL_KEYS` set must provide it: the server entry refuses to start without it
   * (`assertHostedKeyRevealReady`), and reveal answers 503 if it is missing. The console session gate must also let
   * `POST /v2/api-keys/:key_id/reveal` through, with the same Origin check as rotation, or the console's "Show key"
   * signs the person out.
   */
  readonly keyReveal?: {
    readonly assertRecentSignIn: (q: Queryable, requester: KeyRevealRequester) => Promise<void>
  }
  /** Prepaid tokens and usage control. Only reached when `MIRABASE_DEVELOPER_BILLING=on`. */
  readonly billing: {
    readonly chargeWrites: (tx: Transaction, tenant: string, writes: number, spaceId?: string) => Promise<void>
    /**
     * Inside the write that grew the account's `storage_bytes`, before it commits: throws to refuse the growth.
     * `addedBytes` is what this write added (always positive).
     */
    readonly assertStorageGrowthCovered: (tx: Transaction, tenant: string, addedBytes: number) => Promise<void>
    readonly assertWriteBalance: (db: Queryable, tenant: string, writes: number) => Promise<void>
    /**
     * Index metering: inside the commit that puts a version's chunks in the index (the index stage, `ingest/stage-index.ts`),
     * records the text tokens it indexed and how many of them were carried over from versions already in the index.
     * A throw rolls the commit back and the job is retried. It is called for every account's index commits while
     * `MIRABASE_DEVELOPER_BILLING=on`, whatever the plan: the port decides whether the account's plan is metered.
     */
    readonly recordIndexedText: (tx: Transaction, input: IndexedTextRecord) => Promise<void>
    readonly assertKeyMayIssueKeys: (q: Queryable, tenant: string, keyId: string) => Promise<void>
    readonly carryKeyLimitOnRotation: (
      tx: Transaction, tenant: string, input: { readonly fromKeyId: string; readonly toKeyId: string; readonly actor: string },
    ) => Promise<void>
    readonly readKeyTokenFigures: (q: Queryable, tenant: string, keyIds: readonly string[]) => Promise<ReadonlyMap<string, KeyTokenFigures>>
    /**
     * The prepaid branch of `assertModelBudgetRoom`: 402 when the balance, the key's limit, the budget or a limit the
     * port reads from its `planFigures` has no room.
     */
    readonly assertModelRoom: (db: Queryable, tenantId: string, limits: Pick<DeveloperApiLimits, "planFigures">) => Promise<void>
    readonly createModelCallGate: (db: Db, limits: Pick<DeveloperApiLimits, "planFigures">) => ProviderSpendGate
  }
}

export class HostedBuildRequiredError extends Error {
  constructor(feature: string) {
    super(`${feature} is part of the hosted service and is not in this build`)
    this.name = "HostedBuildRequiredError"
  }
}

let installed: HostedPorts | undefined

/** The keys of `T` whose value may not be left out. */
type RequiredKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? never : K }[keyof T]

/**
 * Every port a hosted build must provide: a function, or a group of functions. Optional ports (`operatorEmail`,
 * `retention.sweepMcpOAuth`, `keyReveal`) are not listed. The type makes the list exhaustive: a new required port that is not added
 * here does not compile.
 */
type HostedPortChecklist = {
  readonly [K in RequiredKeys<HostedPorts>]: HostedPorts[K] extends (...args: never[]) => unknown
    ? true
    : { readonly [M in RequiredKeys<HostedPorts[K]>]: true }
}

const HOSTED_PORT_CHECKLIST: HostedPortChecklist = {
  carriedUsageSql: true,
  productEvents: { record: true, answerSucceeded: true, close: true },
  shrinking: { run: true, outside: true },
  retention: {
    sweepProductEvents: true,
    sweepConsoleLoginTraces: true,
    sweepClosedAccounts: true,
    sweepBilling: true,
    billingSweepRunner: true,
  },
  startWorkerServices: true,
  operatorEmailLogDelivery: true,
  billing: {
    chargeWrites: true,
    assertStorageGrowthCovered: true,
    assertWriteBalance: true,
    recordIndexedText: true,
    assertKeyMayIssueKeys: true,
    carryKeyLimitOnRotation: true,
    readKeyTokenFigures: true,
    assertModelRoom: true,
    createModelCallGate: true,
  },
}

function memberOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value ? Reflect.get(value, key) : undefined
}

/** The required ports (`group.member`) that `ports` does not provide as a function. Empty for a complete set. */
export function missingHostedPorts(ports: unknown): string[] {
  const missing: string[] = []
  for (const [name, members] of Object.entries(HOSTED_PORT_CHECKLIST)) {
    const port = memberOf(ports, name)
    if (members === true) {
      if (typeof port !== "function") missing.push(name)
      continue
    }
    for (const member of Object.keys(members)) {
      if (typeof memberOf(port, member) !== "function") missing.push(`${name}.${member}`)
    }
  }
  return missing
}

/**
 * The hosted build calls this once, when `app.ts` is loaded. Installing a second, different set is a wiring error, and
 * so is a set that leaves out a required port (it would otherwise surface as a silent no-op or a crash at call time).
 */
export function installHostedPorts(ports: HostedPorts): void {
  if (installed !== undefined && installed !== ports) throw new Error("hosted ports are already installed")
  const missing = missingHostedPorts(ports)
  if (missing.length > 0) throw new Error(`hosted ports are incomplete: ${missing.join(", ")} not provided`)
  installed = ports
}

/**
 * For a hosted server entry, before it starts: the hosted ports are installed
 * and complete. The open code reads most ports with optional chaining, so an entry that installed only the schema
 * edition would otherwise start and silently skip product events, the billing sweep and the worker's hosted services.
 */
export function assertHostedPortsInstalled(entry: string): HostedPorts {
  if (installed === undefined) {
    throw new Error(`${entry} is a hosted entry, but the hosted ports are not installed: it must load hosted/hosted-build.ts (installHostedBuild) before it starts`)
  }
  const missing = missingHostedPorts(installed)
  if (missing.length > 0) throw new Error(`${entry}: hosted ports are incomplete: ${missing.join(", ")} not provided`)
  return installed
}

/**
 * Swaps the installed ports for one test of a build that has them; call the returned function to put the previous ones
 * back. Unlike `installHostedPorts` it checks nothing, so a test can pass only the ports its code path reaches.
 */
export function useHostedPortsForTest(ports: HostedPorts | undefined): () => void {
  const previous = installed
  installed = ports
  return () => { installed = previous }
}

/** The hosted ports, or `undefined` in the open build. */
export function hostedPorts(): HostedPorts | undefined {
  return installed
}

/** For code that only runs with a hosted feature on: the ports, or a loud failure instead of a silent no-op. */
export function requireHostedPorts(feature: string): HostedPorts {
  if (installed === undefined) throw new HostedBuildRequiredError(feature)
  return installed
}

/** `carriedUsageSql` of the hosted build, `0` in the open build. */
export function carriedUsageSql(column: CarriedUsageColumn, tenant: string): string {
  return installed?.carriedUsageSql(column, tenant) ?? "0"
}

/** Product analytics: recorded by the hosted build, nothing in the open build. */
export async function recordProductEvent(db: Queryable, input: ProductEventInput): Promise<void> {
  await installed?.productEvents.record(db, input)
}

export async function runShrinkingRequest<T>(tenant: string, run: () => Promise<T>): Promise<T> {
  return installed === undefined ? run() : installed.shrinking.run(tenant, run)
}

export function outsideShrinking<T>(run: () => T): T {
  return installed === undefined ? run() : installed.shrinking.outside(run)
}

/**
 * For a hosted server entry, before it starts: a deployment that keeps sealed copies of API keys
 * (`MIRABASE_API_KEY_SEAL_KEYS`) has a recent sign-in check for showing them (`keyReveal`). Without one a console
 * session alone, however old, could show every key of the account.
 */
export function assertHostedKeyRevealReady(
  entry: string,
  sealRingConfigured: boolean,
  seam: ReturnType<typeof keyRevealSeam> = keyRevealSeam(),
): void {
  if (!seam.hosted || !sealRingConfigured || seam.check !== undefined) return
  throw new Error(`${entry}: MIRABASE_API_KEY_SEAL_KEYS is set, but the hosted ports provide no keyReveal check: provide one, or unset the variable`)
}

/**
 * What showing an API key again depends on in this build: whether it is the hosted build (requests made with an API key
 * then never show keys, since console sessions exist) and its recent sign-in check, if any. The open build: not hosted,
 * no check.
 */
export function keyRevealSeam(): { readonly hosted: boolean; readonly check: HostedPorts["keyReveal"] } {
  return { hosted: installed !== undefined, check: installed?.keyReveal }
}

/**
 * The recent sign-in check before an API key is shown again (`keyReveal`). The open build installs none: the credential
 * the request carries, with the authority checks of the reveal itself, is the whole check.
 */
export async function assertRecentSignInForKeyReveal(q: Queryable, requester: KeyRevealRequester): Promise<void> {
  await keyRevealSeam().check?.assertRecentSignIn(q, requester)
}
