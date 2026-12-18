import { runAcrossAllTenants } from "@mirabase/database"

import { developerApiEnabled } from "../developer-api/config.js"
import type { Engine } from "../engine.js"

const SWEEP_BATCH = 500
const SWEEP_MAX_BATCHES = 20

/**
 * Deletes the sealed copies of expired keys. Reveal already refuses an expired key; this keeps its plaintext from
 * outliving it at rest, as revocation does in its own statement. Keys whose row is locked wait for the next run, and
 * tenants that are not `active` are skipped: `api_keys` has a lifecycle fence, and touching it would roll back the
 * batch.
 */
export async function sweepExpiredSealedTokens(
  engine: Pick<Engine, "db" | "env">,
  input: { readonly signal?: AbortSignal } = {},
): Promise<number> {
  if (!developerApiEnabled(engine.env)) return 0
  let cleared = 0
  for (let batch = 0; batch < SWEEP_MAX_BATCHES; batch += 1) {
    if (input.signal?.aborted === true) break
    const done = await runAcrossAllTenants("retention-sweep", () => engine.db.transaction(async (tx) => {
      const rows = await tx.query(
        `WITH expired AS (
           SELECT key.tenant, key.id FROM api_keys AS key
            WHERE key.token_sealed IS NOT NULL AND key.expires_at <= now()
              AND NOT EXISTS (
                SELECT 1 FROM tenant_lifecycle_state AS state
                 WHERE state.tenant = key.tenant AND state.state <> 'active'
              )
            LIMIT $1
            FOR UPDATE OF key SKIP LOCKED
         )
         UPDATE api_keys AS key SET token_sealed = NULL, token_seal_kid = NULL
           FROM expired WHERE key.tenant = expired.tenant AND key.id = expired.id
         RETURNING key.id`,
        [SWEEP_BATCH],
      )
      return rows.rows.length
    }))
    cleared += done
    if (done < SWEEP_BATCH) break
  }
  return cleared
}
