/**
 * Core migration `agent-coordination` (`AGENT_COORDINATION_VERSION`): what several agents writing to one Space need to
 * tell each other apart and to stop overwriting each other.
 *
 * - `principals.display_name`: a label an admin gives a principal (`POST`/`PATCH /v2/principals`), 1 to 64 characters
 *   after trimming, NULL when unset. Shown wherever the principal id is already shown to the caller: `whoami`, the
 *   principal views, the actors of `GET /v2/spaces/{id}/activity` and `actor_display_name` on change events. The length
 *   is enforced by the request schema, not by a constraint (a constraint would not be backward compatible).
 * - `collections.require_if_match_for_agents`: a Space setting (`PATCH /v2/spaces/{id}`, owner only). When TRUE, an
 *   agent principal that replaces or edits an existing file without `If-Match` gets 428 `precondition_required`
 *   (`cloud-api/agent-if-match.ts`). NULL and FALSE both mean off.
 * - `space_change_events.session_id`: the `session_id` of the write that created the version of a `create` or
 *   `update` event (the same value the version's provenance records), so `GET .../changes?session_id=` and
 *   `.../activity?session_id=` can select one agent session. Only file events (with a path) carry it, and purge clears
 *   it with the path (`change-feed/feed.ts`).
 *
 * - `api_request_logs_412_ix` and `api_request_logs_428_ix`: two partial indexes over the request log rows of 412 and
 *   428 answers, by Space and time, so the activity summary counts conflicts (`conflicts`) without scanning a tenant's
 *   whole log; the reader writes `(status = 412 OR status = 428)` so the planner can OR the two index scans (an
 *   `IN (412, 428)` list is not matched against partial indexes). Only rows of those two statuses enter them, so
 *   ordinary requests write nothing more; built concurrently. Two indexes, not one with `IN`: an index on an existing
 *   table may only have a WHERE that compares a column with one constant (`backward-compatibility.ts`).
 *
 * Backward compatible, so a rolling upgrade can run it: three nullable columns without default or constraint, and a
 * concurrent index. An older
 * engine during the rollout ignores them: it shows no display names, writes change events without a session, and does
 * not enforce the Space setting. The setting is a concurrency guard the owner opts into, not an access boundary: failing
 * open for the length of a rollout gives the last-write-wins behaviour every Space had before.
 *
 * Renumbering: as in `core-capture-size-columns.ts`.
 */
import { MEMORY_TRANSITIONS_VERSION } from "./core-memory-transitions.js"
import type { Transaction } from "../db/db-contract.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const AGENT_COORDINATION_VERSION = MEMORY_TRANSITIONS_VERSION + 1

export const REQUEST_LOG_CONFLICT_INDEXES = ["api_request_logs_412_ix", "api_request_logs_428_ix"] as const

const SCHEMA = `
ALTER TABLE principals ADD COLUMN display_name TEXT;
ALTER TABLE collections ADD COLUMN require_if_match_for_agents BOOLEAN;
ALTER TABLE space_change_events ADD COLUMN session_id TEXT;
`

const CONFLICT_412_INDEX = `
CREATE INDEX api_request_logs_412_ix ON api_request_logs (tenant, space_id, created_at) WHERE status = 412;
`

const CONFLICT_428_INDEX = `
CREATE INDEX api_request_logs_428_ix ON api_request_logs (tenant, space_id, created_at) WHERE status = 428;
`

export const AGENT_COORDINATION_SQL = SCHEMA + CONFLICT_412_INDEX + CONFLICT_428_INDEX

/** For the test drills of `testing/rollback-track-migrations.ts` only. Never run against a database that serves. */
export const AGENT_COORDINATION_ROLLBACK_SQL = `
DROP INDEX IF EXISTS api_request_logs_428_ix;
DROP INDEX IF EXISTS api_request_logs_412_ix;
ALTER TABLE IF EXISTS space_change_events DROP COLUMN IF EXISTS session_id;
ALTER TABLE IF EXISTS collections DROP COLUMN IF EXISTS require_if_match_for_agents;
ALTER TABLE IF EXISTS principals DROP COLUMN IF EXISTS display_name;
`

// Frozen by core-agent-coordination.test.ts.
export const AGENT_COORDINATION_CHECKSUM = "1fd21fb14729229183dba6a4d9837f30bdeb7e291b5df581dd667c2b22337875"

async function verifyAgentCoordination(tx: Transaction): Promise<void> {
  const row = (await tx.query<{ readonly columns: number; readonly indexes: number }>(`
    SELECT
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema = current_schema() AND is_nullable = 'YES'
          AND ((table_name = 'principals' AND column_name = 'display_name' AND data_type = 'text')
            OR (table_name = 'collections' AND column_name = 'require_if_match_for_agents' AND data_type = 'boolean')
            OR (table_name = 'space_change_events' AND column_name = 'session_id' AND data_type = 'text'))) AS columns,
      (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relname = ANY($1::text[]) AND i.indisvalid AND i.indisready) AS indexes
  `, [[...REQUEST_LOG_CONFLICT_INDEXES]])).rows[0]
  if (row?.columns !== 3 || row.indexes !== 2) throw new MigrationVerificationError(AGENT_COORDINATION_VERSION, "agent-coordination")
}

export const AGENT_COORDINATION_MIGRATION: Migration = {
  version: AGENT_COORDINATION_VERSION,
  name: "agent-coordination",
  sql: AGENT_COORDINATION_SQL,
  checksum: AGENT_COORDINATION_CHECKSUM,
  steps: [
    { kind: "transaction", sql: SCHEMA },
    { kind: "index", name: "api_request_logs_412_ix", sql: CONFLICT_412_INDEX.replace("CREATE INDEX ", "CREATE INDEX CONCURRENTLY ") },
    { kind: "index", name: "api_request_logs_428_ix", sql: CONFLICT_428_INDEX.replace("CREATE INDEX ", "CREATE INDEX CONCURRENTLY ") },
  ],
  verify: verifyAgentCoordination,
  backwardCompatible: true,
}
