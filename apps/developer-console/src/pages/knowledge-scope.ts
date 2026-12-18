/** What the Knowledge page may read (`KnowledgeAccess`), and where requests to copy point. Shared by the page and the dossier. */
import { createContext } from "react"

import type { KnowledgeAccess } from "../knowledge-api.ts"

export type KnowledgeScope = {
  readonly access: KnowledgeAccess
  readonly baseUrl: string
  readonly spaceId: string
  /** Starts processing a failed source again (`POST /v2/entries/{id}/reprocess`); absent where the page cannot. */
  readonly reprocess?: ((entryId: string) => Promise<unknown>) | undefined
}

export const KnowledgeScopeContext = createContext<KnowledgeScope>({ access: "session", baseUrl: "", spaceId: "" })
