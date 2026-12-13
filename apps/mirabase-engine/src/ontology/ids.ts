import { createHash, randomBytes } from "node:crypto"

import { newId } from "../ids.js"

/**
 * Ids of the ontology layer (ontology design P0b, section 3.1).
 *
 * Entity ids are surrogate keys: `ent_` + 32 hex digits from 16 random bytes, never derived from a name or a type, so two
 * people called 张伟 are two ids. The shape is the shape of today's `term` entity ids (a hash of tenant, type and name),
 * so the id validators of the API and the SDKs stay unchanged; a lookup tells the two apart by trying the typed table
 * first (`entity-ids.ts`). Tests inject a seeded generator so that two fixtures built in the same order get the same ids.
 *
 * Claim ids are stable hashes of what the claim says within its entry, so a new version of the file that states the
 * same thing keeps the id. The extractor's version is not an input (a prompt change does not change ids); the ontology
 * version is, because a new ontology version can change what a predicate means.
 */

export type RandomSource = (bytes: number) => Buffer

export const ENTITY_ID_PATTERN = /^ent_[0-9a-f]{32}$/u
export const CLAIM_ID_PATTERN = /^kcl_[0-9a-f]{32}$/u

export function newEntityId(random: RandomSource = randomBytes): string {
  return `ent_${random(16).toString("hex")}`
}

export const newMentionId = (): string => newId("kmn")
export const newAssertionId = (): string => newId("kas")
export const newTableMappingId = (): string => newId("ktm")
export const newOntologyTaskId = (): string => newId("otk")

/** sha256 over length-prefixed parts: no two different part lists hash the same input. */
export function hashParts(parts: readonly string[]): string {
  const hash = createHash("sha256")
  for (const part of parts) hash.update(`${String(Buffer.byteLength(part, "utf8"))}:${part};`, "utf8")
  return hash.digest("hex")
}

export type ClaimIdentity = {
  readonly tenant: string
  readonly entryId: string
  /** `<type>:<local key>` of the subject local entity. */
  readonly subjectLocal: string
  readonly predicate: string
  /** `<type>:<local key>` of the object local entity, for relations. */
  readonly objectLocal?: string
  /** The value key, for properties. */
  readonly valueKey?: string
  readonly qualifierKey: string
  /** `table`, `contract`, `responsibility`. */
  readonly extractorKind: string
  readonly ontologyVersion: number
}

export function claimId(identity: ClaimIdentity): string {
  if ((identity.objectLocal === undefined) === (identity.valueKey === undefined)) {
    throw new Error("claimId: a claim has either an object or a value")
  }
  return `kcl_${hashParts([
    "knowledge-claim@1", identity.tenant, identity.entryId, identity.subjectLocal, identity.predicate,
    identity.objectLocal === undefined ? "v" : "o", identity.objectLocal ?? identity.valueKey ?? "", identity.qualifierKey,
    identity.extractorKind, String(identity.ontologyVersion),
  ]).slice(0, 32)}`
}

/** The hash of a quote, as `memory_provenance.quote_hash` (`memory/provenance.ts`), so its re-anchoring can be reused. */
export function quoteHash(quote: string): string {
  return createHash("sha256").update(quote, "utf8").digest("hex")
}
