/**
 * The address of the Agents page:
 *
 *   /agents?q=&kind=agent|key&space=<id>&access=write|review|read&expiring=1&view=revoked
 *          &open=agent:<id>|key:<id>&tab=overview|requests|writes|credential
 *          &connect=1|code|<client>
 *          &new=key[&replace=<key id> | &from=key:<key id>]
 *
 * `open`, `connect` and `new` fill one place, so an address carries one of them; every function here that writes one
 * removes the others. `space` is a filter of the list on this page, not the Space in view.
 */
import { AGENT_CLIENT_IDS, parseConnectClient, type ConnectClientId } from "../../connect-clients.ts"
import { queryText } from "../../routes.ts"
import { cutKeys } from "../../x/key-text.ts"
import { hrefOf, PANEL_PARAMS, readOpen, readRecord, RECORD_PARAMS, type OpenRef } from "../../x/open.ts"

export const AGENTS_PATH = "/agents"
export const AGENT_TABS = ["overview", "requests", "writes", "credential"] as const
export type AgentTab = (typeof AGENT_TABS)[number]

/** `1`: the panel with nothing chosen. `code`: "My own code". Else the client whose steps are shown. */
export type ConnectStart = "1" | "code" | Exclude<ConnectClientId, "api">

export type AgentsPlace =
  | { readonly panel: "connect"; readonly start: ConnectStart }
  | { readonly panel: "newKey"; readonly replace?: string; readonly from?: string }
  | { readonly panel: "record"; readonly ref: OpenRef }

type Patch = Readonly<Record<string, string | undefined>>
const CLEAR: Patch = Object.fromEntries([...RECORD_PARAMS, ...PANEL_PARAMS].map((name) => [name, undefined]))

/** A value of `connect=`. A client this console does not know opens the panel with nothing chosen. */
export function connectStartOf(value: string): ConnectStart {
  const client = parseConnectClient(value)
  if (value === "code" || client === "api") return "code"
  return client !== undefined && AGENT_CLIENT_IDS.includes(client) ? client as ConnectStart : "1"
}

/** What stands in the inspector's place; `undefined`: nothing. A panel goes before a record in a mixed address. */
export function placeOf(params: URLSearchParams): AgentsPlace | undefined {
  const connect = params.get("connect") ?? ""
  if (connect !== "") return { panel: "connect", start: connectStartOf(connect) }
  if (params.get("new") === "key") {
    const replace = params.get("replace") ?? ""
    if (replace !== "") return { panel: "newKey", replace }
    const from = readRecord(params.get("from"))
    return from?.kind === "key" ? { panel: "newKey", from: from.id } : { panel: "newKey" }
  }
  const ref = readOpen(params)
  return ref?.kind === "agent" || ref?.kind === "key" ? { panel: "record", ref } : undefined
}

/** For `setAddress`: each opens its panel in place of whatever is open there. */
export const connectPatch = (start: ConnectStart = "1"): Patch => ({ ...CLEAR, connect: start })
export const newKeyPatch = (start: { readonly replace: string } | { readonly from: string } | undefined = undefined): Patch => ({
  ...CLEAR, new: "key",
  ...(start === undefined ? {} : "replace" in start ? { replace: start.replace } : { from: `key:${start.from}` }),
})
export const closePlacePatch: Patch = CLEAR

function hrefWith(patch: Patch): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(patch)) if (value !== undefined) params.set(name, value)
  return `${AGENTS_PATH}${queryText(params)}`
}

/** For links from other pages. */
export const connectHref = (start: ConnectStart = "1"): string => hrefWith(connectPatch(start))
export const newKeyHref = (start?: Parameters<typeof newKeyPatch>[0]): string => hrefWith(newKeyPatch(start))
export const agentHref = (ref: { readonly kind: "agent" | "key"; readonly id: string; readonly tab?: AgentTab }): string => hrefOf(AGENTS_PATH, ref)

export type AgentFilters = {
  readonly q: string
  readonly kind?: "agent" | "key"
  readonly space?: string
  readonly access?: "write" | "review" | "read"
  /** Only what no longer works; the list leaves it out otherwise. */
  readonly revoked: boolean
  /** Only what ends within seven days (`expiresSoon`). */
  readonly expiring: boolean
}

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined => list.find((item) => item === value)

export function readAgentFilters(params: URLSearchParams): AgentFilters {
  const kind = oneOf(["agent", "key"], params.get("kind"))
  const access = oneOf(["write", "review", "read"], params.get("access"))
  const space = params.get("space") ?? ""
  return {
    q: cutKeys(params.get("q") ?? ""), revoked: params.get("view") === "revoked", expiring: params.get("expiring") === "1",
    ...(kind === undefined ? {} : { kind }), ...(access === undefined ? {} : { access }), ...(space === "" ? {} : { space }),
  }
}
