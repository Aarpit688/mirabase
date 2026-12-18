/**
 * The open-source edition: the core migration track and a `SchemaBuild` that adds nothing to the general schema.
 *
 * The core track starts at the baseline (`core-baseline.ts`). Append only: a released migration never changes, and the
 * next one takes the next number. Rules: `README.md` in this directory.
 */
import { AGENT_COORDINATION_MIGRATION } from "./core-agent-coordination.js"
import { API_KEY_REVEAL_MIGRATION } from "./core-api-key-reveal.js"
import { CORE_BASELINE_MIGRATION } from "./core-baseline.js"
import { BRANCH_NODE_OCCURRED_AT_MIGRATION } from "./core-branch-node-occurred-at.js"
import { CAPTURE_SIZE_COLUMNS_MIGRATION } from "./core-capture-size-columns.js"
import { CHANGE_EVENT_WRITER_MIGRATION } from "./core-change-event-writer.js"
import { CUE_JOB_STAGE_MIGRATION } from "./core-cue-job-stage.js"
import { ERROR_CODE_COLUMNS_MIGRATION } from "./core-error-code-columns.js"
import { EXTRACTION_SETTINGS_MIGRATION } from "./core-extraction-settings.js"
import { FACT_LIFECYCLE_COLUMNS_MIGRATION } from "./core-fact-lifecycle-columns.js"
import { HISTORY_RETENTION_MIGRATION } from "./core-history-retention.js"
import { JOB_RUN_RETENTION_MIGRATION } from "./core-job-run-retention.js"
import { KNOWLEDGE_ONTOLOGY_MIGRATION } from "./core-knowledge-ontology.js"
import { VERSION_WRITER_MIGRATION } from "./core-version-writer.js"
import { MEMORY_CHANGE_EVENTS_MIGRATION } from "./core-memory-change-events.js"
import { MEMORY_TRANSITIONS_MIGRATION } from "./core-memory-transitions.js"
import { MEMORY_CUE_EMBEDDINGS_MIGRATION } from "./core-memory-cue-embeddings.js"
import { PATH_NODE_ENTRY_SPACE_MIGRATION } from "./core-path-node-entry-space.js"
import { STORAGE_USAGE_DRIFT_MIGRATION } from "./core-storage-usage-drift.js"
import { X6_LINEAGE_MIGRATION } from "./core-x6-lineage.js"
import type { SchemaBuild, SchemaEdition } from "./edition.js"
import { OPEN_ACCOUNT_SQL, OPEN_PLAN_SQL } from "./schema-sql.js"
import { CORE_TRACK, type Migration } from "./types.js"

export type { SchemaBuild, SchemaEdition } from "./edition.js"

export const CORE_MIGRATIONS: readonly Migration[] = [
  CORE_BASELINE_MIGRATION,
  MEMORY_CUE_EMBEDDINGS_MIGRATION,
  CUE_JOB_STAGE_MIGRATION,
  BRANCH_NODE_OCCURRED_AT_MIGRATION,
  EXTRACTION_SETTINGS_MIGRATION,
  HISTORY_RETENTION_MIGRATION,
  JOB_RUN_RETENTION_MIGRATION,
  PATH_NODE_ENTRY_SPACE_MIGRATION,
  CAPTURE_SIZE_COLUMNS_MIGRATION,
  FACT_LIFECYCLE_COLUMNS_MIGRATION,
  ERROR_CODE_COLUMNS_MIGRATION,
  STORAGE_USAGE_DRIFT_MIGRATION,
  X6_LINEAGE_MIGRATION,
  MEMORY_TRANSITIONS_MIGRATION,
  AGENT_COORDINATION_MIGRATION,
  KNOWLEDGE_ONTOLOGY_MIGRATION,
  VERSION_WRITER_MIGRATION,
  API_KEY_REVEAL_MIGRATION,
  CHANGE_EVENT_WRITER_MIGRATION,
  MEMORY_CHANGE_EVENTS_MIGRATION,
]

/** The open-source build adds nothing to the general schema. */
export const OPEN_SCHEMA_BUILD: SchemaBuild = {
  edition: "open",
  definerRoutines: {},
  definerRoutineBodySha256: {},
  definerGuardedTables: [],
  tenantTables: [],
  tenantFreeTables: [],
  migrationOwnedTables: [],
  tenantPurge: { prepaidTables: [], prepaidRoutineTables: [], mcpOAuthTables: [] },
  accountSql: OPEN_ACCOUNT_SQL,
  planSql: OPEN_PLAN_SQL,
}

export const OPEN_EDITION: SchemaEdition = {
  build: OPEN_SCHEMA_BUILD,
  tracks: [{ track: CORE_TRACK, migrations: CORE_MIGRATIONS }],
}
