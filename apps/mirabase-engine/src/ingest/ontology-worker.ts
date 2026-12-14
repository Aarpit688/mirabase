import type { Transaction } from "@mirabase/database"

import { knowledgeOntologyMode } from "../developer-api/knowledge-ontology-config.js"
import type { Engine } from "../engine.js"
import { processableProjectDocumentSql } from "../knowledge/project-fact-source.js"
import { replaceEntryKnowledge } from "../ontology/claims-store.js"
import { EXPLICIT_MAX_CONTENT, extractEntryKnowledge } from "../ontology/extract.js"

/**
 * Run inside relate's lease-fenced transaction, or the entry update itself for changes that do not publish.
 * The entry lock serializes replacement with publication, moves and deletion. A late job must never close a newer
 * version's claims, even when the late job finds nothing.
 */
export async function refreshEntryKnowledge(
  tx: Transaction,
  engine: Engine,
  sourceVersion: { readonly tenant: string; readonly entryId: string; readonly versionId: string },
): Promise<void> {
  if (knowledgeOntologyMode(engine.env) === "off") return
  const { tenant, entryId, versionId } = sourceVersion
  // An emptied edit becomes current without publishing. Only retire facts from its predecessor.
  // A character beyond the limit lets the bounded local parser decline oversized input without extracting a prefix.
  const source = (await tx.query<{ readonly space_id: string; readonly content: string }>(
    `SELECT e.collection_id AS space_id,
            CASE WHEN v.status = 'published' THEN left(d.content, $4) ELSE '' END AS content
       FROM entries e
       JOIN versions v ON v.entry_id = e.id AND v.id = e.current_version_id
       JOIN documents d ON d.version_id = v.id
      WHERE e.tenant = $1 AND e.id = $2 AND e.current_version_id = $3
        AND e.collection_id IS NOT NULL AND ${processableProjectDocumentSql("e")}
        AND ((v.status = 'published' AND v.index_state = 'indexed') OR v.status = 'no_recallable_content')
      FOR NO KEY UPDATE OF e`,
    [tenant, entryId, versionId, EXPLICIT_MAX_CONTENT + 1],
  )).rows[0]
  if (source === undefined) return
  const input = extractEntryKnowledge({
    tenant, entryId, versionId, spaceId: source.space_id, content: source.content,
  })
  // replaceEntryKnowledge owns *all* mentions and keys of its entry. Do not replace manually populated entries or
  // another extractor's projection. Read after taking the entry lock so a concurrent refresh is already visible.
  const state = (await tx.query<{ readonly foreign_data: boolean; readonly active: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM knowledge_entities
                     WHERE tenant = $1 AND entry_id = $2 AND created_by IS DISTINCT FROM $3)
         OR EXISTS (SELECT 1 FROM knowledge_claims
                     WHERE tenant = $1 AND entry_id = $2 AND extractor ->> 'kind' IS DISTINCT FROM $4) AS foreign_data,
            EXISTS (SELECT 1 FROM knowledge_entities
                     WHERE tenant = $1 AND entry_id = $2 AND status = 'active') AS active`,
    [input.tenant, input.entryId, input.createdBy, input.extractorKind],
  )).rows[0]
  if (state === undefined || state.foreign_data || (!state.active && input.entities.length === 0)) return
  await replaceEntryKnowledge(tx, input)
}
