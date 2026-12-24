import type { CoreStep } from "./steps.js"
import type { HoldsKind, LifecycleAction, LifecycleEvent, TableClass, TableDecl, TableEvents, TableOwner, WorkspaceTableRule } from "./types.js"

/**
 * Every table of the core schema, once: who owns its rows, what they may hold, whether they count as content of a
 * workspace, and what each of the ten lifecycle events does to them. A downstream build declares its own tables in its
 * `SchemaBuild.tableRegistry` (the hosted build: `migrations/hosted-table-registry.ts`).
 *
 * The declarations are checked, not trusted: `registry-catalog.test.ts` reconciles them with the live catalog, every
 * `cascade` and `setNull` with `pg_constraint`; `registry.test.ts` every step with the statements of its modules, and the
 * structural lists of the engine (`DERIVED_TENANT_TABLES`, `REFERENCING_TABLES`) with the owners and tags here. Where a declaration says `keep`
 * for an event that reaches a table holding user text, the reason is the record of a decision; several of them name a
 * gap that is still open (`lifecycle/registry/README.md`).
 *
 * The workspace rules (`content` / `derived` / `baseline` / `unscoped`) and their reasons moved here unchanged from
 * Which now reads them.
 */

type Action = LifecycleAction<CoreStep>
type Decl = TableDecl<CoreStep>

const keep = (why: string): Action => ({ kind: "keep", why })
const na = (why: string): Action => ({ kind: "notApplicable", why })
const cascade = (via: string): Action => ({ kind: "cascade", via })
const del = (first: CoreStep, ...rest: CoreStep[]): Action => ({ kind: "delete", steps: [first, ...rest] })
const scrub = (columns: readonly [string, ...string[]], first: CoreStep, ...rest: CoreStep[]): Action =>
  ({ kind: "scrub", columns, steps: [first, ...rest] })
const suspend = (first: CoreStep, ...rest: CoreStep[]): Action => ({ kind: "suspend", steps: [first, ...rest] })
const rebuild = (first: CoreStep, ...rest: CoreStep[]): Action => ({ kind: "rebuild", steps: [first, ...rest] })
const reassign = (first: CoreStep, ...rest: CoreStep[]): Action => ({ kind: "reassign", steps: [first, ...rest] })
const via = (event: LifecycleEvent, first: CoreStep, ...rest: CoreStep[]): Action =>
  ({ kind: "viaEvent", event, steps: [first, ...rest] })

const content = (where?: string): WorkspaceTableRule => (where === undefined ? { kind: "content" } : { kind: "content", where })
const derived = (of: string): WorkspaceTableRule => ({ kind: "derived", of })
const baseline = (why: string): WorkspaceTableRule => ({ kind: "baseline", why })
const unscoped = (why: string): WorkspaceTableRule => ({ kind: "unscoped", why })

const TENANT: TableOwner = { kind: "tenant" }
const parent = (table: string, childKey: string, parentKey = "id"): TableOwner =>
  ({ kind: "parent", parent: table, childKey, parentKey })
const global = (why: string): TableOwner => ({ kind: "global", why })

const IN_FLIGHT = "status IN ('queued', 'running')"

// ---- recurring actions ------------------------------------------------------------------------------------------
const NOT_ENTRY = "not keyed by an entry, a version or a chunk"
const NO_FACT = na("holds no fact")
const NO_AGE = keep("no age-based removal")
const KEYED_BY_ENTRY = keep("keyed by the entry, which keeps its id in the other Space")
const SPACE_ROWS_STAY = keep("a deleted Space keeps its collections row (state 'deleted'), so rows keyed by it stay until the tenant is deleted")
const VIA_SPACE_PURGE = via("purge", "space.deleteV2", "space.sweepDeleted")
const SWEEP = del("tenant.catalogSweep")
const ORDERED = del("tenant.ordered")
const JOINED = del("tenant.joinedDeletes")
const LEDGER = del("tenant.ledgerAhead", "tenant.catalogSweep")
const VIA_FORGET_IN_PURGE = via("forget", "entry.purgeRelational")
/** Rows keyed by a fact that no foreign key reaches; every path that deletes facts erases them (`memory/fact-derivatives.ts`). */
const FACT_DERIVATIVE = del("fact.eraseDerivatives")
/** Typed knowledge (core migration `knowledge-ontology`): no extractor writes it yet; the next extraction replaces it. */
const ONTOLOGY_VERSION_SWITCH = keep("what the entry stated; replaced by the next extraction of the entry (`ontology/claims-store.ts`)")
const ONTOLOGY_HIDDEN_WITH_ENTRY = keep("hidden with the entry: every reader of entry-derived rows filters by the entry's visibility; kept for a restore")
const SUSPENDED_WITH_FACTS = keep("the entry's facts are suspended, not deleted (`entry.suspendMemories`); rows keyed by them stay for a restore")

/** Entry events that cannot reach a table without an entry key. */
const entryFree = (why = NOT_ENTRY): Pick<TableEvents<CoreStep>, "versionSwitch" | "versionPrune" | "trash" | "restore" | "purge" | "spaceMove"> => ({
  versionSwitch: na(why), versionPrune: na(why), trash: na(why), restore: na(why), purge: na(why), spaceMove: na(why),
})

/** A table with no tenant: one per installation, or rows from before anyone signed in. */
const globalEvents = (why: string, retention: Action = NO_AGE): TableEvents<CoreStep> => ({
  ...entryFree(why), forget: na(why), spaceDelete: na(why), tenantDelete: na(why), retention,
})

/** A row keyed by the tenant or a Space alone: settings, ledgers, runs. */
const accountEvents = (tenantDelete: Action, retention: Action = NO_AGE, spaceDelete: Action = SPACE_ROWS_STAY): TableEvents<CoreStep> => ({
  ...entryFree(), forget: NO_FACT, spaceDelete, tenantDelete, retention,
})

const t = (
  cls: TableClass,
  owner: TableOwner,
  holds: readonly HoldsKind[],
  workspace: WorkspaceTableRule,
  events: TableEvents<CoreStep>,
  extra: Pick<Decl, "tenantDeleteAfter" | "tenantDeleteAhead"> = {},
): Decl => ({ class: cls, owner, holds, workspace, events, ...extra })

export const CORE_TABLES = {
  // ==== entries, versions and what is derived from them ==========================================================
  entries: t("content", TENANT, ["identity", "userText", "modelText", "objectRef"], content(), {
    versionSwitch: scrub(["summary"], "version.emptiedEdit"),
    versionPrune: keep("the entry row is not version search data"),
    trash: suspend("entry.trash", "entry.cleanup"),
    restore: suspend("entry.restore"),
    purge: scrub(["title", "summary", "labels"], "entry.purgeRequest", "entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: reassign("entry.spaceMove", "space.relocate"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: ORDERED,
    retention: via("purge", "retention.tiers"),
  }),
  versions: t("content", parent("entries", "entry_id"), ["identity", "userText", "contentFingerprint", "objectRef"], unscoped("挂在 entries 下面"), {
    versionSwitch: scrub(["state"], "version.publish"),
    versionPrune: keep("versions are history; only their search data is pruned"),
    trash: keep("versions stay with the tombstone; originals are needed to restore"),
    restore: keep("the current version is processed again"),
    purge: scrub(["original_sha256", "l0_path", "message"], "entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: ORDERED,
    retention: NO_AGE,
  }),
  captures: t("derived", parent("versions", "version_id"), ["userText", "contentFingerprint", "originBytesRef", "objectRef"], unscoped("挂在 entries 下面"), {
    versionSwitch: keep("the capture of each version is its original"),
    versionPrune: keep("originals are kept for every version until purge"),
    trash: keep("originals stay until purge, a restore parses them again"),
    restore: keep("originals were kept"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  documents: t("derived", parent("versions", "version_id"), ["userText", "modelText"], unscoped("挂在 entries 下面"), {
    versionSwitch: keep("each version has its own parsed document"),
    versionPrune: keep("parsed documents are kept for diffs and as-of reads"),
    trash: del("entry.cleanup"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  chunks: t("derived", parent("entries", "entry_id"), ["userText"], unscoped("挂在 entries 下面"), {
    versionSwitch: keep("indexing writes the chunks of the new current version; those of the old one go in versionPrune"),
    versionPrune: del("version.prune"),
    trash: del("entry.cleanup"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  embeddings: t("derived", parent("chunks", "chunk_id"), ["contentFingerprint"], unscoped("挂在 entries 下面"), {
    versionSwitch: keep("follows its chunk"),
    versionPrune: cascade("embeddings_chunk_id_fkey"),
    trash: cascade("embeddings_chunk_id_fkey"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  doc_embeddings: t("derived", parent("entries", "entry_id"), ["contentFingerprint"], unscoped("挂在 entries 下面"), {
    versionSwitch: keep("indexing writes the new one; the old one goes in versionPrune"),
    versionPrune: del("version.prune"),
    trash: del("entry.cleanup"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  chunk_lexemes: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    versionSwitch: keep("follows its chunk"),
    versionPrune: cascade("chunk_lexemes_chunk_id_fkey"),
    trash: cascade("chunk_lexemes_chunk_id_fkey"),
    restore: rebuild("entry.restore"),
    purge: cascade("chunk_lexemes_chunk_id_fkey"),
    forget: NO_FACT,
    spaceMove: keep("the lexical index re-keys moved entries by its own queue (`chunk_lexeme_rekeys`)"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  chunk_lexeme_rekeys: t("queue", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a re-key queue row; it names an entry but holds nothing of it"),
    purge: keep("holds only the entry id; the lexical worker drops rows of entries without chunks"),
    forget: NO_FACT, spaceDelete: keep("holds only ids"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  chunk_lexeme_spaces: t("baseline", TENANT, ["identity"], baseline("词面索引的 Space 序号"),
    accountEvents(ORDERED), { tenantDeleteAfter: ["entries", "chunk_lexemes"] }),
  chunk_lexeme_removals: t("queue", TENANT, ["identity"], baseline("词面索引删过行的记号，清理之后撤"),
    accountEvents(ORDERED), { tenantDeleteAfter: ["entries", "chunk_lexemes"] }),
  chunk_lexeme_secret: t("global", global("the lexical index key"), [], unscoped("词面索引的密钥，全库一份（迁移 0128）"),
    globalEvents("one per installation")),
  version_embedding_handoff: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    versionSwitch: keep("handed over to the version that becomes current"),
    versionPrune: cascade("version_embedding_handoff_version_id_fkey"),
    trash: keep("expires; the watchdog removes stale handoffs"),
    restore: keep("rewritten by indexing"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  entry_fresh_text: t("derived", TENANT, ["userText"], derived("entries"), {
    versionSwitch: keep("replaced by the next write; removed once the version is published, or fails other than in indexing"),
    versionPrune: keep("not version search data"),
    trash: keep("hidden by the tombstone; removed at purge"),
    restore: keep("nothing to restore; the index covers it"),
    purge: del("entry.purgeFreshText"),
    forget: NO_FACT,
    spaceMove: keep("written before indexing; the move schedules indexing again"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  memory_cue_embeddings: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    versionSwitch: keep("cue embeddings of the new version are written by the cue stage"),
    versionPrune: del("version.prune"),
    trash: keep("not removed by the cleanup job; the tombstone hides them"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeCueEmbeddings"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  event_tags: t("derived", TENANT, ["modelText"], derived("entries"), {
    versionSwitch: rebuild("version.publish"),
    versionPrune: keep("tags belong to the entry, not to a version"),
    trash: del("entry.cleanup"),
    restore: rebuild("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: rebuild("entry.spaceMove"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  artifacts: t("derived", TENANT, ["contentFingerprint", "objectRef"], derived("entries"), {
    versionSwitch: keep("artifacts are per version and stay for lineage"),
    versionPrune: keep("lineage keeps them"),
    trash: keep("lineage keeps them until purge"),
    restore: keep("kept"),
    purge: scrub(["content_hash", "object_key"], "entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: ORDERED,
    retention: NO_AGE,
  }),
  artifact_derivations: t("derived", parent("processing_runs", "run_id"), ["contentFingerprint"], unscoped("挂在 artifacts 下面"), {
    ...entryFree("append-only lineage keyed by processing runs"),
    purge: keep("append-only lineage (trigger); a purge records invalidations instead"),
    forget: NO_FACT, spaceDelete: keep("append-only lineage"), tenantDelete: JOINED, retention: NO_AGE,
  }),
  artifact_invalidations: t("derived", parent("artifacts", "artifact_id"), ["identity"], unscoped("挂在 artifacts 下面"), {
    ...entryFree("written by a purge, keyed by artifacts"),
    purge: keep("a purge writes them: the record that derivations of the entry are invalid"),
    forget: NO_FACT, spaceDelete: keep("ids only"), tenantDelete: JOINED, retention: NO_AGE,
  }),
  processing_dependencies: t("derived", parent("artifacts", "artifact_id"), ["identity"], unscoped("加工的依赖关系，可以重建"), {
    ...entryFree("keyed by artifacts"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: JOINED, retention: NO_AGE,
  }),
  processing_runs: t("ledger", TENANT, ["identity"], baseline("加工流水"), {
    ...entryFree("a run ledger; it names an entry but holds only ids and stage names"),
    trash: scrub(["status", "error_code"], "entry.cleanup"),
    purge: keep("ids and stage names only; lineage keeps the run"),
    forget: NO_FACT, spaceDelete: keep("ids only"), tenantDelete: ORDERED, retention: NO_AGE,
  }),
  processing_cache: t("derived", TENANT, ["modelText", "contentFingerprint"], baseline("加工缓存"), {
    ...entryFree("keyed by content fingerprints"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  purge_blob_candidates: t("queue", parent("lifecycle_purges", "purge_id"), ["objectRef"], unscoped("等着回收的对象"), {
    ...entryFree("written by a purge"),
    forget: NO_FACT, spaceDelete: keep("drained by the purge that wrote it"), tenantDelete: JOINED, retention: NO_AGE,
  }),
  purged_derivation_hashes: t("ledger", parent("lifecycle_purges", "purge_id"), ["contentFingerprint"], unscoped("清除留下的指纹"), {
    ...entryFree("written by a purge so a later write of the same bytes is recognised"),
    purge: keep("a purge writes them: hashes of the purged derivations, so they are not derived again"),
    forget: NO_FACT, spaceDelete: keep("the purge record"), tenantDelete: JOINED, retention: NO_AGE,
  }),
  lifecycle_purges: t("ledger", TENANT, ["identity"], baseline("清除操作的记录"), {
    ...entryFree("the record of a purge"),
    purge: scrub(["phase"], "entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: keep("records of the Space's purges"), tenantDelete: ORDERED, retention: NO_AGE,
  }),
  reprocess_requests: t("queue", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a request row; it names an entry and holds no content"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  reprocess_jobs: t("queue", parent("jobs", "job_id"), ["identity"], unscoped("重跑任务的流水"), {
    ...entryFree("a bridge between a request and its job"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: JOINED, retention: NO_AGE,
  }),
  jobs: t("queue", TENANT, ["identity"], content(IN_FLIGHT), {
    versionSwitch: keep("the next stages are enqueued; finished jobs stay"),
    versionPrune: keep("job rows are not search data"),
    trash: suspend("entry.trash"),
    restore: keep("restore enqueues new jobs"),
    purge: scrub(["error"], "entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: keep("the move enqueues new jobs"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: ORDERED,
    retention: keep("rows stay: foreign keys and dozens of readers; only job_runs age out"),
  }),
  job_runs: t("ledger", parent("jobs", "job_id"), ["identity"], unscoped("任务的运行流水"), {
    ...entryFree("keyed by jobs"),
    forget: NO_FACT, spaceDelete: keep("run history"), tenantDelete: JOINED, retention: del("retention.jobRuns"),
  }),
  meta: t("derived", global("keys carry an entry id or a tenant marker; see `derivatives.ts`"), ["modelText", "contentFingerprint"], unscoped("全库一份"), {
    versionSwitch: keep("each derivative under `meta` declares its own events (`derivatives.ts`)"),
    versionPrune: keep("see `derivatives.ts`"),
    trash: del("entry.cleanup"),
    restore: keep("see `derivatives.ts`"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: keep("see `derivatives.ts`"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: JOINED,
    retention: NO_AGE,
  }),
  // ==== paths, folders, tags, App reading state ==================================================================
  path_nodes: t("content", TENANT, ["identity"], content(), {
    versionSwitch: na("paths name entries, not versions"),
    versionPrune: na("paths name entries, not versions"),
    trash: keep("the trash moves the node out of the tree; `path_tombstones` remember where it was"),
    restore: keep("the node comes back with the entry"),
    purge: del("entry.purgePaths"),
    forget: NO_FACT,
    spaceMove: keep("the developer API has no cross-Space move of a path node; the App move has no path nodes"),
    spaceDelete: del("space.sweepDeleted"),
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  path_tombstones: t("ledger", TENANT, ["identity"], baseline("删除留下的墓碑"), {
    versionSwitch: na("paths name entries"), versionPrune: na("paths name entries"),
    trash: keep("written by the trash: the original path"), restore: del("entry.restorePath"),
    purge: del("entry.purgePaths"), forget: NO_FACT, spaceMove: keep("developer API only, no cross-Space move"),
    spaceDelete: del("space.sweepDeleted"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  folders: t("content", TENANT, ["identity"], content(), accountEvents(ORDERED)),
  entry_folders: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a binding row"),
    purge: del("entry.purgeRelational"), spaceMove: del("entry.spaceMove"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  folder_migration_log: t("ledger", TENANT, ["identity"], baseline("文件夹迁移的流水"), {
    ...entryFree("a log row with ids"),
    purge: keep("ids only; removed with the entry row by cascade at tenant deletion"),
    forget: NO_FACT, spaceDelete: keep("ids only"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  user_tags: t("content", TENANT, ["identity", "userText"], content(), accountEvents(ORDERED)),
  entry_user_tags: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a binding row"),
    purge: del("entry.purgeRelational"), spaceMove: del("entry.spaceMove"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  structured_lists: t("content", TENANT, ["identity", "userText"], derived("entries"), accountEvents(ORDERED)),
  structured_rows: t("derived", TENANT, ["userText"], derived("entries"), {
    ...entryFree("a row of a list naming an entry"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  annotations: t("content", TENANT, ["userText"], content(), {
    ...entryFree("no engine code writes this table (App reader, evo era)"),
    purge: keep("no engine code writes this table; open gap: a purge would leave old App annotations (README)"),
    forget: NO_FACT, spaceDelete: keep("no engine writer"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  highlights: t("content", TENANT, ["userText"], content(), {
    versionSwitch: rebuild("version.emptiedEdit"),
    versionPrune: na("highlights belong to the entry"),
    trash: keep("hidden by the tombstone"),
    restore: keep("kept"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  reading_states: t("content", TENANT, ["identity"], content(), {
    ...entryFree("reading position of an entry"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  sources: t("content", TENANT, ["identity", "userText"], derived("entries"), accountEvents(ORDERED)),
  footprints: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("session footprints, a short TTL"),
    purge: keep("expires within its TTL (`retention.tiers`)"),
    forget: NO_FACT, spaceDelete: keep("expires within its TTL"), tenantDelete: SWEEP, retention: del("retention.tiers"),
  }),
  entry_delegations: t("setting", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a grant to create entries (RSS) in named Spaces; it names no entry"),
    forget: NO_FACT, spaceDelete: keep("ids only"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  tier_reviews: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("a review of an entry's tier"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  tier_review_events: t("ledger", TENANT, ["identity"], baseline("分层复核的流水"), {
    ...entryFree("events of a tier review"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  // ==== Space-level content ======================================================================================
  collections: t("baseline", TENANT, ["identity", "userText"], baseline("Space 数另外数：只能有默认的那一个"), {
    ...entryFree("the Space itself"),
    forget: NO_FACT,
    spaceMove: keep("App relocation moves entries; the Space rows stay"),
    spaceDelete: suspend("space.deleteV2"),
    tenantDelete: ORDERED,
    retention: NO_AGE,
  }),
  space_acl: t("baseline", TENANT, ["identity"], baseline("默认 Space 上他自己的那一行"),
    accountEvents(ORDERED, NO_AGE, del("space.deleteV2"))),
  branches: t("content", TENANT, ["identity"], content("state = 'active'"), {
    ...entryFree("branches are keyed by the Space; their files do not go through versions"),
    forget: NO_FACT, spaceDelete: suspend("space.deleteV2"), tenantDelete: SWEEP, retention: del("retention.branches"),
  }),
  branch_nodes: t("derived", TENANT, ["identity", "originBytesRef", "objectRef"], derived("branches"), {
    ...entryFree("branch content is not in versions"),
    purge: del("entry.purgeBranches"),
    forget: NO_FACT, spaceDelete: cascade("branch_nodes_branch_fkey"), tenantDelete: SWEEP, retention: cascade("branch_nodes_branch_fkey"),
  }),
  branch_checkpoints: t("derived", TENANT, ["identity", "userText"], derived("branches"), {
    ...entryFree("keyed by the branch"),
    forget: NO_FACT, spaceDelete: cascade("branch_checkpoints_branch_fkey"), tenantDelete: SWEEP, retention: cascade("branch_checkpoints_branch_fkey"),
  }),
  branch_checkpoint_nodes: t("derived", TENANT, ["identity", "originBytesRef", "objectRef"], derived("branches"), {
    ...entryFree("keyed by the checkpoint"),
    purge: del("entry.purgeBranches"),
    forget: NO_FACT, spaceDelete: cascade("branch_checkpoint_nodes_checkpoint_fkey"), tenantDelete: SWEEP, retention: cascade("branch_checkpoint_nodes_checkpoint_fkey"),
  }),
  branch_objects: t("derived", TENANT, ["originBytesRef", "objectRef"], derived("branches"), {
    ...entryFree("opaque bytes of a branch"),
    purge: del("entry.purgeBranches"),
    forget: NO_FACT, spaceDelete: cascade("branch_objects_branch_fkey"), tenantDelete: SWEEP, retention: cascade("branch_objects_branch_fkey"),
  }),
  branch_released_blobs: t("queue", TENANT, ["objectRef"], baseline("等着回收的对象"),
    accountEvents(SWEEP, del("retention.branches"), keep("released bytes are reclaimed by retention"))),
  space_snapshots: t("content", TENANT, ["identity"], content(), accountEvents(SWEEP, NO_AGE, del("space.deleteV2"))),
  space_snapshot_files: t("derived", TENANT, ["identity"], derived("space_snapshots"), {
    ...entryFree("a snapshot's file list"),
    purge: del("entry.purgeSnapshots"),
    forget: NO_FACT, spaceDelete: cascade("space_snapshot_files_snapshot_fkey"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  change_proposals: t("content", TENANT, ["identity", "userText"], content("status = 'open'"), {
    ...entryFree("a proposal row; its held version is a version of the entry"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  upload_ledger: t("queue", TENANT, ["identity", "objectRef"], content("status = 'pending'"), {
    ...entryFree("an upload session"),
    purge: scrub(["object_key"], "entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: keep("open uploads expire"), tenantDelete: ORDERED, retention: NO_AGE,
  }),
  host_content_blobs: t("content", TENANT, ["objectRef", "contentFingerprint"], content(), accountEvents(SWEEP)),
  host_content_blob_cleanup_outbox: t("queue", TENANT, ["objectRef"], baseline("等着回收的对象"),
    accountEvents(del("tenant.externalCleanup"))),
  space_publications: t("content", TENANT, ["identity", "userText"], content(), accountEvents(JOINED)),
  space_publication_blobs: t("derived", TENANT, ["objectRef"], derived("space_publications"), accountEvents(JOINED)),
  space_publication_operations: t("derived", TENANT, ["identity"], derived("space_publications"), accountEvents(SWEEP)),
  space_publication_snapshots: t("derived", TENANT, ["identity"], derived("space_publications"), accountEvents(JOINED)),
  space_forks: t("content", TENANT, ["identity"], content(), accountEvents(ORDERED)),
  space_relocation_operations: t("content", TENANT, ["identity"], content(), accountEvents(SWEEP)),
  space_lifecycle_receipts: t("ledger", TENANT, ["identity"], baseline("生命周期操作的回执"), accountEvents(ORDERED)),
  lifecycle_imports: t("content", TENANT, ["identity"], content(), accountEvents(SWEEP)),
  space_change_heads: t("baseline", TENANT, ["identity"], baseline("变更流水的游标"), accountEvents(SWEEP)),
  space_change_events: t("ledger", TENANT, ["identity"], baseline("变更流水"), {
    ...entryFree("an append-only feed; sequence numbers must not have holes"),
    purge: scrub(["path"], "entry.purgeChangePaths"),
    forget: NO_FACT, spaceDelete: keep("the feed stays; it ages out"), tenantDelete: SWEEP, retention: del("retention.changeEvents"),
  }),
  tree_jobs: t("queue", TENANT, ["identity", "objectRef"], content(IN_FLIGHT), {
    ...entryFree("a subtree job"),
    purge: scrub(["result"], "entry.purgeTreeJobs"),
    forget: NO_FACT, spaceDelete: keep("finished jobs age out"), tenantDelete: SWEEP, retention: del("retention.treeJobs"),
  }),
  webhooks: t("content", TENANT, ["identity"], content(), accountEvents(SWEEP, NO_AGE, del("space.deleteV2"))),
  webhook_deliveries: t("ledger", TENANT, ["identity"], baseline("投递流水，跟着 webhook"),
    accountEvents(SWEEP, del("retention.webhookDeliveries"), cascade("webhook_deliveries_webhook_fkey"))),
  api_usage_counters: t("ledger", TENANT, [], baseline("用量计数"), accountEvents(SWEEP, NO_AGE, scrub(["storage_bytes"], "space.deleteV2"))),
  // 存储对账（core 迁移 storage-usage-drift，X5）：计数和应占字节差了多少、何时、修没修，运维与补扣退款的依据。
  storage_usage_drift: t("ledger", TENANT, ["identity"], baseline("存储用量对账的记录"), accountEvents(SWEEP)),
  fact_suppressions: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("suppressions are keyed by statement fingerprints"),
    purge: del("entry.purgeSuppressions"),
    forget: keep("forgetting writes a suppression; it is how a forgotten fact stays forgotten"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  // ==== memory: facts and what is derived from them ==============================================================
  facts: t("derived", TENANT, ["userText", "modelText", "contentFingerprint"], derived("entries"), {
    versionSwitch: rebuild("version.publish", "version.emptiedEdit"),
    versionPrune: na("facts are not version search data"),
    trash: suspend("entry.suspendMemories"),
    restore: suspend("entry.restore"),
    purge: del("entry.purgeRelational"),
    forget: del("fact.forget", "fact.retireAccountMemory"),
    spaceMove: rebuild("entry.spaceMove"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: ORDERED,
    retention: NO_AGE,
  }, { tenantDeleteAfter: ["task_states", "claims", "observations"] }),
  fact_embeddings: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("keyed by the fact"),
    purge: VIA_FORGET_IN_PURGE, trash: SUSPENDED_WITH_FACTS,
    forget: cascade("fact_embeddings_fact_id_fkey"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  task_states: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("keyed by the fact"),
    purge: del("entry.purgeRelational", "fact.eraseDerivatives"), trash: SUSPENDED_WITH_FACTS,
    forget: FACT_DERIVATIVE, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  episode_relations: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("keyed by facts"),
    purge: VIA_FORGET_IN_PURGE, trash: SUSPENDED_WITH_FACTS,
    forget: cascade("episode_relations_subject_fact_id_fkey"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  episode_relation_embeddings: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("keyed by relations"),
    purge: VIA_FORGET_IN_PURGE, trash: SUSPENDED_WITH_FACTS,
    forget: cascade("episode_relation_embeddings_relation_id_fkey"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  episodes: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("an episode of an entry"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  observations: t("derived", TENANT, ["userText", "modelText"], derived("entries"), {
    ...entryFree("observations of an entry"),
    purge: del("entry.purgeRelational"),
    forget: del("fact.forget", "fact.retireAccountMemory"),
    spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }, { tenantDeleteAfter: ["claim_evidence", "entity_mentions"] }),
  claims: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("claims of facts"),
    purge: VIA_FORGET_IN_PURGE, trash: SUSPENDED_WITH_FACTS,
    forget: scrub(["state"], "fact.forget", "fact.retireAccountMemory"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }, { tenantDeleteAfter: ["claim_evidence", "claim_links"] }),
  claim_evidence: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("links claims to observations"),
    purge: VIA_FORGET_IN_PURGE,
    forget: cascade("claim_evidence_claim_id_fkey"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  claim_links: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("links between claims"),
    purge: VIA_FORGET_IN_PURGE,
    forget: del("fact.retireAccountMemory"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  canonical_entities: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("tenant-level entities, shared by entries"),
    purge: del("entry.purgeRelational"),
    forget: keep("entities without mentions are removed by the next purge of an entry"),
    spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }, { tenantDeleteAfter: ["entity_mentions", "resolution_assertions"] }),
  entity_mentions: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("keyed by observations"),
    purge: cascade("entity_mentions_observation_id_fkey"),
    forget: cascade("entity_mentions_observation_id_fkey"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  resolution_assertions: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("keyed by entities"),
    purge: cascade("resolution_assertions_subject_entity_id_fkey"),
    forget: keep("follows the entity"), spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  reflect_candidates: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("reflection candidates naming entries"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  semantic_events: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("no engine code writes this table"),
    forget: NO_FACT, spaceDelete: keep("no engine writer"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  entry_distillations: t("derived", TENANT, ["contentFingerprint", "identity"], derived("entries"), {
    versionSwitch: rebuild("version.publish", "version.emptiedEdit"),
    versionPrune: na("the ledger belongs to the entry"),
    trash: keep("kept with the suspended facts for a restore"),
    restore: keep("the facts come back by id"),
    purge: del("entry.purgeRelational"),
    forget: scrub(["fact_ids"], "fact.forget"),
    spaceMove: rebuild("entry.spaceMove"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  memory_provenance: t("derived", TENANT, ["identity", "contentFingerprint"], derived("entries"), {
    ...entryFree("provenance of facts"),
    purge: del("entry.purgeProvenance"),
    forget: del("fact.dropProvenance"),
    spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  memory_relations: t("derived", TENANT, ["identity"], baseline("记忆之间的关系，只有 id，随事实删除"), {
    ...entryFree("relations between facts"),
    purge: del("entry.purgeProvenance"),
    forget: del("fact.dropProvenance"),
    spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  memory_candidates: t("content", TENANT, ["userText"], derived("entries"), {
    ...entryFree("candidates of account memories"),
    forget: del("fact.retireAccountMemory"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: ORDERED, retention: NO_AGE,
  }, { tenantDeleteAfter: ["account_memory_items"] }),
  account_memory_items: t("content", TENANT, ["userText", "identity"], content(), {
    ...entryFree("an account memory; its record is an entry"),
    purge: scrub(["text"], "entry.purgeAccountMemory"),
    forget: scrub(["text"], "fact.retireAccountMemory"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  // ---- dreaming --------------------------------------------------------------------------------------------------
  memory_dream_settings: t("setting", TENANT, [], baseline("设置"), accountEvents(SWEEP)),
  memory_dream_runs: t("ledger", TENANT, ["identity"], content(IN_FLIGHT), accountEvents(SWEEP, del("retention.dreaming"))),
  memory_dream_actions: t("ledger", TENANT, ["identity", "contentFingerprint"], derived("memory_dream_runs"), {
    ...entryFree("actions of a run; they name entries and facts by id and digest"),
    purge: scrub(["fact_digest", "target_digest"], "fact.eraseDerivatives"),
    forget: scrub(["fact_digest", "target_digest"], "fact.eraseDerivatives"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: cascade("memory_dream_actions_run_fkey"),
  }),
  memory_dream_proposals: t("derived", TENANT, ["userText", "modelText"], derived("memory_dream_runs"), {
    ...entryFree("proposals quote statements of facts"),
    purge: del("entry.purgeDreamProposals"),
    forget: del("fact.eraseProposals"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: cascade("memory_dream_proposals_run_fkey"),
  }),
  memory_dream_vetoes: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("vetoes keyed by fact, version and content digest; forgetting removes the dormancy vetoes that name the fact"),
    purge: VIA_FORGET_IN_PURGE,
    forget: FACT_DERIVATIVE,
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: del("retention.dreaming"),
  }),
  memory_fact_marks: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("marks of facts"),
    purge: VIA_FORGET_IN_PURGE,
    forget: FACT_DERIVATIVE,
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: del("retention.dreaming"),
  }),
  memory_fact_links: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("merge links between facts"),
    purge: VIA_FORGET_IN_PURGE,
    forget: FACT_DERIVATIVE,
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: del("retention.dreaming"),
  }),
  // 记忆变化记录（core 迁移 memory-transitions，X7）：挂在条目提炼出的事实下面，外键随事实级联，purge 随条目清除。
  memory_transitions: t("derived", TENANT, ["userText", "modelText"], derived("entries"), {
    versionSwitch: keep("what the entry's facts were before; read at a moment (`memory/transitions.ts`)"),
    versionPrune: na("not version search data"),
    trash: SUSPENDED_WITH_FACTS,
    restore: keep("kept while the entry's facts were suspended"),
    purge: del("entry.purgeRelational"),
    forget: cascade("memory_transitions_fact_id_fkey"),
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: cascade("memory_transitions_fact_id_fkey"),
    retention: NO_AGE,
  }),
  // ---- typed knowledge (core migration `knowledge-ontology`; written by `ontology/claims-store.ts`) ----------------------
  knowledge_entities: t("derived", TENANT, ["userText", "identity"], derived("entries"), {
    versionSwitch: ONTOLOGY_VERSION_SWITCH,
    versionPrune: na("not version search data"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: reassign("entry.spaceMove", "space.relocate"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  knowledge_entity_names: t("derived", TENANT, ["userText"], derived("entries"), {
    ...entryFree("names of a local entity; keyed by the entity"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    purge: cascade("knowledge_entity_names_entity_fkey"),
    spaceMove: reassign("entry.spaceMove", "space.relocate"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_entity_keys: t("derived", TENANT, ["userText", "identity"], derived("entries"), {
    versionSwitch: ONTOLOGY_VERSION_SWITCH,
    versionPrune: na("not version search data"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: cascade("knowledge_entity_keys_entity_fkey"),
    forget: NO_FACT,
    spaceMove: reassign("entry.spaceMove", "space.relocate"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  knowledge_entity_mentions: t("derived", TENANT, ["userText", "identity"], derived("entries"), {
    versionSwitch: ONTOLOGY_VERSION_SWITCH,
    versionPrune: keep("a mention names the version it was read from; replaced when the entry is extracted again"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: cascade("knowledge_entity_mentions_entity_fkey"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  knowledge_entity_assertions: t("derived", TENANT, ["userText", "identity"], derived("entries"), {
    ...entryFree("the owner's same-as / different-from decision between two entities; keyed by the entities"),
    purge: cascade("knowledge_entity_assertions_subject_fkey"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_claims: t("derived", TENANT, ["userText", "modelText", "identity"], derived("entries"), {
    versionSwitch: ONTOLOGY_VERSION_SWITCH,
    versionPrune: na("not version search data"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  knowledge_claim_evidence: t("derived", TENANT, ["identity", "contentFingerprint"], derived("entries"), {
    versionSwitch: ONTOLOGY_VERSION_SWITCH,
    versionPrune: keep("evidence names the version it was read from; replaced when the entry is extracted again"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  knowledge_table_mappings: t("derived", TENANT, ["userText", "identity"], derived("entries"), {
    versionSwitch: keep("a confirmed mapping carries to a new version with the same headers; marked stale otherwise (table import, a later slice)"),
    versionPrune: na("not version search data"),
    trash: ONTOLOGY_HIDDEN_WITH_ENTRY,
    restore: keep("kept while the entry was in the trash"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: KEYED_BY_ENTRY,
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  ontology_tasks: t("queue", TENANT, ["identity"], derived("entries"), {
    versionSwitch: keep("a task names the version it extracts; a stale one finishes as superseded"),
    versionPrune: na("not version search data"),
    trash: keep("a task of a trashed entry finishes without writing (a later slice)"),
    restore: na("tasks are queued again by the next version"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT,
    spaceMove: reassign("entry.spaceMove", "space.relocate"),
    spaceDelete: VIA_SPACE_PURGE,
    tenantDelete: SWEEP,
    retention: NO_AGE,
  }),
  ontology_token_usage: t("ledger", TENANT, ["identity"], baseline("per-Space daily token counter of the ontology layer"), accountEvents(SWEEP)),
  memory_served: t("ledger", TENANT, ["identity"], baseline("记忆给出去的流水"), {
    ...entryFree("served counts of facts; not an audit record: the rows go with the fact (`access_events` is the audit trail)"),
    purge: VIA_FORGET_IN_PURGE,
    forget: FACT_DERIVATIVE,
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: del("retention.dreaming"),
  }),
  // ---- knowledge layer ---------------------------------------------------------------------------------------------
  knowledge_settings: t("setting", TENANT, [], baseline("知识层设置"), accountEvents(SWEEP)),
  knowledge_runs: t("ledger", TENANT, ["identity"], content(IN_FLIGHT), accountEvents(SWEEP, del("retention.knowledge"))),
  knowledge_topics: t("derived", TENANT, ["modelText"], derived("entries"), {
    ...entryFree("topics of a Space"),
    purge: scrub(["label", "description"], "entry.purgeKnowledge"),
    forget: scrub(["label", "description"], "fact.eraseKnowledge"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_topic_members: t("derived", TENANT, ["identity"], derived("entries"), {
    ...entryFree("file members of a topic"),
    purge: del("entry.purgeKnowledge"),
    forget: NO_FACT, spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_topic_fact_members: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("fact members of a topic"),
    purge: del("entry.purgeKnowledge"),
    forget: del("fact.eraseKnowledge"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_fact_vectors: t("derived", TENANT, ["contentFingerprint"], derived("entries"), {
    ...entryFree("statement embeddings of facts"),
    purge: VIA_FORGET_IN_PURGE,
    forget: cascade("knowledge_fact_vectors_fact_fkey"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: NO_AGE,
  }),
  knowledge_topic_snapshots: t("derived", TENANT, ["modelText"], derived("knowledge_runs"), {
    ...entryFree("topic state before a run, for undo"),
    purge: scrub(["topics"], "entry.purgeKnowledge"),
    forget: scrub(["topics"], "fact.eraseKnowledge"),
    spaceDelete: SPACE_ROWS_STAY, tenantDelete: SWEEP, retention: del("retention.knowledge"),
  }),
  // ==== imports ====================================================================================================
  import_runs: t("queue", TENANT, ["identity"], content(IN_FLIGHT), accountEvents(ORDERED)),
  import_items: t("derived", TENANT, ["identity", "userText"], derived("import_runs"), {
    ...entryFree("items of an import run"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  import_identities: t("derived", TENANT, ["identity", "contentFingerprint"], derived("import_runs"), {
    ...entryFree("import identities of entries"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  // ==== search projection ==========================================================================================
  search_projection_entries: t("derived", TENANT, ["identity"], baseline("检索投影，可以重建"), {
    ...entryFree("projection watermark of an entry"),
    purge: keep("the watermark stays so a late projection write of the purged entry is refused"),
    forget: NO_FACT, spaceDelete: keep("watermarks stay"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  search_projection_points: t("derived", TENANT, ["identity"], baseline("检索投影，可以重建"), {
    ...entryFree("projected points; their payload is outside the database"),
    purge: keep("removed by the projection worker on the outbox delete"),
    forget: NO_FACT, spaceDelete: keep("removed by the projection worker"), tenantDelete: SWEEP, retention: NO_AGE,
  }),
  search_projection_outbox: t("queue", TENANT, ["identity"], baseline("检索投影的发件箱"), {
    ...entryFree("projection outbox"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: VIA_SPACE_PURGE, tenantDelete: ORDERED, retention: NO_AGE,
  }),
  search_projection_backfill_checkpoint: t("baseline", TENANT, [], baseline("检索投影回填的进度"), accountEvents(SWEEP)),
  search_projection_drift_snapshots: t("ledger", TENANT, [], baseline("检索投影的对账快照"), accountEvents(SWEEP)),
  cutover_ledger: t("ledger", global("keyed by drift snapshots; tenant deletion removes the rows of the tenant's snapshots"), [], unscoped("切换账本，全库一份"),
    { ...globalEvents("keyed by drift snapshots"), tenantDelete: del("tenant.joinedDeletes") }),
  // ==== principals, keys and settings ==============================================================================
  principals: t("baseline", TENANT, ["identity"], baseline("主体数另外数：只能有他自己"), accountEvents(ORDERED)),
  principal_identities: t("baseline", parent("principals", "principal_id"), ["identity"], unscoped("主体的外部身份，跟着主体"), accountEvents(JOINED)),
  api_keys: t("content", TENANT, ["identity"], content("revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock_timestamp())"), accountEvents(SWEEP)),
  tenant_distill_settings: t("setting", TENANT, [], baseline("设置"), accountEvents(SWEEP)),
  answer_question_log_settings: t("setting", TENANT, [], baseline("问答流水的开关"), accountEvents(SWEEP)),
  job_queue_pauses: t("setting", TENANT, [], baseline("运营对队列的控制"), accountEvents(SWEEP)),
  tenant_lifecycle_state: t("baseline", TENANT, [], baseline("租户的生命周期状态，每个租户一行"),
    accountEvents(suspend("tenant.receiptsLast"))),
  tenant_lifecycle_receipts: t("ledger", TENANT, ["identity"], baseline("生命周期操作的回执"), accountEvents(del("tenant.receiptsLast"))),
  tenant_deletion_cleanup_outbox: t("queue", TENANT, ["objectRef"], baseline("租户删除的回收队列"), accountEvents(del("tenant.externalCleanup"))),
  // ==== ledgers =====================================================================================================
  access_events: t("ledger", TENANT, ["identity"], baseline("审计流水"), {
    ...accountEvents(LEDGER, del("retention.accessEvents"), keep("audit history stays")),
    purge: keep("audit rows name a version by id and hold no content; they age out"),
  }, { tenantDeleteAhead: true }),
  api_request_logs: t("ledger", TENANT, ["identity"], baseline("请求流水"),
    accountEvents(LEDGER, del("retention.requestLogs"), keep("request history stays")), { tenantDeleteAhead: true }),
  llm_usage_events: t("ledger", TENANT, ["identity"], baseline("模型用量流水"),
    accountEvents(LEDGER, keep("usage ledger: no age-based removal yet"), keep("usage history stays")), { tenantDeleteAhead: true }),
  provider_call_events: t("ledger", TENANT, ["identity"], baseline("供应商调用流水"),
    accountEvents(LEDGER, del("retention.providerCalls"), keep("usage history stays")), { tenantDeleteAhead: true }),
  request_usage_hourly: t("ledger", TENANT, [], baseline("按小时的请求计数（成本后台）"),
    accountEvents(LEDGER, del("retention.requestUsage")), { tenantDeleteAhead: true }),
  cloud_idempotency_ledger: t("ledger", TENANT, ["identity", "userText"], baseline("幂等账本"), {
    ...entryFree("stored responses of idempotent commands"),
    purge: scrub(["response"], "entry.purgeRelational", "entry.purgeAnswerReplays"),
    forget: NO_FACT, spaceDelete: del("space.deleteV2"), tenantDelete: SWEEP, retention: del("retention.idempotency"),
  }),
  recall_traces: t("ledger", TENANT, ["identity", "userText"], baseline("检索流水"), {
    ...entryFree("retrieval traces"),
    purge: del("entry.purgeRelational"),
    forget: NO_FACT, spaceDelete: keep("traces age out"), tenantDelete: SWEEP, retention: del("retention.recallTraces", "retention.traceQueries"),
  }),
  context_pack_feedback: t("ledger", TENANT, ["identity", "userText"], baseline("上下文包的反馈流水"), {
    ...entryFree("feedback on a context pack"),
    purge: cascade("context_pack_feedback_trace_fkey"),
    forget: NO_FACT, spaceDelete: keep("follows the trace"), tenantDelete: SWEEP, retention: cascade("context_pack_feedback_trace_fkey"),
  }),
  answer_question_log: t("ledger", TENANT, ["userText"], baseline("问答流水"),
    accountEvents(SWEEP, del("retention.answerQuestions"), keep("the question log ages out"))),
  consolidation_runs: t("ledger", TENANT, ["identity"], baseline("整理流水"), accountEvents(SWEEP)),
  model_budget_reservations: t("ledger", TENANT, [], baseline("进行中的模型调用的配额预留（迁移 0122），几分钟内自己失效"), accountEvents(SWEEP)),
  // ==== tables without a tenant, one per installation ==============================================================
  backfill_checkpoints: t("global", global("one per installation"), [], unscoped("回填进度，全库一份"), globalEvents("one per installation")),
  mirabase_migrations: t("global", global("the migration ledger"), [], unscoped("迁移账本（按轨），全库一份"), globalEvents("the migration ledger")),
  job_fair_frontier: t("global", global("the service frontier of the queue"), [], unscoped("队列的服务前沿，全库一份"), globalEvents("one per installation")),
  job_worker_processes: t("global", global("worker heartbeats of the deployment"), [], unscoped("worker 进程的报活，整个部署一份"),
    globalEvents("worker heartbeats", keep("the watchdog removes stale heartbeats"))),
  developer_rate_buckets: t("global", global("hashed rate-limit keys"), [], unscoped("共享限流的令牌桶（迁移 0130），键是哈希，空闲两分钟就删"),
    globalEvents("hashed keys only", keep("idle buckets are removed by the limiter"))),
  developer_slot_leases: t("global", global("hashed slot leases"), [], unscoped("共享限流占着的并发名额（迁移 0130），键是哈希，租约到期就不算数"),
    globalEvents("hashed keys only", keep("expired leases are removed by the limiter"))),
  infra_cost_daily: t("global", global("the AWS account's bill"), [], unscoped("整个 AWS 账号的账单，运营导入，不属于任何租户"), globalEvents("not about any tenant")),
  cost_alert_notifications: t("global", global("operator cost alerts"), [], unscoped("运营成本告警的去重记录"),
    globalEvents("operator records", del("retention.costAlerts"))),
  cost_alert_deliveries: t("global", global("operator cost alerts"), [], unscoped("运营成本告警按渠道的投递记录（迁移 0120）"),
    globalEvents("operator records", cascade("cost_alert_deliveries_alert_key_day_fkey"))),
  operator_notifications: t("global", global("operator notifications, ids only"), [], unscoped("运营通知的去重记录（迁移 0134），键里只有 id，整个部署一份，留 90 天"),
    globalEvents("operator records", keep("removed after 90 days by the notifier"))),
} as const satisfies Readonly<Record<string, Decl>>

export type CoreTable = keyof typeof CORE_TABLES
