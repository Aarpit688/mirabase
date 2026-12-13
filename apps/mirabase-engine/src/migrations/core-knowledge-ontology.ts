/**
 * Core migration `knowledge-ontology` (`KNOWLEDGE_ONTOLOGY_VERSION`): typed knowledge with surrogate entity ids
 * (ontology P0b, section 2.1 of its design).
 *
 * The knowledge layer today registers every subject and object of a typed fact as a `term` entity in
 * `canonical_entities`, keyed by a hash of (tenant, type, normalized name): two people called 张伟 can only be one row,
 * and a claim has no column for its subject or object entity. This migration adds the tables of the typed layer next to
 * it, and changes nothing that exists:
 *
 * - `knowledge_entities`: one local entity per (source entry, thing the entry talks about), with a surrogate id
 *   (`ent_` + 32 random hex digits, `ontology/ids.ts`) that is never derived from a name or a type. Same-name entities
 *   coexist. `local_key` is the entity's deterministic key within its entry (`ontology/local-key.ts`), so a new version
 *   of the file keeps the id. Identity across entries is computed per viewer at read time; only the owner's manual
 *   decisions are stored (`knowledge_entity_assertions`, pairwise and reversible).
 * - `knowledge_entity_names`, `knowledge_entity_keys`, `knowledge_entity_mentions`: names (several per entity),
 *   identity keys (unique within one entry) and mentions with positions.
 * - `knowledge_claims`: knowledge claims with subject and object entity columns, a normalized value, qualifiers,
 *   modality, business time, the document's own date, validation and review state, and the ontology version.
 *   `claims` (memory claims) is not altered. `knowledge_claim_evidence`: evidence sets of a claim, all in the claim's
 *   own entry.
 * - `knowledge_table_mappings`, `ontology_tasks`, `ontology_token_usage`: column mappings of tables confirmed by the
 *   tenant owner, the work queue with a done-marker per terminal outcome, and the per-Space daily token gate.
 *
 * Existing ids: `term` entities stay in `canonical_entities` and keep their ids, answers and visibility, permanently.
 * Typed ids and `term` ids share the `ent_` + 32 hex shape; a lookup tries `knowledge_entities` first and falls back to
 * the fact path (`ontology/claims-store.ts`, `entityIdStore`). There is no redirect table: a typed id that is merged for a caller answers
 * with the representative and `moved_from` (computed per caller, never stored).
 *
 * Backward compatible, so a rolling upgrade can run it: ten new tables with their own indexes, RLS and policies,
 * foreign keys `ON DELETE CASCADE` among the new tables only, no trigger and no change to any existing table. No
 * foreign key points at an existing table, so the migration takes no lock on `claims`, `entries` or `facts`. New tables
 * carry no `tenant_lifecycle_write_fence` trigger (as `memory_transitions` does not): writers take the tenant lifecycle
 * lock in shared mode instead (`ontology/claims-store.ts`), and the not-compatible release that adds the trigger is a
 * later, planned stop-the-world upgrade.
 *
 * The number: another branch may land a core migration first. Versions of a track are consecutive, so whichever merges
 * second takes the next number: `KNOWLEDGE_ONTOLOGY_VERSION`, the pins in `core-baseline.test.ts`,
 * `ledger-adoption.test.ts` and `core-knowledge-ontology.test.ts`, the order in `open-registry.ts` and
 * `testing/rollback-track-migrations.ts`, and the changelog entry. The checksum covers the SQL alone and does not
 * change.
 */
import type { Transaction } from "../db/db-contract.js"
import { verifyTablesExist } from "./core-baseline.js"
import { AGENT_COORDINATION_VERSION } from "./core-agent-coordination.js"
import { policyStatements, tenantPredicate } from "./tenant-rls-sql.js"
import { MigrationVerificationError, type Migration } from "./types.js"

export const KNOWLEDGE_ONTOLOGY_VERSION = AGENT_COORDINATION_VERSION + 1

/** The tenant tables this migration adds, in creation order; the row-level security coverage test reads it. */
export const KNOWLEDGE_ONTOLOGY_TENANT_TABLES: readonly string[] = [
  "knowledge_entities",
  "knowledge_entity_names",
  "knowledge_entity_keys",
  "knowledge_entity_mentions",
  "knowledge_entity_assertions",
  "knowledge_claims",
  "knowledge_claim_evidence",
  "knowledge_table_mappings",
  "ontology_tasks",
  "ontology_token_usage",
]

/** Indexes `verify` checks beside the tables (primary keys are part of the tables). */
export const KNOWLEDGE_ONTOLOGY_INDEXES: readonly string[] = [
  "knowledge_entities_local_uq",
  "knowledge_entities_space_ix",
  "knowledge_entity_names_key_ix",
  "knowledge_entity_keys_lookup_ix",
  "knowledge_entity_keys_entity_ix",
  "knowledge_entity_mentions_entity_ix",
  "knowledge_entity_mentions_entry_ix",
  "knowledge_entity_assertions_active_uq",
  "knowledge_entity_assertions_subject_ix",
  "knowledge_entity_assertions_object_ix",
  "knowledge_claims_subject_ix",
  "knowledge_claims_object_ix",
  "knowledge_claims_entry_ix",
  "knowledge_claim_evidence_entry_ix",
  "knowledge_table_mappings_sheet_uq",
  "ontology_tasks_open_uq",
  "ontology_tasks_done_uq",
  "ontology_tasks_due_ix",
]

export const KNOWLEDGE_ONTOLOGY_SQL = `
CREATE TABLE knowledge_entities (
    id text NOT NULL,
    tenant text NOT NULL,
    entity_type text NOT NULL,
    entry_id text NOT NULL,
    collection_id text NOT NULL,
    local_key text NOT NULL,
    display_name text NOT NULL,
    status text DEFAULT 'active' NOT NULL,
    ontology_version integer NOT NULL,
    created_by text NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT knowledge_entities_pkey PRIMARY KEY (id),
    CONSTRAINT knowledge_entities_status_ck CHECK (status IN ('active', 'retired'))
);

CREATE UNIQUE INDEX knowledge_entities_local_uq ON knowledge_entities USING btree (tenant, entry_id, entity_type, local_key);
CREATE INDEX knowledge_entities_space_ix ON knowledge_entities USING btree (tenant, collection_id, entity_type, seq);

CREATE TABLE knowledge_entity_names (
    tenant text NOT NULL,
    entity_id text NOT NULL,
    collection_id text NOT NULL,
    entity_type text NOT NULL,
    kind text NOT NULL,
    surface text NOT NULL,
    name_key text NOT NULL,
    defined_for text,
    CONSTRAINT knowledge_entity_names_pkey PRIMARY KEY (tenant, entity_id, kind, name_key),
    CONSTRAINT knowledge_entity_names_kind_ck CHECK (kind IN ('name', 'legal', 'short', 'defined')),
    CONSTRAINT knowledge_entity_names_defined_ck CHECK ((kind = 'defined') = (defined_for IS NOT NULL)),
    CONSTRAINT knowledge_entity_names_entity_fkey FOREIGN KEY (entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE
);

CREATE INDEX knowledge_entity_names_key_ix ON knowledge_entity_names USING btree (tenant, collection_id, entity_type, name_key);

CREATE TABLE knowledge_entity_keys (
    tenant text NOT NULL,
    entity_id text NOT NULL,
    collection_id text NOT NULL,
    entity_type text NOT NULL,
    key_kind text NOT NULL,
    key_value text NOT NULL,
    entry_id text NOT NULL,
    mention_id text NOT NULL,
    CONSTRAINT knowledge_entity_keys_pkey PRIMARY KEY (tenant, entity_type, key_kind, key_value, entry_id),
    CONSTRAINT knowledge_entity_keys_entity_fkey FOREIGN KEY (entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE
);

CREATE INDEX knowledge_entity_keys_lookup_ix ON knowledge_entity_keys USING btree (tenant, collection_id, entity_type, key_kind, key_value);
CREATE INDEX knowledge_entity_keys_entity_ix ON knowledge_entity_keys USING btree (tenant, entity_id);

CREATE TABLE knowledge_entity_mentions (
    id text NOT NULL,
    tenant text NOT NULL,
    entity_id text NOT NULL,
    entry_id text NOT NULL,
    version_id text NOT NULL,
    surface_text text NOT NULL,
    char_start integer,
    char_end integer,
    table_sheet integer,
    table_row integer,
    table_col integer,
    page integer,
    extraction_activity text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT knowledge_entity_mentions_pkey PRIMARY KEY (id),
    CONSTRAINT knowledge_entity_mentions_locator_ck CHECK ((char_start IS NOT NULL AND char_end IS NOT NULL AND char_end > char_start)
        OR (table_sheet IS NOT NULL AND table_row IS NOT NULL AND table_col IS NOT NULL)),
    CONSTRAINT knowledge_entity_mentions_entity_fkey FOREIGN KEY (entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE
);

CREATE INDEX knowledge_entity_mentions_entity_ix ON knowledge_entity_mentions USING btree (tenant, entity_id, version_id);
CREATE INDEX knowledge_entity_mentions_entry_ix ON knowledge_entity_mentions USING btree (tenant, entry_id, version_id);

CREATE TABLE knowledge_entity_assertions (
    id text NOT NULL,
    tenant text NOT NULL,
    kind text NOT NULL,
    subject_entity_id text NOT NULL,
    object_entity_id text NOT NULL,
    principal_id text NOT NULL,
    note text,
    status text DEFAULT 'active' NOT NULL,
    reverted_reason text,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    reverted_at timestamp with time zone,
    CONSTRAINT knowledge_entity_assertions_pkey PRIMARY KEY (id),
    CONSTRAINT knowledge_entity_assertions_kind_ck CHECK (kind IN ('same_as', 'different_from')),
    CONSTRAINT knowledge_entity_assertions_status_ck CHECK (status IN ('active', 'reverted')),
    CONSTRAINT knowledge_entity_assertions_revert_ck CHECK ((status = 'reverted') = (reverted_at IS NOT NULL)),
    CONSTRAINT knowledge_entity_assertions_pair_ck CHECK (subject_entity_id < object_entity_id),
    CONSTRAINT knowledge_entity_assertions_subject_fkey FOREIGN KEY (subject_entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE,
    CONSTRAINT knowledge_entity_assertions_object_fkey FOREIGN KEY (object_entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX knowledge_entity_assertions_active_uq ON knowledge_entity_assertions USING btree (tenant, kind, subject_entity_id, object_entity_id) WHERE status = 'active';
CREATE INDEX knowledge_entity_assertions_subject_ix ON knowledge_entity_assertions USING btree (tenant, subject_entity_id);
CREATE INDEX knowledge_entity_assertions_object_ix ON knowledge_entity_assertions USING btree (tenant, object_entity_id);

CREATE TABLE knowledge_claims (
    id text NOT NULL,
    tenant text NOT NULL,
    entry_id text NOT NULL,
    subject_entity_id text NOT NULL,
    predicate text NOT NULL,
    object_entity_id text,
    value jsonb,
    value_key text,
    qualifiers jsonb,
    qualifier_key text DEFAULT '' NOT NULL,
    polarity text NOT NULL,
    modality text NOT NULL,
    explicitness text NOT NULL,
    stated_status text DEFAULT 'current' NOT NULL,
    valid_from timestamp with time zone,
    valid_to timestamp with time zone,
    doc_issued_at timestamp with time zone,
    statement text NOT NULL,
    content_hash text NOT NULL,
    validation_status text NOT NULL,
    review_state text,
    ontology_version integer NOT NULL,
    extractor jsonb NOT NULL,
    extraction_activity text NOT NULL,
    recorded_from timestamp with time zone DEFAULT now() NOT NULL,
    recorded_to timestamp with time zone,
    CONSTRAINT knowledge_claims_pkey PRIMARY KEY (id),
    CONSTRAINT knowledge_claims_target_ck CHECK ((object_entity_id IS NULL) <> (value IS NULL)),
    CONSTRAINT knowledge_claims_value_key_ck CHECK ((value IS NULL) = (value_key IS NULL)),
    CONSTRAINT knowledge_claims_polarity_ck CHECK (polarity IN ('positive', 'negative')),
    CONSTRAINT knowledge_claims_modality_ck CHECK (modality IN ('stated', 'planned', 'conditional')),
    CONSTRAINT knowledge_claims_explicitness_ck CHECK (explicitness IN ('explicit', 'inferred')),
    CONSTRAINT knowledge_claims_stated_status_ck CHECK (stated_status IN ('current', 'superseded_in_source')),
    CONSTRAINT knowledge_claims_valid_ck CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from),
    CONSTRAINT knowledge_claims_validation_ck CHECK (validation_status IN ('accepted', 'pending', 'unbound')),
    CONSTRAINT knowledge_claims_review_ck CHECK (review_state IS NULL OR review_state IN ('confirmed', 'rejected')),
    CONSTRAINT knowledge_claims_recorded_ck CHECK (recorded_to IS NULL OR recorded_to >= recorded_from),
    CONSTRAINT knowledge_claims_subject_fkey FOREIGN KEY (subject_entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE,
    CONSTRAINT knowledge_claims_object_fkey FOREIGN KEY (object_entity_id) REFERENCES knowledge_entities(id) ON DELETE CASCADE
);

CREATE INDEX knowledge_claims_subject_ix ON knowledge_claims USING btree (tenant, subject_entity_id, predicate) WHERE recorded_to IS NULL;
CREATE INDEX knowledge_claims_object_ix ON knowledge_claims USING btree (tenant, object_entity_id, predicate) WHERE recorded_to IS NULL AND object_entity_id IS NOT NULL;
CREATE INDEX knowledge_claims_entry_ix ON knowledge_claims USING btree (tenant, entry_id);

CREATE TABLE knowledge_claim_evidence (
    tenant text NOT NULL,
    claim_id text NOT NULL,
    set_no smallint NOT NULL,
    item_no smallint NOT NULL,
    entry_id text NOT NULL,
    version_id text NOT NULL,
    quote_hash text NOT NULL,
    char_start integer,
    char_end integer,
    table_sheet integer,
    table_row integer,
    table_col integer,
    page integer,
    document_hash text,
    carried boolean DEFAULT false NOT NULL,
    CONSTRAINT knowledge_claim_evidence_pkey PRIMARY KEY (tenant, claim_id, set_no, item_no),
    CONSTRAINT knowledge_claim_evidence_locator_ck CHECK ((char_start IS NOT NULL AND char_end IS NOT NULL AND char_end > char_start)
        OR (table_sheet IS NOT NULL AND table_row IS NOT NULL AND table_col IS NOT NULL)),
    CONSTRAINT knowledge_claim_evidence_claim_fkey FOREIGN KEY (claim_id) REFERENCES knowledge_claims(id) ON DELETE CASCADE
);

CREATE INDEX knowledge_claim_evidence_entry_ix ON knowledge_claim_evidence USING btree (tenant, entry_id, version_id);

CREATE TABLE knowledge_table_mappings (
    tenant text NOT NULL,
    id text NOT NULL,
    entry_id text NOT NULL,
    sheet_index integer NOT NULL,
    revision integer NOT NULL,
    header_hash text NOT NULL,
    headers jsonb NOT NULL,
    target_type text NOT NULL,
    primary_key_column integer,
    columns jsonb NOT NULL,
    status text NOT NULL,
    proposed_by text NOT NULL,
    confirmed_by text,
    confirmed_at timestamp with time zone,
    carried_from text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT knowledge_table_mappings_pkey PRIMARY KEY (tenant, id),
    CONSTRAINT knowledge_table_mappings_status_ck CHECK (status IN ('proposed', 'confirmed', 'stale', 'rejected')),
    CONSTRAINT knowledge_table_mappings_confirm_ck CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))
);

CREATE UNIQUE INDEX knowledge_table_mappings_sheet_uq ON knowledge_table_mappings USING btree (tenant, entry_id, sheet_index) WHERE status IN ('proposed', 'confirmed');

CREATE TABLE ontology_tasks (
    tenant text NOT NULL,
    id text NOT NULL,
    kind text NOT NULL,
    entry_id text NOT NULL,
    collection_id text NOT NULL,
    version_id text NOT NULL,
    input_key text DEFAULT '' NOT NULL,
    extractor_version text NOT NULL,
    ontology_version integer NOT NULL,
    status text DEFAULT 'queued' NOT NULL,
    outcome text,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token text,
    lease_expires_at timestamp with time zone,
    next_run_at timestamp with time zone DEFAULT now() NOT NULL,
    counts jsonb DEFAULT '{}' NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT ontology_tasks_pkey PRIMARY KEY (tenant, id),
    CONSTRAINT ontology_tasks_kind_ck CHECK (kind IN ('reanchor', 'extract', 'table_import')),
    CONSTRAINT ontology_tasks_status_ck CHECK (status IN ('queued', 'running', 'done')),
    CONSTRAINT ontology_tasks_lease_ck CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    CONSTRAINT ontology_tasks_finished_ck CHECK ((status = 'done') = (finished_at IS NOT NULL AND outcome IS NOT NULL))
);

CREATE UNIQUE INDEX ontology_tasks_open_uq ON ontology_tasks USING btree (tenant, entry_id, kind) WHERE status IN ('queued', 'running');
CREATE UNIQUE INDEX ontology_tasks_done_uq ON ontology_tasks USING btree (tenant, entry_id, version_id, kind, input_key, extractor_version, ontology_version) WHERE status = 'done';
CREATE INDEX ontology_tasks_due_ix ON ontology_tasks USING btree (next_run_at) WHERE status = 'queued';

CREATE TABLE ontology_token_usage (
    tenant text NOT NULL,
    collection_id text NOT NULL,
    day date NOT NULL,
    tokens bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ontology_token_usage_pkey PRIMARY KEY (tenant, collection_id, day)
);

${KNOWLEDGE_ONTOLOGY_TENANT_TABLES.map((table) => policyStatements(table, tenantPredicate())).join("\n")}
`

/**
 * Undoes this migration's schema changes, for the test drills that take a database back to the moment of the ledger
 * split (`testing/rollback-track-migrations.ts`). Never run against a database that serves. Reverse order: children
 * before the tables their foreign keys name.
 */
export const KNOWLEDGE_ONTOLOGY_ROLLBACK_SQL = [...KNOWLEDGE_ONTOLOGY_TENANT_TABLES].reverse()
  .map((table) => `DROP TABLE IF EXISTS ${table};`).join("\n")

// Frozen by core-knowledge-ontology.test.ts.
export const KNOWLEDGE_ONTOLOGY_CHECKSUM = "a78929dcf9fad652b12a70a68b05ca2d2974cf8de6d6c462e1d4b1d07b972009"

async function verifyKnowledgeOntology(tx: Transaction): Promise<void> {
  await verifyTablesExist(tx, KNOWLEDGE_ONTOLOGY_VERSION, KNOWLEDGE_ONTOLOGY_TENANT_TABLES)
  const present = await tx.query<{ readonly indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ANY($1::text[])",
    [[...KNOWLEDGE_ONTOLOGY_INDEXES]],
  )
  const names = new Set(present.rows.map((row) => row.indexname))
  const missing = KNOWLEDGE_ONTOLOGY_INDEXES.find((index) => !names.has(index))
  if (missing !== undefined) throw new MigrationVerificationError(KNOWLEDGE_ONTOLOGY_VERSION, missing)
}

export const KNOWLEDGE_ONTOLOGY_MIGRATION: Migration = {
  version: KNOWLEDGE_ONTOLOGY_VERSION,
  name: "knowledge-ontology",
  sql: KNOWLEDGE_ONTOLOGY_SQL,
  checksum: KNOWLEDGE_ONTOLOGY_CHECKSUM,
  verify: verifyKnowledgeOntology,
  backwardCompatible: true,
}
