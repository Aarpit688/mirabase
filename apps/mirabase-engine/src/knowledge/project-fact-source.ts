import { entryIsTaskRecordSql } from "../paths/task-records-sql.js"
import { entryCellSql } from "../dreaming/cells.js"
import { AGENT_CONVERSATION_SOURCE_TYPE, ACCOUNT_MEMORY_SOURCE_TYPE, DOCUMENT_ATTACHMENT_SOURCE_TYPE, OWNER_NOTE_SOURCE_TYPE } from "../entries/source-types.js"

export const EXCLUDED_SOURCE_TYPES = [
  AGENT_CONVERSATION_SOURCE_TYPE, DOCUMENT_ATTACHMENT_SOURCE_TYPE, ACCOUNT_MEMORY_SOURCE_TYPE, OWNER_NOTE_SOURCE_TYPE,
  "agent_profile",
] as const

/** The source types whose facts the knowledge map lists (`knowledge-view.ts` `DOCUMENT_SOURCE_TYPES`). */
export const FACT_SOURCE_TYPES = ["file", "note", "web"] as const

/**
 * SQL shared by project documents; `alias` must be a constant from the call site. Task records (the shared
 * rule `entryIsTaskRecordSql`) are system files and never inputs; a record is excluded from distillation by definition,
 * so the `memory_exclude` test already keeps it out, and the record test stays as the rule's statement.
 */
function documentInputSql(alias: string): string {
  return `(${alias}.tier = 'knowledge'
    AND ${alias}.memory_exclude = FALSE AND ${alias}.current_version_id IS NOT NULL
    AND ${alias}.source_type <> ALL(ARRAY[${EXCLUDED_SOURCE_TYPES.map((type) => `'${type}'`).join(", ")}]::text[])
    AND (${alias}.memory_scope IS NULL OR left(${alias}.memory_scope, 6) <> 'agent:')
    AND NOT ${entryIsTaskRecordSql(alias)})`
}

export function topicInputSql(e: string): string {
  return `(${e}.deleted = FALSE AND ${e}.superseded_by IS NULL AND ${documentInputSql(e)})`
}

function projectDocumentSql(e: string): string {
  return `(${e}.memory_kind IS NULL
    AND ${e}.source_type = ANY(ARRAY[${FACT_SOURCE_TYPES.map((type) => `'${type}'`).join(", ")}]::text[])
    AND ${entryCellSql(e)} = 'project')`
}

/** Only currently visible documents may contribute to project topics. */
export function projectFactSourceSql(e: string): string {
  return `(${topicInputSql(e)} AND ${projectDocumentSql(e)})`
}

/**
 * For processing only, never reads. A restore before cleanup and a supersession release both reuse the current
 * version without publishing it again. Keep it ready while temporarily hidden, as in `entryRetiredForProcessing`.
 */
export function processableProjectDocumentSql(e: string): string {
  return `(${documentInputSql(e)} AND ${projectDocumentSql(e)}
    AND ${e}.deletion_mode IS DISTINCT FROM 'purge'
    AND (${e}.deleted = FALSE OR ${e}.deletion_status = 'cleanup_pending'))`
}
