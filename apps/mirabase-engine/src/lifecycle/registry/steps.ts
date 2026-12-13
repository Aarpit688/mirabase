import type { StepDecl } from "./types.js"

/**
 * The named, hand-written steps of the engine's lifecycle paths. A step is what the declarations of `core-tables.ts`
 * and `derivatives.ts` name; what it claims is every action that names it (`registry.ts` `stepClaims`). Adding a
 * statement to one of these modules that writes a table not declared for the step fails `registry.test.ts`.
 *
 * Paths are relative to the engine's `src/`.
 */
export const CORE_STEPS = {
  // ---- version switch -------------------------------------------------------------------------------------------
  "version.publish": {
    modules: ["ingest/stage-publish.ts"],
    does: "Publish makes the latest version current and schedules what follows from it (summary, classification, distillation, projection).",
  },
  "version.emptiedEdit": {
    modules: ["ingest/stage-parse.ts", "ingest/stage-distill.ts", "entries/highlights.ts"],
    does: "An edit that emptied the text becomes current without a publish (`adoptEmptiedEdit`): summary cleared, memories reconciled, highlights and projection follow.",
  },
  "version.prune": {
    modules: ["ingest/stage-publish.ts", "memory/applicability-cue-embeddings.ts"],
    does: "Removes search data of versions that are neither current nor latest (`pruneSupersededVersionSearchData`).",
  },
  // ---- trash and restore ----------------------------------------------------------------------------------------
  "entry.trash": {
    modules: ["entries/entries.ts"],
    does: "Writes the tombstone, cancels the entry's processing jobs and enqueues the cleanup job (`deleteEntryInTransaction`, mode trash).",
  },
  "entry.cleanup": {
    modules: ["ingest/stage-deletion.ts"],
    does: "The cleanup job after a soft delete (`deleteDerived`): chunks, documents, embeddings, tags and classification markers go; originals stay until purge.",
  },
  "entry.suspendMemories": {
    modules: ["ingest/stage-distill.ts", "consolidation/entry-distillation.ts"],
    does: "Marks the entry's facts deleted and keeps them with their ledger row, so a restore brings them back without a model call.",
  },
  "entry.restore": {
    modules: ["entries/entries.ts"],
    does: "Clears the tombstone and reprocesses the current version; derived rows are rebuilt by the jobs.",
  },
  // ---- purge ----------------------------------------------------------------------------------------------------
  "entry.purgeRequest": {
    modules: ["entries/entries.ts"],
    does: "The request transaction of a purge: tombstone, cancelled jobs, snapshots, exports, proposals, knowledge and answer replays when the developer API is on.",
  },
  "entry.restorePath": {
    modules: ["paths/store.ts"],
    does: "A restore by id puts the path node back and consumes the tombstone that remembered it (`restoreEntryWithPath`).",
  },
  "entry.releaseObjects": {
    modules: ["lifecycle/release-objects.ts"],
    does: "After the relational purge, deletes original bytes no other row names (`releaseEntryObjects`; `entries/origin-references.ts`).",
  },
  "entry.purgeRelational": {
    modules: ["lifecycle/purge-relational.ts", "memory/transitions.ts"],
    does: "The relational purge (`completeRelationalPurge`): entry-scoped rows deleted, side tables scrubbed, the tombstone scrubbed; facts split by their quotes; the earlier wordings of its facts dropped (`dropEntryTransitions`).",
  },
  "entry.purgeProvenance": {
    modules: ["memory/provenance.ts"],
    does: "Drops memory provenance and relations of the erased facts and of the entry.",
  },
  "entry.purgeCueEmbeddings": {
    modules: ["memory/applicability-cue-embeddings.ts"],
    does: "Deletes the applicability cue embeddings of the entry's versions.",
  },
  "entry.purgeSuppressions": {
    modules: ["consolidation/fact-suppressions.ts"],
    does: "Erases the fact suppressions that name the entry.",
  },
  "entry.purgeAccountMemory": {
    modules: ["memory-store/deletion.ts"],
    does: "Retires the account memories whose record is the purged entry (`retireAccountMemoryForEntry`).",
  },
  "entry.purgePaths": {
    modules: ["paths/store.ts"],
    does: "Removes the entry's path nodes and the directory tombstones left without files (`erasePathsOfEntry`).",
  },
  "entry.purgeSnapshots": {
    modules: ["snapshots/store.ts"],
    does: "Removes the entry from every snapshot's file list (`eraseSnapshotFilesOfEntry`).",
  },
  "entry.purgeTreeJobs": {
    modules: ["tree-jobs/store.ts", "tree-jobs/export-store.ts"],
    does: "Erases merge conflicts naming the entry and invalidates exports of its Space.",
  },
  "entry.purgeDreamProposals": {
    modules: ["dreaming/proposals.ts"],
    does: "Deletes dream proposals whose sources include the entry (developer API only).",
  },
  "entry.purgeKnowledge": {
    modules: ["lifecycle/knowledge-erase.ts"],
    does: "Deletes topic members of the entry and clears topic text generated from it (developer API only).",
  },
  "entry.purgeAnswerReplays": {
    modules: ["requests/idempotency.ts"],
    does: "Forgets stored answer replays of the tenant, which may quote the entry.",
  },
  "entry.purgeFreshText": {
    modules: ["fresh-text/buffer.ts"],
    does: "Deletes the fresh-text buffer of the entry.",
  },
  "entry.purgeChangePaths": {
    modules: ["change-feed/feed.ts"],
    does: "Sets `path` of the entry's change events to NULL; the events stay because the sequence must not have holes.",
  },
  "entry.purgeBranches": {
    modules: ["branches/erase.ts"],
    does: "Removes branch nodes, checkpoint nodes and objects whose bytes are the entry's (`eraseEntryFromBranches`).",
  },
  // ---- forget ---------------------------------------------------------------------------------------------------
  "fact.forget": {
    modules: ["cloud-api/memory-governance.ts", "memory/observations.ts"],
    does: "Forgetting through the API (`eraseFacts`): facts, their observations and task states, provenance, relink.",
  },
  "fact.retireAccountMemory": {
    modules: ["memory-store/deletion.ts", "memory/observations.ts"],
    does: "Forgetting an account memory (`retireRows`): the item is scrubbed, its candidate, facts and observations deleted.",
  },
  "fact.eraseDerivatives": {
    modules: ["memory/fact-derivatives.ts"],
    does: "Rows keyed by deleted facts that no foreign key reaches (`eraseFactDerivatives`): task states, links, dreaming marks, served counters, dormancy vetoes; scrubs the digests on dreaming actions. Called by the relational purge (open API line), `eraseFacts` and account-memory retirement.",
  },
  "fact.eraseKnowledge": {
    modules: ["lifecycle/knowledge-erase.ts"],
    does: "Deletes fact members of topics and clears topic text generated from the facts (`eraseKnowledgeOfFacts`).",
  },
  "fact.eraseProposals": {
    modules: ["dreaming/proposals.ts"],
    does: "Deletes dream proposals with an erased fact among their members.",
  },
  "fact.dropProvenance": {
    modules: ["memory/provenance.ts"],
    does: "Drops provenance and relations of the erased facts (`dropMemoryProvenance`).",
  },
  // ---- Space move -----------------------------------------------------------------------------------------------
  "entry.spaceMove": {
    modules: ["entries/entry-space-move.ts", "organization/organization.ts", "ingest/stage-classify.ts", "ingest/stage-distill.ts", "ontology/claims-store.ts"],
    does: "Moves an entry to another Space: organization bindings cleared, classification reset, memories retired and distilled again, projection refreshed, typed knowledge moved with it (`moveOntologyRows`).",
  },
  "space.relocate": {
    modules: ["spaces/space-lifecycle.ts", "ontology/claims-store.ts"],
    does: "App line: moves the whole content of a Space to another one (`relocate`), typed knowledge included (`moveOntologyRows`).",
  },
  // ---- Space delete ---------------------------------------------------------------------------------------------
  "space.deleteV2": {
    modules: ["cloud-api/space-delete.ts", "branches/store.ts", "snapshots/store.ts", "webhooks/store.ts", "cloud-api/usage-counters.ts", "requests/idempotency.ts"],
    does: "`DELETE /v2/spaces/{id}` and the removal of an unreachable Space: marks it deleted, abandons branches, deletes snapshots, webhooks, non-owner members and storage usage, then purges the first batch of entries.",
  },
  "space.sweepDeleted": {
    modules: ["cloud-api/space-delete.ts", "paths/store.ts"],
    does: "Purges the remaining entries of deleted Spaces batch by batch, then removes their path rows (`sweepDeletedSpaces`).",
    sweep: "sweepDeletedSpaces",
  },
  // ---- tenant delete --------------------------------------------------------------------------------------------
  "tenant.ledgerAhead": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "Deletes request-driven ledgers in short batches before the atomic purge (`purgeTenantLedgerBatch`).",
  },
  "tenant.joinedDeletes": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "The first phase of `purgeTenantRelationalRows`: per-entry meta keys, rows without a tenant column reached through their parent, publications.",
  },
  "tenant.ordered": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "Deletes the tables whose order matters (restrictive foreign keys, a restrictive policy), in the hand-written legacy order (an order generated from the registry is planned, not built: review 1211 X1 S6).",
  },
  "tenant.catalogSweep": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "Deletes every remaining table with a tenant column found in the live catalog, except the deliberate phase state.",
  },
  "tenant.externalCleanup": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "Drains the staged external locators (objects, L0 files, projections) and then the two cleanup queues (`finalizeTenantExternalCleanup`).",
  },
  "tenant.receiptsLast": {
    modules: ["tenancy/tenant-deletion.ts"],
    does: "Deletes the tenant's lifecycle receipts last; the lifecycle state row stays as the record that the tenant is gone.",
  },
  // ---- retention ------------------------------------------------------------------------------------------------
  "retention.accessEvents": { modules: ["lifecycle/access-event-retention.ts"], does: "Audit events after 365 days (developer API).", sweep: "sweepExpiredAccessEvents" },
  "retention.requestLogs": { modules: ["request-logs/store.ts"], does: "Request logs after their retention.", sweep: "sweepExpiredRequestLogs" },
  "retention.traceQueries": { modules: ["request-logs/trace-retention.ts"], does: "Clears the query text of search traces as long as the request log is kept.", sweep: "sweepExpiredTraceQueries" },
  "retention.jobRuns": { modules: ["lifecycle/history-retention.ts"], does: "Job run history after `MIRABASE_HISTORY_RETENTION_DAYS`.", sweep: "sweepExpiredJobRuns" },
  "retention.recallTraces": { modules: ["lifecycle/history-retention.ts"], does: "Retrieval traces after `MIRABASE_HISTORY_RETENTION_DAYS` (developer API).", sweep: "sweepExpiredRecallTraces" },
  "retention.changeEvents": { modules: ["lifecycle/change-event-retention.ts"], does: "Change events after 90 days.", sweep: "sweepExpiredChangeEvents" },
  "retention.branches": { modules: ["lifecycle/branch-retention.ts"], does: "Abandoned and merged branches after their reclaim period, and released branch bytes.", sweep: "sweepExpiredBranches" },
  "retention.treeJobs": { modules: ["tree-jobs/store.ts", "tree-jobs/export-store.ts"], does: "Finished subtree jobs after 7 days; export artifacts first.", sweep: "sweepFinishedTreeJobs" },
  "retention.webhookDeliveries": { modules: ["webhooks/store.ts"], does: "Webhook deliveries after 30 days.", sweep: "sweepWebhookDeliveries" },
  "retention.dreaming": { modules: ["dreaming/index.ts", "dreaming/runs-store.ts"], does: "Dream runs after 90 days (their actions and proposals cascade) and dangling marks, served counts, links and dormant vetoes.", sweep: "sweepDreamingRetention" },
  "retention.knowledge": { modules: ["knowledge/index.ts", "knowledge/runs-store.ts"], does: "Knowledge runs and topic snapshots after the undo window.", sweep: "knowledgeWorkerOptions" },
  "retention.providerCalls": { modules: ["lifecycle/provider-call-events.ts"], does: "Provider call ledger after its retention.", sweep: "sweepExpiredProviderCallEvents" },
  "retention.answerQuestions": { modules: ["lifecycle/answer-question-log.ts"], does: "The question log after its retention.", sweep: "sweepExpiredAnswerQuestions" },
  "retention.requestUsage": { modules: ["costs/request-meter.ts"], does: "Hourly request counts after their retention.", sweep: "sweepExpiredRequestUsage" },
  "retention.costAlerts": { modules: ["costs/alert-dispatch.ts"], does: "Operator cost alert records.", sweep: "sweepExpiredCostAlerts" },
  "retention.idempotency": { modules: ["requests/idempotency-sweep.ts"], does: "Expired idempotency ledger rows.", sweep: "sweepExpiredIdempotencyForWorker" },
  "retention.tiers": { modules: ["lifecycle/retention.ts", "authority/footprint-store.ts"], does: "Expired footprints, and purges of memory- and footprint-tier entries past their age (`enforceRetention`).", sweep: "enforceRetention" },
} as const satisfies Readonly<Record<string, StepDecl>>

export type CoreStep = keyof typeof CORE_STEPS
