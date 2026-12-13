import { createHash } from "node:crypto"

import type { Queryable, Transaction } from "../db/db-contract.js"
import { guardTenantLifecycleWrite } from "../db/tenant-lifecycle-fence.js"
import { CORE_ONTOLOGY_VERSION } from "./core-ontology.js"
import { claimId, ENTITY_ID_PATTERN, newEntityId, newMentionId, quoteHash, type RandomSource } from "./ids.js"
import { nameKey } from "./local-key.js"
import type { IdentityKeyKind } from "./model.js"
import type { Modality, Polarity, StatedStatus, ValidClaim } from "./validate.js"
import { valueKey, type NormalizedValue } from "./values.js"

/**
 * The repository of the ontology layer: the only writer of `knowledge_entities`, `knowledge_entity_names`,
 * `knowledge_entity_keys`, `knowledge_entity_mentions`, `knowledge_claims` and `knowledge_claim_evidence` outside the
 * lifecycle paths (purge in `lifecycle/purge-relational.ts`, tenant deletion by the catalog sweep).
 *
 * The unit of writing is one source entry: `replaceEntryKnowledge` states everything the entry says now, in one
 * transaction. Entities are matched by (entry, type, local key) and keep their surrogate ids; an entity the entry no
 * longer names is retired (never deleted, its id stays answerable). Claims are matched by their stable id
 * (`ontology/ids.ts`): a claim stated again is reopened and its evidence replaced, a claim of the same extractor kind the
 * entry no longer states is closed (`recorded_to`), never deleted. Evidence is always in the claim's own entry: a locator
 * in another entry is refused before anything is written.
 *
 * Writers take the tenant lifecycle lock in shared mode first (`guardTenantLifecycleWrite`): the new tables carry no
 * lifecycle trigger. Nothing here decides who may read: readers (a later slice) filter by the entry's visibility, as
 * every reader of entry-derived rows does.
 */

export type EntityNameInput = {
  readonly kind: "name" | "legal" | "short" | "defined"
  readonly surface: string
  /** For `defined` names: what the definition stands for (`甲方` defined for the buyer of this contract). */
  readonly definedFor?: string
}

export type MentionInput = {
  readonly surface: string
  readonly charStart?: number
  readonly charEnd?: number
  readonly table?: { readonly sheet: number; readonly row: number; readonly col: number }
  readonly page?: number
}

export type LocalEntityInput = {
  readonly type: string
  /** The entity's local key (`localKey`); claims name the entity by `{type, ref: localKey}`. */
  readonly localKey: string
  readonly displayName: string
  readonly names?: readonly EntityNameInput[]
  readonly keys?: readonly { readonly kind: IdentityKeyKind; readonly value: string }[]
  readonly mentions?: readonly MentionInput[]
}

export type EvidenceInput = {
  readonly entryId: string
  readonly versionId: string
  readonly quote: string
  readonly charStart?: number
  readonly charEnd?: number
  readonly table?: { readonly sheet: number; readonly row: number; readonly col: number }
  readonly page?: number
  readonly documentHash?: string
}

export type StoredClaimInput = {
  readonly subject: { readonly type: string; readonly ref: string }
  readonly predicate: string
  readonly object?: { readonly type: string; readonly ref: string }
  readonly value?: NormalizedValue
  readonly qualifiers: Readonly<Record<string, string | boolean>>
  readonly qualifierKey: string
  readonly polarity: Polarity
  readonly modality: Modality
  readonly explicitness: "explicit" | "inferred"
  readonly statedStatus: StatedStatus
  readonly validFrom?: string
  readonly validTo?: string
  readonly docIssuedAt?: string
  readonly statement: string
  readonly validationStatus: "accepted" | "pending" | "unbound"
  /** What only this claim's extraction knows (the table mapping and its revision), added to the `extractor` record. */
  readonly extractorDetails?: Readonly<Record<string, string | number | boolean>>
  /**
   * `confirmed` when the owner already stands behind the claim (a cell read through a table mapping the owner confirmed).
   * A review the claim already has is kept: re-importing never undoes the owner's rejection.
   */
  readonly reviewState?: "confirmed"
  /** Evidence sets; each set is a list of items that together support the claim. At least one set. */
  readonly evidence: readonly (readonly EvidenceInput[])[]
}

export type EntryKnowledgeInput = {
  readonly tenant: string
  readonly entryId: string
  readonly spaceId: string
  readonly versionId: string
  /** `table`, `contract`, `responsibility`: claims of this kind the entry no longer states are closed. */
  readonly extractorKind: string
  /**
   * Other extractor kinds whose open claims of this entry are closed too: a document reclassified from a contract to a
   * responsibility document (or to neither) states nothing of the old kind any more.
   */
  readonly alsoCloseKinds?: readonly string[]
  /**
   * Keep entity ids when a local key changes form between versions (design section 3.1): before writing, an entity of
   * the new version whose (type, local key) has no row is matched to an active entity of the entry that no new entity
   * claims, by the same identity key, then by the same name when it is unambiguous in both versions, then by a hint
   * (`n:<name>#<hint>`) that names the old entity's department or title. A match keeps the old row (its local key is
   * updated); anything unmatched is new, and old entities left unmatched are retired as before.
   */
  readonly continuity?: boolean
  readonly extractorVersion: string
  readonly extractionActivity: string
  readonly createdBy: string
  readonly ontologyVersion?: number
  readonly entities: readonly LocalEntityInput[]
  readonly claims: readonly StoredClaimInput[]
  /** For tests: a seeded generator, so fixtures get the same entity ids. */
  readonly random?: RandomSource
}

export type EntryKnowledgeResult = {
  readonly entityIds: ReadonlyMap<string, string>
  readonly claimIds: readonly string[]
  readonly closedClaims: number
  readonly retiredEntities: number
  /** Entities whose local key changed form and kept their id (`continuity`). */
  readonly carriedEntities: number
}

/** A claim built from a claim that passed `validateClaim`, with what only the extractor knows. */
export function storedClaimOf(
  claim: ValidClaim,
  extra: Pick<StoredClaimInput, "statement" | "evidence"> & Partial<Pick<StoredClaimInput, "explicitness" | "docIssuedAt">>,
): StoredClaimInput {
  return {
    subject: claim.subject, predicate: claim.predicate.name, qualifiers: claim.qualifiers, qualifierKey: claim.qualifierKey,
    ...(claim.object === undefined ? {} : { object: claim.object }),
    ...(claim.value === undefined ? {} : { value: claim.value }),
    polarity: claim.polarity, modality: claim.modality, statedStatus: claim.statedStatus,
    explicitness: extra.explicitness ?? "explicit",
    ...(claim.validFrom === undefined ? {} : { validFrom: claim.validFrom }),
    ...(claim.validTo === undefined ? {} : { validTo: claim.validTo }),
    ...(extra.docIssuedAt === undefined ? {} : { docIssuedAt: extra.docIssuedAt }),
    statement: extra.statement, validationStatus: "accepted", evidence: extra.evidence,
  }
}

const entityRef = (type: string, ref: string): string => `${type}:${ref}`

function locatorProblem(locator: { readonly charStart?: number; readonly charEnd?: number; readonly table?: unknown }): boolean {
  const span = locator.charStart !== undefined && locator.charEnd !== undefined && locator.charEnd > locator.charStart && locator.charStart >= 0
  return !span && locator.table === undefined
}

/** Refuses an input that the tables would refuse half-way, before any statement runs. */
function assertWritable(input: EntryKnowledgeInput): void {
  const refs = new Set<string>()
  for (const entity of input.entities) {
    const ref = entityRef(entity.type, entity.localKey)
    if (refs.has(ref)) throw new Error(`replaceEntryKnowledge: entity ${ref} given twice`)
    refs.add(ref)
    if (entity.displayName.trim() === "") throw new Error(`replaceEntryKnowledge: entity ${ref} has no display name`)
    for (const name of entity.names ?? []) {
      if ((name.kind === "defined") !== (name.definedFor !== undefined)) throw new Error("replaceEntryKnowledge: a defined name needs what it is defined for, and only it")
    }
    for (const mention of entity.mentions ?? []) if (locatorProblem(mention)) throw new Error(`replaceEntryKnowledge: a mention of ${ref} has no position`)
  }
  const ids = new Set<string>()
  for (const claim of input.claims) {
    if (!refs.has(entityRef(claim.subject.type, claim.subject.ref))) throw new Error("replaceEntryKnowledge: a claim names a subject that is not an entity of the entry")
    if (claim.object !== undefined && !refs.has(entityRef(claim.object.type, claim.object.ref))) {
      throw new Error("replaceEntryKnowledge: a claim names an object that is not an entity of the entry")
    }
    if ((claim.object === undefined) === (claim.value === undefined)) throw new Error("replaceEntryKnowledge: a claim has either an object or a value")
    if (claim.evidence.length === 0 || claim.evidence.some((set) => set.length === 0)) throw new Error("replaceEntryKnowledge: a claim needs evidence")
    for (const item of claim.evidence.flat()) {
      if (item.entryId !== input.entryId) throw new Error("replaceEntryKnowledge: evidence must be in the claim's own entry")
      if (locatorProblem(item)) throw new Error("replaceEntryKnowledge: an evidence item has no position")
    }
    const id = claimIdOf(input, claim)
    if (ids.has(id)) throw new Error("replaceEntryKnowledge: the same claim given twice")
    ids.add(id)
  }
}

/**
 * The stable id of a claim. Written claims name their entities by surrogate id (`entityIds`), so a claim keeps its id
 * when its entity's local key changes form between versions (`continuity`); the pre-write check names them by local key.
 */
function claimIdOf(input: EntryKnowledgeInput, claim: StoredClaimInput, entityIds?: ReadonlyMap<string, string>): string {
  const ref = (type: string, local: string): string => {
    const id = entityIds?.get(entityRef(type, local))
    return id === undefined ? entityRef(type, local) : entityRef(type, id)
  }
  return claimId({
    tenant: input.tenant, entryId: input.entryId, subjectLocal: ref(claim.subject.type, claim.subject.ref), predicate: claim.predicate,
    ...(claim.object === undefined ? {} : { objectLocal: ref(claim.object.type, claim.object.ref) }),
    ...(claim.value === undefined ? {} : { valueKey: valueKey(claim.value) }),
    qualifierKey: claim.qualifierKey, extractorKind: input.extractorKind, ontologyVersion: input.ontologyVersion ?? CORE_ONTOLOGY_VERSION,
  })
}

function contentHash(claim: StoredClaimInput): string {
  return createHash("sha256").update(JSON.stringify([
    claim.statement, claim.polarity, claim.modality, claim.explicitness, claim.statedStatus, claim.validFrom ?? null,
    claim.validTo ?? null, claim.docIssuedAt ?? null, claim.validationStatus, claim.qualifiers,
  ]), "utf8").digest("hex")
}

/** States everything one entry says now. Runs inside the caller's transaction. */
export async function replaceEntryKnowledge(tx: Transaction, input: EntryKnowledgeInput): Promise<EntryKnowledgeResult> {
  assertWritable(input)
  await guardTenantLifecycleWrite(tx, input.tenant)
  const ontologyVersion = input.ontologyVersion ?? CORE_ONTOLOGY_VERSION
  const carriedEntities = input.continuity === true ? await carryLocalKeys(tx, input) : 0
  const entityIds = new Map<string, string>()
  for (const entity of input.entities) {
    const inserted = await tx.query<{ readonly id: string }>(
      `INSERT INTO knowledge_entities (id, tenant, entity_type, entry_id, collection_id, local_key, display_name, ontology_version, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (tenant, entry_id, entity_type, local_key) DO UPDATE
          SET display_name = EXCLUDED.display_name, collection_id = EXCLUDED.collection_id, status = 'active',
              ontology_version = EXCLUDED.ontology_version
       RETURNING id`,
      [newEntityId(input.random), input.tenant, entity.type, input.entryId, input.spaceId, entity.localKey, entity.displayName.trim(), ontologyVersion, input.createdBy],
    )
    const id = inserted.rows[0]?.id
    if (id === undefined) throw new Error("replaceEntryKnowledge: the entity row was not written")
    entityIds.set(entityRef(entity.type, entity.localKey), id)
  }
  const ids = [...entityIds.values()]
  // Names, keys and mentions are what this version says: replaced, not merged.
  await tx.query(`DELETE FROM knowledge_entity_names WHERE tenant = $1 AND entity_id = ANY($2::text[])`, [input.tenant, ids])
  await tx.query(`DELETE FROM knowledge_entity_keys WHERE tenant = $1 AND entry_id = $2`, [input.tenant, input.entryId])
  await tx.query(`DELETE FROM knowledge_entity_mentions WHERE tenant = $1 AND entry_id = $2`, [input.tenant, input.entryId])
  for (const entity of input.entities) {
    const id = entityIds.get(entityRef(entity.type, entity.localKey)) ?? ""
    const names = new Map<string, EntityNameInput>()
    for (const name of [{ kind: "name" as const, surface: entity.displayName }, ...(entity.names ?? [])]) {
      const key = nameKey(name.surface)
      if (key !== "") names.set(`${name.kind}|${key}`, name)
    }
    for (const name of names.values()) {
      await tx.query(
        `INSERT INTO knowledge_entity_names (tenant, entity_id, collection_id, entity_type, kind, surface, name_key, defined_for)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [input.tenant, id, input.spaceId, entity.type, name.kind, name.surface.trim(), nameKey(name.surface), name.definedFor ?? null],
      )
    }
    const mentionIds: string[] = []
    for (const mention of entity.mentions ?? []) {
      const mentionId = newMentionId()
      mentionIds.push(mentionId)
      await tx.query(
        `INSERT INTO knowledge_entity_mentions
           (id, tenant, entity_id, entry_id, version_id, surface_text, char_start, char_end, table_sheet, table_row, table_col, page, extraction_activity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [mentionId, input.tenant, id, input.entryId, input.versionId, mention.surface, mention.charStart ?? null, mention.charEnd ?? null,
          mention.table?.sheet ?? null, mention.table?.row ?? null, mention.table?.col ?? null, mention.page ?? null, input.extractionActivity],
      )
    }
    for (const key of entity.keys ?? []) {
      // The primary key makes a key value name one entity of a type within the entry (the `unique` rule, enforced).
      await tx.query(
        `INSERT INTO knowledge_entity_keys (tenant, entity_id, collection_id, entity_type, key_kind, key_value, entry_id, mention_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [input.tenant, id, input.spaceId, entity.type, key.kind, key.value, input.entryId, mentionIds[0] ?? ""],
      )
    }
  }
  const retired = await tx.query<{ readonly id: string }>(
    `UPDATE knowledge_entities SET status = 'retired'
      WHERE tenant = $1 AND entry_id = $2 AND status = 'active' AND NOT (id = ANY($3::text[]))
      RETURNING id`,
    [input.tenant, input.entryId, ids],
  )

  const claimIds: string[] = []
  const extractorBase = { kind: input.extractorKind, version: input.extractorVersion }
  for (const claim of input.claims) {
    const id = claimIdOf(input, claim, entityIds)
    claimIds.push(id)
    const subjectId = entityIds.get(entityRef(claim.subject.type, claim.subject.ref)) ?? ""
    const objectId = claim.object === undefined ? null : entityIds.get(entityRef(claim.object.type, claim.object.ref)) ?? null
    await tx.query(
      `INSERT INTO knowledge_claims
         (id, tenant, entry_id, subject_entity_id, predicate, object_entity_id, value, value_key, qualifiers, qualifier_key, polarity,
          modality, explicitness, stated_status, valid_from, valid_to, doc_issued_at, statement, content_hash, validation_status,
          ontology_version, extractor, extraction_activity, review_state)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb, $23, $24)
       ON CONFLICT (id) DO UPDATE
          SET qualifiers = EXCLUDED.qualifiers, explicitness = EXCLUDED.explicitness, stated_status = EXCLUDED.stated_status,
              valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to, doc_issued_at = EXCLUDED.doc_issued_at,
              statement = EXCLUDED.statement, content_hash = EXCLUDED.content_hash,
              -- Not in the id, so a new version can change them: "will renew" becomes "will not renew", a stated value
              -- keeps its key but changes its written form.
              polarity = EXCLUDED.polarity, modality = EXCLUDED.modality, value = EXCLUDED.value,
              -- The owner confirmed a claim that failed a rule (one of two clashing values): stating it again keeps it
              -- accepted, unless what the owner confirmed changed (polarity or modality): then it is a new statement.
              validation_status = CASE WHEN knowledge_claims.review_state = 'confirmed' AND EXCLUDED.validation_status = 'pending'
                                        AND knowledge_claims.polarity = EXCLUDED.polarity AND knowledge_claims.modality = EXCLUDED.modality
                                       THEN 'accepted' ELSE EXCLUDED.validation_status END,
              -- The owner's review record stays with the claim (as history, also when the review no longer applies).
              extractor = CASE WHEN knowledge_claims.extractor ? 'review'
                               THEN EXCLUDED.extractor || jsonb_build_object('review', knowledge_claims.extractor -> 'review')
                               ELSE EXCLUDED.extractor END,
              extraction_activity = EXCLUDED.extraction_activity, recorded_to = NULL,
              review_state = CASE WHEN knowledge_claims.polarity = EXCLUDED.polarity AND knowledge_claims.modality = EXCLUDED.modality
                                  THEN COALESCE(knowledge_claims.review_state, EXCLUDED.review_state)
                                  ELSE EXCLUDED.review_state END,
              recorded_from = CASE WHEN knowledge_claims.recorded_to IS NULL THEN knowledge_claims.recorded_from ELSE now() END`,
      [id, input.tenant, input.entryId, subjectId, claim.predicate, objectId,
        claim.value === undefined ? null : JSON.stringify(claim.value), claim.value === undefined ? null : valueKey(claim.value),
        Object.keys(claim.qualifiers).length === 0 ? null : JSON.stringify(claim.qualifiers), claim.qualifierKey, claim.polarity,
        claim.modality, claim.explicitness, claim.statedStatus, claim.validFrom ?? null, claim.validTo ?? null, claim.docIssuedAt ?? null,
        claim.statement, contentHash(claim), claim.validationStatus, ontologyVersion,
        JSON.stringify({ ...claim.extractorDetails, ...extractorBase }), input.extractionActivity, claim.reviewState ?? null],
    )
    await tx.query(`DELETE FROM knowledge_claim_evidence WHERE tenant = $1 AND claim_id = $2`, [input.tenant, id])
    for (const [setNo, set] of claim.evidence.entries()) {
      for (const [itemNo, item] of set.entries()) {
        await tx.query(
          `INSERT INTO knowledge_claim_evidence
             (tenant, claim_id, set_no, item_no, entry_id, version_id, quote_hash, char_start, char_end, table_sheet, table_row, table_col, page, document_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [input.tenant, id, setNo, itemNo, item.entryId, item.versionId, quoteHash(item.quote), item.charStart ?? null, item.charEnd ?? null,
            item.table?.sheet ?? null, item.table?.row ?? null, item.table?.col ?? null, item.page ?? null, item.documentHash ?? null],
        )
      }
    }
  }
  const closed = await tx.query<{ readonly id: string }>(
    `UPDATE knowledge_claims SET recorded_to = now()
      WHERE tenant = $1 AND entry_id = $2 AND recorded_to IS NULL AND extractor ->> 'kind' = ANY($3::text[]) AND NOT (id = ANY($4::text[]))
      RETURNING id`,
    [input.tenant, input.entryId, [input.extractorKind, ...(input.alsoCloseKinds ?? [])], claimIds],
  )
  return { entityIds, claimIds, closedClaims: closed.rows.length, retiredEntities: retired.rows.length, carriedEntities }
}

type ExistingEntity = { readonly id: string; readonly entity_type: string; readonly local_key: string; readonly display_name: string; readonly status: string }

/** The hint part of a local key `n:<name>#<hint>`, and its name part. */
function splitHint(key: string): { readonly base: string; readonly hint?: string } {
  const at = key.indexOf("#")
  return at < 0 ? { base: key } : { base: key.slice(0, at), hint: key.slice(at + 1) }
}

/** Section 3.1 continuity: renames the local keys of matched entities; returns how many were carried. */
async function carryLocalKeys(tx: Transaction, input: EntryKnowledgeInput): Promise<number> {
  const existing = await tx.query<ExistingEntity>(
    "SELECT id, entity_type, local_key, display_name, status FROM knowledge_entities WHERE tenant = $1 AND entry_id = $2 ORDER BY seq",
    [input.tenant, input.entryId],
  )
  const taken = new Set(existing.rows.map((row) => entityRef(row.entity_type, row.local_key)))
  const wanted = new Set(input.entities.map((entity) => entityRef(entity.type, entity.localKey)))
  // Active entities no new entity names by its local key: the only ones that may be carried.
  const free = existing.rows.filter((row) => row.status === "active" && !wanted.has(entityRef(row.entity_type, row.local_key)))
  const fresh = input.entities.filter((entity) => !taken.has(entityRef(entity.type, entity.localKey)))
  if (free.length === 0 || fresh.length === 0) return 0
  const keys = await tx.query<{ readonly entity_id: string; readonly key_kind: string; readonly key_value: string }>(
    "SELECT entity_id, key_kind, key_value FROM knowledge_entity_keys WHERE tenant = $1 AND entity_id = ANY($2::text[])",
    [input.tenant, free.map((row) => row.id)],
  )
  // What the old entity's own open claims say about it: its titles and the names of what it is a member of.
  const hints = await tx.query<{ readonly id: string; readonly hint: string }>(
    `SELECT c.subject_entity_id AS id, c.value ->> 'text' AS hint
       FROM knowledge_claims c
      WHERE c.tenant = $1 AND c.subject_entity_id = ANY($2::text[]) AND c.recorded_to IS NULL AND c.predicate = 'title' AND c.value ->> 'text' IS NOT NULL
     UNION ALL
     SELECT c.subject_entity_id, o.display_name
       FROM knowledge_claims c JOIN knowledge_entities o ON o.tenant = c.tenant AND o.id = c.object_entity_id
      WHERE c.tenant = $1 AND c.subject_entity_id = ANY($2::text[]) AND c.recorded_to IS NULL AND c.predicate = 'member_of'`,
    [input.tenant, free.map((row) => row.id)],
  )
  const keysOf = new Map<string, Set<string>>()
  for (const row of keys.rows) keysOf.set(row.entity_id, new Set([...(keysOf.get(row.entity_id) ?? []), `${row.key_kind}|${row.key_value}`]))
  const hintsOf = new Map<string, string[]>()
  for (const row of hints.rows) hintsOf.set(row.id, [...(hintsOf.get(row.id) ?? []), nameKey(row.hint)])
  const used = new Set<string>()
  const matches: { readonly id: string; readonly localKey: string }[] = []
  const claim = (row: ExistingEntity, entity: LocalEntityInput): void => {
    used.add(row.id)
    matches.push({ id: row.id, localKey: entity.localKey })
  }
  const open = (entity: LocalEntityInput): readonly ExistingEntity[] => free.filter((row) => !used.has(row.id) && row.entity_type === entity.type)
  const pending = new Set(fresh)
  // 1. The same identity key.
  for (const entity of fresh) {
    const own = new Set((entity.keys ?? []).map((key) => `${key.kind}|${key.value}`))
    const found = open(entity).filter((row) => [...(keysOf.get(row.id) ?? [])].some((key) => own.has(key)))
    const first = found[0]
    if (found.length === 1 && first !== undefined) { claim(first, entity); pending.delete(entity) }
  }
  // 2. The same name, unambiguous among the old free entities and among the new unmatched ones.
  for (const entity of [...pending]) {
    const name = nameKey(entity.displayName)
    const sameNew = [...pending].filter((other) => other.type === entity.type && nameKey(other.displayName) === name)
    const found = open(entity).filter((row) => nameKey(row.display_name) === name)
    const first = found[0]
    if (sameNew.length === 1 && found.length === 1 && first !== undefined) { claim(first, entity); pending.delete(entity) }
  }
  // 3. A hint that names the old entity's department or title (a second person of the same name appeared).
  for (const row of free) {
    if (used.has(row.id)) continue
    const old = splitHint(row.local_key)
    const candidates = [...pending].filter((entity) => {
      const next = splitHint(entity.localKey)
      return entity.type === row.entity_type && next.base === old.base && next.hint !== undefined
        && (hintsOf.get(row.id) ?? []).some((hint) => hint !== "" && (next.hint?.includes(hint) === true || hint.includes(next.hint ?? "\u0000")))
    })
    const first = candidates[0]
    if (candidates.length === 1 && first !== undefined) { claim(row, first); pending.delete(first) }
  }
  for (const match of matches) {
    await tx.query("UPDATE knowledge_entities SET local_key = $3 WHERE tenant = $1 AND id = $2", [input.tenant, match.id, match.localKey])
  }
  return matches.length
}

/**
 * Moves the ontology rows of entries to another Space (`collection_id` of entities, names, keys and open tasks), in the
 * transaction that moves the entries. `entryIds` names the moved entries; with `fromSpace` instead, every entry of that
 * Space moves (a Space relocate). Token usage stays with the Space it was spent in.
 */
export async function moveOntologyRows(
  tx: Queryable,
  tenant: string,
  moved: { readonly entryIds: readonly string[] } | { readonly fromSpace: string },
  toSpace: string,
): Promise<void> {
  if ("entryIds" in moved && moved.entryIds.length === 0) return
  const where = "entryIds" in moved ? "entry_id = ANY($3::text[])" : "collection_id = $3"
  const scope = "entryIds" in moved ? [...moved.entryIds] : moved.fromSpace
  // One statement, so a move costs one round trip; every part reads the rows as they were before it.
  await tx.query(
    `WITH entities AS (UPDATE knowledge_entities SET collection_id = $2 WHERE tenant = $1 AND ${where} RETURNING id),
          names AS (
            UPDATE knowledge_entity_names SET collection_id = $2
             WHERE tenant = $1 AND entity_id IN (SELECT id FROM knowledge_entities WHERE tenant = $1 AND ${where})),
          keys AS (UPDATE knowledge_entity_keys SET collection_id = $2 WHERE tenant = $1 AND ${where})
     UPDATE ontology_tasks SET collection_id = $2 WHERE tenant = $1 AND status <> 'done' AND ${where}`,
    [tenant, toSpace, scope],
  )
}

export type StoredEntity = {
  readonly id: string
  readonly entity_type: string
  readonly entry_id: string
  readonly collection_id: string
  readonly local_key: string
  readonly display_name: string
  readonly status: string
}

export type StoredClaim = {
  readonly id: string
  readonly entry_id: string
  readonly subject_entity_id: string
  readonly predicate: string
  readonly object_entity_id: string | null
  readonly value: NormalizedValue | null
  readonly value_key: string | null
  readonly qualifier_key: string
  readonly modality: string
  readonly validation_status: string
  readonly recorded_to: string | null
}

/**
 * The rows one entry wrote, unfiltered. For the writer's own checks and tests: it does not apply the caller's
 * visibility, so no request path may return what it reads.
 */
export async function readEntryKnowledgeRows(
  db: Queryable,
  tenant: string,
  entryId: string,
): Promise<{ readonly entities: readonly StoredEntity[]; readonly claims: readonly StoredClaim[] }> {
  const entities = await db.query<StoredEntity>(
    `SELECT id, entity_type, entry_id, collection_id, local_key, display_name, status
       FROM knowledge_entities WHERE tenant = $1 AND entry_id = $2 ORDER BY seq`,
    [tenant, entryId],
  )
  const claims = await db.query<StoredClaim>(
    `SELECT id, entry_id, subject_entity_id, predicate, object_entity_id, value, value_key, qualifier_key, modality, validation_status,
            recorded_to::text AS recorded_to
       FROM knowledge_claims WHERE tenant = $1 AND entry_id = $2 ORDER BY id`,
    [tenant, entryId],
  )
  return { entities: entities.rows, claims: claims.rows }
}

/**
 * Which store an `ent_` id belongs to: a typed entity of this tenant, or not (a `term` entity of the fact path, or no
 * entity at all). Only the kind is returned, never the row: a reader that answers with the typed entity must apply the
 * caller's visibility (P0c). Today's entity routes read `canonical_entities` only, so a typed id answers there exactly
 * like an unknown id (`developer-api/knowledge-entities.test.ts`).
 */
export async function entityIdStore(db: Queryable, tenant: string, id: string): Promise<"typed" | "fact_path" | "invalid"> {
  if (!ENTITY_ID_PATTERN.test(id)) return "invalid"
  const found = await db.query<{ readonly present: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM knowledge_entities WHERE tenant = $1 AND id = $2) AS present",
    [tenant, id],
  )
  return found.rows[0]?.present === true ? "typed" : "fact_path"
}

