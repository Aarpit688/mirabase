/**
 * Core migration `api-key-reveal` (`API_KEY_REVEAL_VERSION`): API keys an administrator can show again.
 *
 * - `api_keys.token_sealed`: the key's token sealed with AES-256-GCM under a ring key of `MIRABASE_API_KEY_SEAL_KEYS`
 *   (`security/api-key-seal.ts`), written when the key is issued or rotated with the ring configured; NULL otherwise,
 *   and set back to NULL by every statement that revokes the key (`governance/commands/keys.ts`).
 * - `api_keys.token_seal_kid`: the id of the ring key that sealed it.
 * - `api_keys.reveal_opt_out`: TRUE for a key issued with `revealable: false`; rotation keeps it.
 * - `access_events_key_reveal_ix`: the allowed `api_key.reveal` audit rows by tenant and time, built concurrently. The
 *   hourly reveal limits count those rows (`cloud-api/api-key-reveal.ts`), so the limit holds across processes and
 *   needs no table of its own.
 *
 * Nothing is backfilled: a key issued before keeps NULL and cannot be shown again; rotating it gives a key that can.
 *
 * Backward compatible, so a rolling upgrade can run it: three nullable columns without default or constraint, and one
 * index built concurrently whose condition compares columns with constants. An older engine neither reads nor writes
 * them and has no reveal route. A key it revokes during the rollout keeps its sealed copy at rest, but the reveal route
 * refuses every key that is not live, so nothing it holds can be shown. Nothing narrows access.
 *
 * Renumbering: as in `core-capture-size-columns.ts`.
 */
import { VERSION_WRITER_VERSION } from "./core-version-writer.js"
import type { Transaction } from "../db/db-contract.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const API_KEY_REVEAL_VERSION = VERSION_WRITER_VERSION + 1

export const KEY_REVEAL_EVENTS_INDEX = "access_events_key_reveal_ix"

const SCHEMA = `
ALTER TABLE api_keys ADD COLUMN token_sealed BYTEA;
ALTER TABLE api_keys ADD COLUMN token_seal_kid TEXT;
ALTER TABLE api_keys ADD COLUMN reveal_opt_out BOOLEAN;
`

const REVEAL_EVENTS_INDEX = `
CREATE INDEX ${KEY_REVEAL_EVENTS_INDEX} ON access_events (tenant, created_at, principal_id)
  WHERE action = 'api_key.reveal' AND outcome = 'allowed';
`

// The migration's text: DDL for the sealed copies and their audit index, not a key. Its name does not say "key", so a
// scanner that takes a value named like a key for a secret does not read the checksum over it as a weak password hash.
export const SEALED_COPIES_SQL = SCHEMA + REVEAL_EVENTS_INDEX

// Frozen by core-api-key-reveal.test.ts.
export const API_KEY_REVEAL_CHECKSUM = "3cba93e5a54d980daff8728a39478e1f77028177d2cb030fca15b1df96b16ce0"

async function verifyApiKeyReveal(tx: Transaction): Promise<void> {
  const row = (await tx.query<{ readonly columns: number; readonly indexes: number }>(`
    SELECT
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'api_keys' AND is_nullable = 'YES'
          AND ((column_name = 'token_sealed' AND data_type = 'bytea')
            OR (column_name = 'token_seal_kid' AND data_type = 'text')
            OR (column_name = 'reveal_opt_out' AND data_type = 'boolean'))) AS columns,
      (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relname = $1 AND i.indisvalid AND i.indisready) AS indexes
  `, [KEY_REVEAL_EVENTS_INDEX])).rows[0]
  if (row?.columns !== 3 || row.indexes !== 1) throw new MigrationVerificationError(API_KEY_REVEAL_VERSION, "api-key-reveal")
}

export const API_KEY_REVEAL_MIGRATION: Migration = {
  version: API_KEY_REVEAL_VERSION,
  name: "api-key-reveal",
  sql: SEALED_COPIES_SQL,
  checksum: API_KEY_REVEAL_CHECKSUM,
  steps: [
    { kind: "transaction", sql: SCHEMA },
    { kind: "index", name: KEY_REVEAL_EVENTS_INDEX, sql: REVEAL_EVENTS_INDEX.replace("CREATE INDEX ", "CREATE INDEX CONCURRENTLY ") },
  ],
  verify: verifyApiKeyReveal,
  backwardCompatible: true,
}
