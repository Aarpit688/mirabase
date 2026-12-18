import { useCallback } from "react"

import { keyNames, type AgentKeyRequest, type IssuedForAgent } from "../connect-agent.ts"
import { connectModeOf } from "../connect-clients.ts"
import { localPage, localRequest, type IssuedAgentKey } from "../edition/local-transport.ts"
import type { AgentConnectProps } from "../edition/types.ts"
import { ConnectAgent } from "../modules/connect/ConnectAgent.tsx"
import { useSpaces } from "../space-store.ts"

/**
 * "Connect an agent" in the local edition (`modules/connect/ConnectAgent.tsx`). A key is made by the serving process
 * with the recipe of the MCP guide (`POST /api/agent-keys`): an Agent principal with the chosen capabilities, a member
 * of each chosen Space, and a key limited to those Spaces; when a step fails it takes back what it made. "All Spaces"
 * means every Space that exists now: an agent reaches a Space only as its member, so a Space created later is added on
 * the Connected agents page. A self-hosted engine has no sign-in, so the flow offers keys only; a console pointed at
 * Mirabase Cloud also offers OAuth, which needs no key here. Nothing is drawn when neither is possible: a self-hosted
 * engine and a key `mirabase web` holds that cannot issue keys (`allowKey` false: `localRole`).
 */
export function LocalAgentConnect({ api, allowKey, onIssued, initialClient, heading }: AgentConnectProps) {
  const { spaces, current } = useSpaces(api)
  const mode = connectModeOf(localPage.apiUrl)
  const issue = useCallback(async (request: AgentKeyRequest): Promise<IssuedForAgent> => {
    const issued = await localRequest<IssuedAgentKey>(localPage, "/api/agent-keys", request)
    return { name: request.name, token: issued.token, keyId: issued.key_id, personal: false }
  }, [])
  const loadKeyNames = useCallback(() => keyNames(api), [api])
  if (!allowKey && mode !== "cloud") return null
  return (
    <ConnectAgent
      apiUrl={localPage.apiUrl} mode={mode} signIn={mode === "cloud"} allowKey={allowKey} spaces={spaces}
      currentSpaceId={current?.id} issue={issue} loadKeyNames={loadKeyNames} onIssued={onIssued} initialClient={initialClient}
      heading={heading}
    />
  )
}
