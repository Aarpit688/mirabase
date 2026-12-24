/**
 * "Connect agent" in the local edition: a key is made by the serving process (`issueLocalAgentKey`). A self-hosted
 * engine has no sign-in for agents; a console pointed at Mirabase Cloud offers it, which needs nothing from this build.
 */
import { managesTeam } from "../../api.ts"
import { connectModeOf } from "../../connect-clients.ts"
import { issueLocalAgentKey, localPage } from "../../edition/local-transport.ts"
import { ConnectPanel } from "./ConnectPanel.tsx"
import type { ConnectPanelProps } from "./contract.ts"

export function LocalConnectPanel(props: ConnectPanelProps) {
  return <ConnectPanel {...props} signIn={connectModeOf(localPage.apiUrl) === "cloud"} allowKey={managesTeam(props.session)} issue={issueLocalAgentKey} />
}
