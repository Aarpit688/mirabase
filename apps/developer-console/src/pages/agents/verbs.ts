/**
 * What the verbs of an agent and of an API key do (`VERBS.agent`, `VERBS.key` in `x/registry.ts`). Read on first use by
 * `x/verb-loaders.ts`, so the list, the inspector and the palette run the same code.
 *
 * Revoking and rotating cannot be taken back: they ask first, are never held, and no letter key runs them. Showing and
 * rotating a key need a place for the secret, so they open the key's Credential tab (`do=show`, `do=rotate`), which
 * asks there. What a person may not do to a row (`AgentItem.may`) is not shown.
 */
import { createAccessApi } from "../../access-api.ts"
import { disconnectPlan, runSteps, type AgentStep, type StepFailure } from "../../agents-model.ts"
import { clientOfName, connectClient, connectGuide, connectModeOf } from "../../connect-clients.ts"
import { joinNames, sentenceGap, stringsOf, type Language, type Translate } from "../../i18n.ts"
import { copyText } from "../../x/copy.ts"
import { reasonOfError } from "../../x/errors.ts"
import { hrefOf } from "../../x/open.ts"
import type { Verb } from "../../x/registry.ts"
import type { VerbContext } from "../../x/types.ts"
import { activityHref } from "../activity/address.ts"
import { AGENTS_PATH, newKeyHref } from "./address.ts"
import type { AgentItem } from "./agents-view.ts"
import type { AgentSource } from "./contract.ts"
import { rowName } from "./sources.ts"
import { AGENTS_STRINGS } from "./strings.ts"

const text = stringsOf(AGENTS_STRINGS)

/** The command that connects this client again, where the console knows the client and it has one. */
export function connectCommand(row: Pick<AgentSource, "connection">, apiUrl: string): string | undefined {
  const client = row.connection === undefined ? undefined : clientOfName(row.connection.client.name)
  return client === undefined ? undefined : connectGuide(connectClient(client), { apiUrl, mode: connectModeOf(apiUrl) }).command
}

/** What a step of a plan was for, in words: `Remove from Docs`. */
export function stepText(step: AgentStep, row: Pick<AgentSource, "agent" | "access">, t: Translate): string {
  if (step.kind === "capabilities") return t("agentKeys.step.capabilities")
  if (step.kind === "revoke_key") return t("agentKeys.step.revokeKey", { key: row.agent?.keys.find((key) => key.id === step.key_id)?.name ?? step.key_id })
  const spaces = row.access.spaces === "all" ? [] : row.access.spaces
  const space = spaces.find((item) => item.id === step.space_id)?.name ?? step.space_id
  return t(step.kind === "member" ? "agentKeys.step.member" : "agentKeys.step.removeMember", { space })
}

/** `Some changes were not applied: Remove from Docs. Your role does not allow this action.` */
export function failureText(failures: readonly StepFailure[], row: Pick<AgentSource, "agent" | "access">, t: Translate, language: Language): string {
  const steps = joinNames(failures.map((failure) => stepText(failure.step, row, t)), language)
  const gap = sentenceGap(language)
  return `${t("agentKeys.partial")}${gap}${steps}${language === "zh" ? "。" : ". "}${reasonOfError(failures[0]?.error, t, language)}`
}

/** Takes the access of one row away. An agent with several keys is several calls: what failed is named. */
async function revokeOne(row: AgentItem, ctx: VerbContext): Promise<void> {
  if (row.kind === "signin") { await ctx.api.revokeMcpConnection(row.id); return }
  if (row.kind === "principal" && row.agent !== undefined) {
    const failures = await runSteps(createAccessApi(ctx.api), disconnectPlan(row.agent))
    if (failures.length > 0) throw new Error(failureText(failures, row, ctx.t, ctx.language))
    return
  }
  await ctx.api.revokeKey(row.id)
}

const works = (row: AgentItem): boolean => row.status === "active"

const openActivity: Verb<AgentItem> = {
  id: "openActivity", label: "verb.openActivity", many: false, foot: true,
  // The log is for the Owner and Admins; another person would open a page that refuses them.
  allowed: (caps, row) => row.open !== undefined && caps.role !== "member",
  run: async ([row], ctx) => { if (row?.open !== undefined) ctx.go(activityHref({ agent: { kind: row.open, id: row.id }, range: "all" })) },
}

const copyId: Verb<AgentItem> = {
  id: "copyId", label: "verb.copyId", many: false,
  allowed: (_caps, row) => row.open !== undefined,
  run: async ([row], ctx) => { if (row !== undefined) await copyText(row.id, "id", ctx) },
}

const revoke: Verb<AgentItem> = {
  id: "revoke", label: "verb.revokeAccess", danger: true, foot: true,
  allowed: (_caps, row) => works(row) && row.may.revoke,
  confirm: (items, ctx) => {
    const say = text(ctx.language)
    const [first] = items
    const shared = items.some((row) => row.agent?.personal === true)
    return {
      title: items.length === 1 && first !== undefined ? say("revoke.one", { name: rowName(first, ctx.language) }) : say("revoke.many", { n: items.length }),
      ...(shared ? { body: ctx.t("agentKeys.personalHint") } : {}),
      confirm: ctx.t("verb.revokeAccess"),
    }
  },
  run: async (items, ctx) => {
    const say = text(ctx.language)
    // Every row is tried: each call only takes access away, so one that fails does not keep the others working.
    const errors: unknown[] = []
    for (const row of items) {
      try { await revokeOne(row, ctx) } catch (error) { errors.push(error) }
    }
    ctx.done({ reload: true })
    if (errors.length === 0) { ctx.notify({ text: say("revoke.done") }); return }
    if (items.length === 1) throw errors[0]
    ctx.notify({ tone: "bad", text: say("revoke.part", { n: items.length - errors.length, m: items.length, reason: reasonOfError(errors[0], ctx.t, ctx.language) }) })
  },
}

/** Opens the key's Credential tab, which asks and then has the place for the secret. */
const inTab = (what: "show" | "rotate") => async ([row]: readonly AgentItem[], ctx: VerbContext): Promise<void> => {
  if (row !== undefined) ctx.go(hrefOf(AGENTS_PATH, { kind: "key", id: row.id, tab: "credential", do: what }))
}

export const AGENT_VERBS: readonly Verb<AgentItem>[] = [
  openActivity,
  {
    id: "copyConnect", label: "verb.copyConnect", many: false,
    allowed: (_caps, row) => works(row) && connectCommand(row, "https://example.test") !== undefined,
    run: async ([row], ctx) => {
      const command = row === undefined ? undefined : connectCommand(row, ctx.api.baseUrl)
      if (command !== undefined) await copyText(command, "text", ctx)
    },
  },
  copyId,
  revoke,
]

export const KEY_VERBS: readonly Verb<AgentItem>[] = [
  openActivity,
  { id: "show", label: "verb.showKey", many: false, allowed: (_caps, row) => works(row) && row.may.reissue && row.keys[0]?.revealable === true, run: inTab("show") },
  { id: "rotate", label: "verb.rotateKey", many: false, allowed: (_caps, row) => works(row) && row.may.reissue, run: inTab("rotate") },
  { id: "replace", label: "verb.replaceKey", many: false, allowed: (_caps, row) => works(row) && row.may.reissue, run: async ([row], ctx) => { if (row !== undefined) ctx.go(newKeyHref({ replace: row.id })) } },
  { id: "restrict", label: "verb.restrictKey", many: false, allowed: (_caps, row) => works(row) && row.may.reissue, run: async ([row], ctx) => { if (row !== undefined) ctx.go(newKeyHref({ from: row.id })) } },
  copyId,
  revoke,
]
