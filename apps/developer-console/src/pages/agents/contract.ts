/**
 * What the parts of the Agents page (`pages/Agents.tsx`) give each other: a row of the list, and the props of the two
 * panels that stand in the inspector's place, "Connect agent" and "New API key". Types only: `edition/types.ts` reads
 * them too, so this file never loads a component.
 */
import type { AccessKey } from "../../access-api.ts"
import type { Agent, AgentsRead, ConnectionAccess } from "../../agents-model.ts"
import type { Api, McpConnection, McpSettings, Session, Space } from "../../api.ts"
import type { AgentKeyRequest, IssuedForAgent } from "../../connect-agent.ts"
import type { PageProps } from "../../x/types.ts"
import type { ConnectStart } from "./address.ts"

/** What a credential may do and where, for one phrase: `Reads and writes Product docs /eng`. */
export type AccessPhrase = {
  /** `review`: it writes, and every write waits for a person. `none`: it is revoked or expired. */
  readonly level: "write" | "review" | "read" | "none"
  readonly spaces: "all" | readonly AccessSpace[]
  /** It may reach Spaces that were not read: `spaces` is then not the whole answer, and the phrase says so. */
  readonly unread?: true
}

export type AccessSpace = {
  readonly id: string
  /** Absent when the Space is not among those read (deleted, or not this person's to see). */
  readonly name?: string
  /** The folder its writes, and its reads, are limited to. Known where memberships are read. */
  readonly writeRoot?: string
  readonly readRoot?: string
}

/** An agent configured on this computer, as `mirabase web` found it. */
export type FoundAgent = {
  /** The client's word: `claude-code`, `cursor`. */
  readonly host: string
  readonly name: string
  readonly status: "connected" | "pending" | "manual" | "skipped" | "error"
}

/**
 * One row of the list. An agent is one row, however many Spaces it reaches and however many keys it has.
 *
 * | `kind`      | what it is                                                   | `open`  | also carries                      |
 * | ----------- | ------------------------------------------------------------ | ------- | --------------------------------- |
 * | `signin`    | an agent that signed in (an MCP connection)                  | `agent` | `connection`, `connectionAccess`  |
 * | `principal` | an agent of its own that can be managed, with its keys       | `agent` | `agent`, `keys`                   |
 * | `key`       | one API key; in the group `agent` when an agent uses it      | `key`   | `agent`, `keys` (the one key)     |
 * | `host`      | found on this computer, with nothing to open                 | none    | `found`                           |
 */
export type AgentSource = {
  /** The record's id: with `open`, the address `open=<open>:<id>`. */
  readonly id: string
  readonly open?: "agent" | "key"
  readonly kind: "signin" | "principal" | "key" | "host"
  readonly group: "agent" | "key" | "host"
  /** As given. Draw it with `rowName`, which shows the key "Agent · cursor · 2026-12-18" as "Cursor". */
  readonly name: string
  /** Another working agent has the same name: the row adds the day it connected. */
  readonly twin?: true
  /** The same person connected the same client again later. */
  readonly older?: true
  /** The client its newest request named, where the log still holds one. */
  readonly client?: { readonly label: string; readonly version?: string }
  /** The person behind it: who signed in, whose key it is, or who issued the agent's key. */
  readonly personId?: string
  /** That person's name, where it could be read; the signed-in person is `personId === session.principal_id`. */
  readonly person?: string
  readonly access: AccessPhrase
  readonly status: "active" | "revoked" | "expired"
  readonly createdAt?: string
  readonly lastSeenAt?: string
  /** When its last working key runs out. Absent when one of them never does, and for a sign-in. */
  readonly expiresAt?: string
  readonly endedAt?: string
  /** The keys as the API lists them, newest first: prefix, limits, `revealable`. Empty for a sign-in and a host. */
  readonly keys: readonly AccessKey[]
  /** For the plans of `agents-model.ts` (`disconnectPlan`, `readOnlyPlan`, `newKeyBase`). `agent.manageable` decides. */
  readonly agent?: Agent
  readonly connection?: McpConnection
  readonly connectionAccess?: ConnectionAccess
  readonly found?: FoundAgent
}

export type AgentSourcesInput = { readonly api: Api; readonly session: Session }

/** Everything the list needs, and what could not be read: the page never calls a list complete that is not. */
export type AgentSourcesRead = {
  readonly rows: readonly AgentSource[]
  readonly spaces: readonly Space[]
  /** What was read of keys, principals and members; absent for a person who may not read them. */
  readonly read?: AgentsRead
  /** The keys could not be read: the sign-ins are still listed. */
  readonly keysError?: unknown
  /** `none`: this deployment has no sign-in for agents, or it was not asked. */
  readonly signIn: "none" | "read" | "failed"
  readonly signInError?: unknown
  readonly settings?: McpSettings
  /** The rows are all there are. `false`: say that something is missing, and never "No agents or keys yet". */
  readonly complete: boolean
}

export type AgentSources = (input: AgentSourcesInput) => Promise<AgentSourcesRead>

/** Both panels: they fill the inspector's place, and the page around them stays. */
type PanelProps = PageProps & {
  /** The Space in view when the panel opened: the one it starts on. */
  readonly spaceId: string | undefined
  readonly onClose: () => void
  /** A key was created: the list is read again. The panel stays open, for it shows the key once. */
  readonly onIssued: () => void
  /** `Open agent`, once the first request arrived. The page reads its rows again, then opens the row that has it. */
  readonly onOpenAgent: (what: { readonly keyId: string } | { readonly connectionId: string }) => void
}

/** `connect=<1 | code | client>` (`edition.ConnectPanel`). */
export type ConnectPanelProps = PanelProps & {
  /** `1`: nothing chosen. `code`: "My own code". A client: its steps are open. A tile writes the choice to the address. */
  readonly start: ConnectStart
}

/** What an edition gives the shared panel on top of its props. */
export type ConnectPanelOptions = {
  /** The deployment has sign-in for agents: it is then the first choice, a key the second. */
  readonly signIn: boolean
  /** Whether this session may create keys. */
  readonly allowKey: boolean
  /** The edition's own way to issue a key for an agent. Unset: `issueAgentKey` of `connect-agent.ts`. */
  readonly issue?: (request: AgentKeyRequest) => Promise<IssuedForAgent>
}

/** `new=key`, with at most one of `replace=` and `from=key:<id>`. */
export type NewKeyProps = PanelProps & {
  /** The id of the key this one replaces: the form starts with its settings. The old key works until it is revoked. */
  readonly replace?: string | undefined
  /** The id of a key to start from, which stays as it is: "Issue restricted key", "Issue a key with other access". */
  readonly from?: string | undefined
}

/** The last step of both panels: the variable, the first call in three languages, and the line that waits for it. */
export type FirstCallProps = {
  readonly api: Api
  readonly apiUrl: string
  readonly spaceId: string | undefined
  readonly keyId: string
  /** The secret, while it is on screen. */
  readonly token?: string | undefined
  readonly onOpenAgent: PanelProps["onOpenAgent"]
}
