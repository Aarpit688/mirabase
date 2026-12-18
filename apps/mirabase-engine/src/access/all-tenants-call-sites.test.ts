import { dirname, join } from "node:path"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { expect, test } from "vitest"

import { ALL_TENANTS_REASONS } from "@mirabase/database"

import { isTestSource, scanAllTenantsOpenings, type AllTenantsInventory } from "../testing/all-tenants-inventory.js"
import { openingsIn, stripComments } from "../testing/all-tenants-inventory.js"

/**
 * The call-site inventory of `runAcrossAllTenants` (and of all-tenants scopes written as literals) outside `hosted/`.
 * The all-tenants scope is the only opening in row-level security, and it had grown to 186
 * call sites with free-form reasons nobody read.
 *
 * Adding a call site, moving one to another file or changing its reason fails this test. Before adding a line here:
 * - if the code already knows its tenant, use `runInTenantScope` instead;
 * - pick the reason from `ALL_TENANTS_REASONS`; if none fits, that is a design question for review, not a new value.
 *
 * Files absent from the tree are skipped (the open-source export drops some of them); removing a call site only needs
 * its line here lowered or deleted. The hosted half is.
 */
const INVENTORY: AllTenantsInventory = {
  "access/auth/api-key.ts": { "identity-lookup": 2 },
  "access/auth/pg-directory.ts": { "identity-lookup": 1 },
  "cloud-api/forgotten-retention.ts": { "due-work-scan": 1, "retention-sweep": 1 },
  "cloud-api/memory-dream-landing.ts": { "due-work-scan": 1 },
  "cloud-api/operator-gate.ts": { "operator": 1 },
  "cloud-api/resources/upload-orphan-cleanup.ts": { "work-queue": 1 },
  "cloud-api/space-delete.ts": { "tenant-lifecycle": 1 },
  "cloud-api/space-publication-access.ts": { "published-space": 3 },
  "consolidation/distill-backfill.ts": { "due-work-scan": 1 },
  "consolidation/forget-requests-backfill.ts": { "due-work-scan": 1 },
  "consolidation/semantic-kernel.ts": { "due-work-scan": 1 },
  "costs/alert-dispatch.ts": { "due-work-scan": 1, "work-queue": 3, "retention-sweep": 1 },
  "costs/cost-facts.ts": { "service-telemetry": 2 },
  "costs/infra-cost-store.ts": { "service-telemetry": 1 },
  "costs/request-meter.ts": { "service-telemetry": 1, "retention-sweep": 2 },
  "db/db-lexical-guard.ts": { "operator": 2 },
  "developer-api/plans.ts": { "identity-lookup": 1 },
  "dreaming/proposals.ts": { "retention-sweep": 1 },
  "dreaming/runs-store.ts": { "work-queue": 1, "retention-sweep": 1, "due-work-scan": 1 },
  "dreaming/scheduler.ts": { "due-work-scan": 1 },
  "imports/cloud-worker.ts": { "due-work-scan": 1 },
  "ingest/reembed.ts": { "due-work-scan": 5 },
  "jobs/alarm-digest.ts": { "operator": 1 },
  "jobs/fencing.ts": { "work-queue": 1 },
  "jobs/plan-pauses.ts": { "operator": 3 },
  "jobs/queue-controls.ts": { "operator": 3, "work-queue": 2 },
  "jobs/queue-estimate.ts": { "work-queue": 1 },
  "jobs/queue-snapshot.ts": { "operator": 1 },
  "jobs/queue-view.ts": { "operator": 1 },
  "jobs/transitions.ts": { "work-queue": 1, "due-work-scan": 1 },
  "jobs/watchdog.ts": { "work-queue": 3 },
  "jobs/worker-pool.ts": { "work-queue": 1 },
  "knowledge/runs-store.ts": { "work-queue": 1, "retention-sweep": 1 },
  "knowledge/scheduler.ts": { "due-work-scan": 1 },
  "lifecycle/access-event-retention.ts": { "retention-sweep": 1 },
  "lifecycle/answer-question-log.ts": { "retention-sweep": 2 },
  "lifecycle/branch-retention.ts": { "retention-sweep": 3 },
  "lifecycle/change-event-retention.ts": { "retention-sweep": 1 },
  "lifecycle/deletion-reconcile.ts": { "due-work-scan": 1 },
  "lifecycle/history-retention.ts": { "retention-sweep": 1 },
  "lifecycle/provider-call-events.ts": { "service-telemetry": 2, "retention-sweep": 2 },
  "lifecycle/retention.ts": { "retention-sweep": 2 },
  "lifecycle/sealed-token-retention.ts": { "retention-sweep": 1 },
  "lifecycle/storage-usage.ts": { "due-work-scan": 1 },
  "memory/forgetting.ts": { "due-work-scan": 3 },
  "memory/provenance-backfill.ts": { "due-work-scan": 1 },
  "migrations/legacy-runner.ts": { "schema-migration": 2 },
  "migrations/runner.ts": { "schema-migration": 2 },
  "ops/attribute-relink.ts": { "operator": 1 },
  "ops/column-backfill.ts": { "operator": 2 },
  "ops/folders-migration-stats.ts": { "operator": 1 },
  "ops/lexical-index.ts": { "operator": 3 },
  "ops/restore-verify.ts": { "operator": 1 },
  "ops/vector-cutover.ts": { "operator": 5 },
  "processing/lineage-backfill.ts": { "due-work-scan": 1 },
  "processing/link-refetch-backlog.ts": { "due-work-scan": 1 },
  "processing/nrc-backfill.ts": { "due-work-scan": 1, "operator": 1 },
  "processing/outline-backfill.ts": { "due-work-scan": 1 },
  "processing/retrieval-index-backfill.ts": { "due-work-scan": 1 },
  "processing/side-stage-backfill.ts": { "due-work-scan": 1 },
  "processing/stale-derivations.ts": { "due-work-scan": 1 },
  "processing/table-reparse.ts": { "due-work-scan": 2 },
  "recall/lexeme-rekey.ts": { "due-work-scan": 1 },
  "recall/lexeme-removals.ts": { "due-work-scan": 2 },
  "request-logs/sink.ts": { "service-telemetry": 1 },
  "request-logs/store.ts": { "retention-sweep": 1 },
  "request-logs/trace-retention.ts": { "retention-sweep": 2 },
  "requests/idempotency-sweep.ts": { "retention-sweep": 1 },
  "search-projection/pending-requeue.ts": { "due-work-scan": 1 },
  "search-projection/reconcile-all.ts": { "due-work-scan": 1 },
  "search-projection/reconcile-schedule.ts": { "due-work-scan": 5 },
  "starter/starter-redistill.ts": { "due-work-scan": 1 },
  "tenancy/provisioning.ts": { "tenant-lifecycle": 1 },
  "tenancy/tenant-deletion.ts": { "tenant-lifecycle": 1 },
  "tenancy/tenant-lifecycle.ts": { "tenant-lifecycle": 1 },
  "tree-jobs/export-store.ts": { "due-work-scan": 2 },
  "tree-jobs/store.ts": { "work-queue": 1, "retention-sweep": 1 },
  "webhooks/store.ts": { "work-queue": 1, "retention-sweep": 1 },
}

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..")

function present(inventory: AllTenantsInventory): AllTenantsInventory {
  return Object.fromEntries(Object.entries(inventory).filter(([path]) => existsSync(join(SRC, path))))
}

test("every all-tenants opening outside hosted/ is in the inventory, with its reason", () => {
  const found = scanAllTenantsOpenings(SRC, (path) => !isTestSource(path) && !path.startsWith("hosted/"))
  expect(found).toEqual(present(INVENTORY))
})

test("the inventories use only the closed set of reasons, and never the test reason", () => {
  const allowed = new Set<string>(ALL_TENANTS_REASONS.filter((reason) => reason !== "test-fixture"))
  for (const [path, counts] of Object.entries(INVENTORY)) {
    for (const reason of Object.keys(counts)) expect(allowed.has(reason), `${path}: ${reason}`).toBe(true)
  }
})

test("test code crosses tenants only with the test reason", () => {
  // This file is left out: its scanner cases are source text, not calls.
  const found = scanAllTenantsOpenings(SRC, (path) => isTestSource(path) && path !== "access/all-tenants-call-sites.test.ts")
  const other = Object.entries(found).filter(([, counts]) => Object.keys(counts).some((reason) => reason !== "test-fixture"))
  expect(other).toEqual([])
})

test("the scanner reads calls and scope literals, ignores comments and reports what it cannot read", () => {
  expect(openingsIn(`
    // runAcrossAllTenants("operator", () => x) in a comment does not count
    /* nor runAcrossAllTenants("operator") here */
    await runAcrossAllTenants("work-queue", () => db.query("SELECT 1"))
    await runAcrossAllTenants(
      "work-queue",
      async () => db.query(\`SELECT \${"}"} \${value}\`),
    )
    await runAcrossAllTenants(reason, run)
    bindDbToScope(db, {
      kind: "all",
      reason: "operator",
    })
  `)).toEqual({ "work-queue": 2, "<dynamic>": 1, operator: 1 })
  expect(openingsIn(`import { runAcrossAllTenants as across } from "@mirabase/database"`)).toEqual({ "<renamed import>": 1 })
  // Field order, `as const` and the shorthand reason do not hide a scope literal.
  expect(openingsIn(`
    bindDbToScope(db, { reason: "operator", kind: "all" })
    bindDbToScope(db, { kind: "all" as const, reason: "work-queue" })
    bindDbToScope(db, { kind: "all", reason })
    bindDbToScope(db, { reason, kind: 'all' as const })
    bindDbToScope(db, { kind: "tenant", tenant: "all" })
  `)).toEqual({ operator: 1, "work-queue": 1, "<dynamic>": 2 })
  // Taking the function as a value hides the calls made through it; importing and re-exporting it does not.
  expect(openingsIn(`
    import { bindDbToScope, runAcrossAllTenants } from "@mirabase/database"
    export { runAcrossAllTenants } from "@mirabase/database"
    const across = runAcrossAllTenants
    const { runAcrossAllTenants: other } = database
    schedule(runAcrossAllTenants, "operator")
  `)).toEqual({ "<alias>": 3 })
  expect(stripComments("a // b\nc /* d */ e 'f // g' `h ${ /* i */ j } k`")).toBe("a \nc   e 'f // g' `h ${   j } k`")
})
