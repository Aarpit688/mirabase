import type { Queryable } from "../db/db-contract.js"
import type { Db } from "../db/db-contract.js"
import { replaceEntryKnowledge, storedClaimOf, type EntityNameInput, type StoredClaimInput } from "./claims-store.js"
import type { IdentityKeyKind } from "./model.js"
import { localKey, nameKey } from "./local-key.js"
import { validateClaim, type Modality, type Polarity, type StatedStatus } from "./validate.js"

/**
 * Compact fixtures of the viewer tests: one call states what one entry says (entities by a label local to the entry,
 * claims naming them by label), with the evidence in the entry's current version. Values go through `validateClaim`, so
 * a fixture claim is stored exactly as an extracted one would be; `validationStatus` and `review` then override what the
 * extraction or the owner would have decided.
 */

export type FixtureEntity = {
  readonly label: string
  readonly type: string
  readonly name: string
  readonly keys?: readonly { readonly kind: IdentityKeyKind; readonly value: string }[]
  readonly names?: readonly EntityNameInput[]
}

export type FixtureClaim = {
  readonly s: string
  readonly p: string
  readonly o?: string
  readonly v?: string
  readonly q?: Readonly<Record<string, string | boolean>>
  readonly validFrom?: string
  readonly validTo?: string
  readonly docIssuedAt?: string
  readonly modality?: Modality
  readonly polarity?: Polarity
  readonly statedStatus?: StatedStatus
  readonly validationStatus?: "accepted" | "pending" | "unbound"
  /** `confirmed` is written as the owner's confirmation; `rejected` as the owner's rejection. */
  readonly review?: "confirmed" | "rejected"
}

export type FixtureEntry = {
  readonly entry: string
  readonly space: string
  readonly version: string
  readonly kind?: "table" | "contract" | "responsibility"
  readonly entities: readonly FixtureEntity[]
  readonly claims: readonly FixtureClaim[]
}

/** The local key of a fixture entity: its first identity key, otherwise its name and label (two 张伟 stay two). */
export function fixtureLocalKey(entity: FixtureEntity): string {
  const key = entity.keys?.[0]
  return key === undefined ? `${localKey({ name: entity.name })}#${entity.label}` : localKey({ identityKey: key })
}

function storedClaim(fixture: FixtureEntry, byLabel: ReadonlyMap<string, FixtureEntity>, claim: FixtureClaim): StoredClaimInput {
  const subject = byLabel.get(claim.s)
  const object = claim.o === undefined ? undefined : byLabel.get(claim.o)
  if (subject === undefined || (claim.o !== undefined && object === undefined)) throw new Error(`fixture: unknown label in ${JSON.stringify(claim)}`)
  const check = validateClaim({
    subject: { type: subject.type, ref: fixtureLocalKey(subject) }, predicate: claim.p,
    ...(object === undefined ? {} : { object: { type: object.type, ref: fixtureLocalKey(object) } }),
    ...(claim.v === undefined ? {} : { value: claim.v }),
    ...(claim.q === undefined ? {} : { qualifiers: claim.q }),
    ...(claim.modality === undefined ? {} : { modality: claim.modality }),
    ...(claim.polarity === undefined ? {} : { polarity: claim.polarity }),
    ...(claim.statedStatus === undefined ? {} : { statedStatus: claim.statedStatus }),
    ...(claim.validFrom === undefined ? {} : { validFrom: claim.validFrom }),
    ...(claim.validTo === undefined ? {} : { validTo: claim.validTo }),
  })
  if (check.status !== "valid") throw new Error(`fixture: invalid claim ${JSON.stringify(claim)}: ${JSON.stringify(check)}`)
  const statement = `${subject.name} ${claim.p} ${object?.name ?? claim.v ?? ""}`
  const stored = storedClaimOf(check.claim, {
    statement,
    evidence: [[{ entryId: fixture.entry, versionId: fixture.version, quote: statement, charStart: 0, charEnd: Math.max(1, statement.length) }]],
    ...(claim.docIssuedAt === undefined ? {} : { docIssuedAt: claim.docIssuedAt }),
  })
  return {
    ...stored,
    ...(claim.validationStatus === undefined ? {} : { validationStatus: claim.validationStatus }),
    ...(claim.review === "confirmed" ? { reviewState: "confirmed" as const } : {}),
  }
}

/** Writes what the entry says now; returns label → entity id. */
export async function writeFixtureEntry(db: Db, tenant: string, fixture: FixtureEntry): Promise<ReadonlyMap<string, string>> {
  const byLabel = new Map(fixture.entities.map((entity) => [entity.label, entity]))
  const kind = fixture.kind ?? "contract"
  const result = await db.transaction((tx) => replaceEntryKnowledge(tx, {
    tenant, entryId: fixture.entry, spaceId: fixture.space, versionId: fixture.version, extractorKind: kind,
    extractorVersion: `${kind}@1`, extractionActivity: `ontology-${kind}@1`, createdBy: "fixture",
    entities: fixture.entities.map((entity) => ({
      type: entity.type, localKey: fixtureLocalKey(entity), displayName: entity.name,
      ...(entity.keys === undefined ? {} : { keys: entity.keys }),
      ...(entity.names === undefined ? {} : { names: entity.names }),
      mentions: [{ surface: entity.name, charStart: 0, charEnd: Math.max(1, entity.name.length) }],
    })),
    claims: fixture.claims.map((claim) => storedClaim(fixture, byLabel, claim)),
  }))
  const rejected = fixture.claims.filter((claim) => claim.review === "rejected")
  for (const claim of rejected) {
    const index = fixture.claims.indexOf(claim)
    const id = result.claimIds[index]
    await db.query("UPDATE knowledge_claims SET review_state = 'rejected' WHERE tenant = $1 AND id = $2", [tenant, id])
  }
  return new Map(fixture.entities.map((entity) => [entity.label, result.entityIds.get(`${entity.type}:${fixtureLocalKey(entity)}`) ?? ""]))
}

/**
 * Relabels the ids of one tenant's output into names that do not depend on the tenant or on random ids, so two tenants
 * built from the same fixtures can be compared: entity ids by (entry, type, local key), claim ids by what they say, and
 * the tenant's own tag (the prefix of its entry, version and Space ids) by `T`.
 */
export async function relabeller(db: Queryable, tenant: string, tag: string): Promise<(value: unknown) => unknown> {
  const strip = (text: string): string => text.split(tag).join("T")
  const entities = await db.query<{ readonly id: string; readonly entry_id: string; readonly entity_type: string; readonly local_key: string }>(
    "SELECT id, entry_id, entity_type, local_key FROM knowledge_entities WHERE tenant = $1", [tenant],
  )
  const labels = new Map(entities.rows.map((row) => [row.id, `E<${strip(row.entry_id)}/${row.entity_type}/${row.local_key}>`]))
  const claims = await db.query<{
    readonly id: string; readonly entry_id: string; readonly subject_entity_id: string; readonly predicate: string
    readonly object_entity_id: string | null; readonly value_key: string | null; readonly qualifier_key: string; readonly kind: string
  }>(
    `SELECT id, entry_id, subject_entity_id, predicate, object_entity_id, value_key, qualifier_key, extractor ->> 'kind' AS kind
       FROM knowledge_claims WHERE tenant = $1`, [tenant],
  )
  for (const row of claims.rows) {
    labels.set(row.id, `C<${strip(row.entry_id)}/${labels.get(row.subject_entity_id) ?? "?"}/${row.predicate}/${
      row.object_entity_id === null ? row.value_key ?? "" : labels.get(row.object_entity_id) ?? "?"}/${row.qualifier_key}/${row.kind}>`)
  }
  return (value) => JSON.parse(strip(JSON.stringify(value)).replace(/(?:ent|kcl)_[0-9a-f]{32}/gu, (id) => labels.get(id) ?? `unknown:${id}`)) as unknown
}

/** `nameKey` of a company's registered name, for `defined` names that stand for it. */
export const definedFor = (name: string): string => nameKey(name)
