import type { IdentityKeyKind } from "./model.js"
import { normalizeText } from "./values.js"

/**
 * Names and local keys of the ontology layer (ontology design P0b, sections 2.1 and 3.1).
 *
 * `nameKey` is the comparison key of a name. It is the same function as `normalizeEntityName`
 * (`consolidation/entity-identity.ts`, which `canonical_entities` keys `term` entities by): the domain layer may not import
 * a pipeline, so it is written again here and `local-key.test.ts` holds the two to the same output.
 *
 * `localKey` is the deterministic key of a local entity within its entry: the same thing in a new version of the same
 * file gets the same key, so `(tenant, entry, type, local key)` keeps its surrogate id. An identity key wins over a row
 * of a table, and a row over a name: the contract number names a contract whatever its title says, and two rows of a
 * table with the same name are two people unless a key says otherwise.
 */
export function nameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()
}

export type LocalKeyInput = {
  readonly identityKey?: { readonly kind: IdentityKeyKind; readonly value: string }
  /**
   * The value of the confirmed primary-key column of a table row and the sheet it is in. Rows are matched across
   * versions of the file by this value, not by their position, so an inserted row does not shift the ids of the rows
   * below it (design section 6.1).
   */
  readonly primaryKey?: { readonly sheet: number; readonly value: string }
  /** Sheet and row of the table row the entity is (0-based), for entities read from a table. */
  readonly tableRow?: { readonly sheet: number; readonly row: number }
  readonly name?: string
}

export function localKey(input: LocalKeyInput): string {
  if (input.identityKey !== undefined) {
    const value = normalizeText(input.identityKey.value)
    if (value !== "") return `k:${input.identityKey.kind}:${value}`
  }
  if (input.primaryKey !== undefined) {
    const { sheet, value } = input.primaryKey
    if (!Number.isInteger(sheet) || sheet < 0) throw new Error("localKey: a sheet is a non-negative integer")
    const key = normalizeText(value)
    if (key !== "") return `p:${String(sheet)}:${key}`
  }
  if (input.tableRow !== undefined) {
    const { sheet, row } = input.tableRow
    if (!Number.isInteger(sheet) || sheet < 0 || !Number.isInteger(row) || row < 0) throw new Error("localKey: a table row is two non-negative integers")
    return `r:${String(sheet)}:${String(row)}`
  }
  const name = input.name === undefined ? "" : nameKey(input.name)
  if (name === "") throw new Error("localKey: an entity needs an identity key, a table row or a name")
  return `n:${name}`
}
