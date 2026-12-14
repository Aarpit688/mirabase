import { DOCUMENT_ATTACHMENT_SOURCE_TYPE, ACCOUNT_MEMORY_SOURCE_TYPE } from "../entries/source-types.js"
import type { Queryable } from "@mirabase/database"
import { legacyDefaultReferencePredicate, legacyDefaultSpacePredicate } from "../db/space-truth.js"
import type { CandidateFilter } from "../contracts/candidate-filter.js"
import { compileLabelExpression } from "./label-expression.js"

export type { CandidateFilter, LibraryScope } from "../contracts/candidate-filter.js"

// The neutral descriptor of a recall scope and its PostgreSQL rendering.
//
// `CandidateFilter` is the single source of truth. `compileCandidateFilter` compiles it to SQL for the authoritative
// recheck (`queryDurableChunks` in `recall-authority.ts`) and the other PostgreSQL branches; the candidate port
// (`DenseCandidateIndex`) takes the descriptor itself. Two renderings, one source: if candidates and the recheck each
// kept their own scope, they would diverge silently. See docs/adr-0004-retrieval-candidate-port.md.

/**
 * Source type of images pasted into a writing draft. They are attachments of a document, not library entries: they are
 * parsed and indexed (the original and OCR text are kept), but no retrieval surface returns them and side stages do not
 * call a model for them (`ingest/side-stage-policy.ts`). The `/v1` compatibility routes depend on this contract.
 */
export { DOCUMENT_ATTACHMENT_SOURCE_TYPE, ACCOUNT_MEMORY_SOURCE_TYPE } from "../entries/source-types.js"

/** Compiled output: AND clauses under the `en` alias and their positional parameters. */
export type ScopeFilter = {
  clauses: string[]
  params: unknown[]
}

// Entry time is the occurrence time declared by the writer, or the creation time when none is declared.
const ENTRY_TIME = "COALESCE(en.occurred_at, en.created_at)"

/**
 * Compiles the filter to SQL clauses under the `en` alias.
 *
 * The first five clauses are invariants independent of the request: tenant, not deleted, not superseded, unconfirmed
 * memory excluded, and document attachments excluded. The memory clause is a tautology when `tiers` holds only
 * knowledge, so every surface shares this compiler. The attachment clause is a literal with no parameter;
 * `buildQdrantFilter` pushes down the same rule as `must_not`.
 */
export function compileCandidateFilter(filter: CandidateFilter, includeSuperseded = false): ScopeFilter {
  const params: unknown[] = [filter.tenant]
  const clauses = [
    "en.tenant = $1",
    "en.deleted = FALSE",
    ...(includeSuperseded ? [] : ["en.superseded_by IS NULL"]),
    "(en.tier = 'knowledge' OR (en.tier = 'memory' AND en.memory_confirmed = TRUE))",
    `en.source_type <> '${DOCUMENT_ATTACHMENT_SOURCE_TYPE}'`,
    `en.source_type <> '${ACCOUNT_MEMORY_SOURCE_TYPE}'`,
  ]
  // `push` returns the new length, which is the 1-based position of the parameter just added.
  const push = (value: unknown): number => params.push(value)

  clauses.push(`en.tier = ANY($${push([...filter.tiers])}::text[])`)

  const libraries = filter.libraries
  if (libraries !== undefined) {
    const legacyDefault = legacyDefaultReferencePredicate("en.collection_id", "en.tenant")
    if (!libraries.includeUncollected) {
      clauses.push(`en.collection_id = ANY($${push([...libraries.ids])}::text[])`)
    } else if (libraries.ids.length > 0) {
      clauses.push(
        `(en.collection_id = ANY($${push([...libraries.ids])}::text[]) OR ${legacyDefault})`,
      )
    } else {
      clauses.push(legacyDefault)
    }
  }

  if (filter.entryIds !== undefined) {
    clauses.push(`en.id = ANY($${push([...filter.entryIds])}::text[])`)
  }

  if (filter.sourceTypes !== undefined && filter.sourceTypes.length > 0) {
    clauses.push(`en.source_type = ANY($${push([...filter.sourceTypes])}::text[])`)
  }

  if (filter.languages !== undefined && filter.languages.length > 0) {
    // EXISTS instead of JOIN documents: the clauses are reused by several statements (candidate branches and the
    // authoritative recheck), and the `entry_vector` CTE has no `documents`. A subquery that references only `en` works
    // everywhere.
    clauses.push(
      `EXISTS (SELECT 1 FROM documents lang
                WHERE lang.version_id = en.current_version_id
                  AND lang.meta->>'language' = ANY($${push([...filter.languages])}::text[]))`,
    )
  }

  if (filter.tagCollections !== undefined && filter.tagCollections.length > 0) {
    // EXISTS instead of JOIN: it expresses a filter and cannot multiply rows if the `event_tags` primary key (tenant,
    // entry_id) is ever relaxed.
    clauses.push(
      `EXISTS (SELECT 1 FROM event_tags et
                WHERE et.tenant = en.tenant AND et.entry_id = en.id
                  AND et.collection = ANY($${push([...filter.tagCollections])}::text[]))`,
    )
  }

  if (filter.topics !== undefined && filter.topics.length > 0) {
    // `topics` is a JSONB array; `?|` matches any of the values.
    clauses.push(
      `EXISTS (SELECT 1 FROM event_tags et
                WHERE et.tenant = en.tenant AND et.entry_id = en.id
                  AND et.topics ?| $${push([...filter.topics])}::text[])`,
    )
  }

  if (filter.entryTimeFrom !== undefined) {
    clauses.push(`${ENTRY_TIME} >= $${push(filter.entryTimeFrom)}`)
  }
  if (filter.entryTimeTo !== undefined) {
    clauses.push(`${ENTRY_TIME} <= $${push(filter.entryTimeTo)}`)
  }

  if (filter.pathAncestors !== undefined) {
    // EXISTS for the same reason as language: not every query that uses these clauses has `path_nodes`.
    clauses.push(
      `EXISTS (SELECT 1 FROM path_nodes pn
                WHERE pn.tenant = en.tenant AND pn.entry_id = en.id
                  AND pn.ancestor_ids && $${push([...filter.pathAncestors])}::text[])`,
    )
  }

  if (filter.readRootScope !== undefined) {
    // The same EXISTS as `pathAncestors`, ORed with the Spaces that the read root does not restrict.
    const open = push([...filter.readRootScope.openSpaces])
    const roots = push([...filter.readRootScope.roots])
    clauses.push(
      `(en.collection_id = ANY($${open}::text[]) OR EXISTS (SELECT 1 FROM path_nodes pn
                WHERE pn.tenant = en.tenant AND pn.entry_id = en.id
                  AND pn.ancestor_ids && $${roots}::text[]))`,
    )
  }

  for (const group of filter.labels ?? []) {
    clauses.push(`en.labels && $${push([...group])}::text[]`)
  }

  if (filter.labelExpression !== undefined) clauses.push(compileLabelExpression(filter.labelExpression, push))

  return { clauses, params }
}

/**
 * Returns the real Space ids the `__default__` sentinel currently points to: the legacy compatibility Space, or the
 * tenant's only owner default Space. Uses the same predicate as `legacyDefaultReferencePredicate`, evaluated at the
 * same moment, so both renderings select the same entries.
 */
export async function resolveLegacyDefaultSpaceIds(db: Queryable, tenant: string): Promise<readonly string[]> {
  const result = await db.query<{ readonly id: string }>(
    `SELECT legacy_space.id FROM collections AS legacy_space
      WHERE legacy_space.tenant = $1
        AND legacy_space.state = 'active' AND legacy_space.deleted = FALSE
        AND ${legacyDefaultSpacePredicate("legacy_space")}
      ORDER BY legacy_space.id`,
    [tenant],
  )
  return result.rows.map((row) => row.id)
}
