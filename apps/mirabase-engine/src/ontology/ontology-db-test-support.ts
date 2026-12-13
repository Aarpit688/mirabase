import { randomBytes } from "node:crypto"

import type { Queryable } from "../db/db-contract.js"
import type { EntryScope } from "./identity-store.js"

/**
 * Database fixtures of the ontology tests: a tenant of their own per run, Spaces, entries with a published, indexed
 * current version, and an `EntryScope` that admits an explicit set of entries (the caller's read predicate, which the
 * request path builds from the caller's credentials).
 */

export const testTenant = (name: string): string => `${name}-${randomBytes(4).toString("hex")}`

export async function seedSpace(db: Queryable, tenant: string, space: string): Promise<void> {
  await db.query("INSERT INTO collections (id, tenant, name) VALUES ($1, $2, $1)", [space, tenant])
}

/** An entry whose current version `version` is published and indexed. */
export async function seedEntry(db: Queryable, tenant: string, space: string, entry: string, version: string): Promise<void> {
  await db.query("INSERT INTO entries (id, tenant, collection_id, input_hash, write_intent, source_type) VALUES ($1, $2, $3, $1, 'append', 'file')", [entry, tenant, space])
  await setCurrentVersion(db, entry, version)
}

export async function setCurrentVersion(db: Queryable, entry: string, version: string): Promise<void> {
  await db.query("INSERT INTO versions (id, entry_id, status) VALUES ($1, $2, 'published')", [version, entry])
  await db.query("UPDATE entries SET current_version_id = $2 WHERE id = $1", [entry, version])
}

/** The caller reads exactly these entries. */
export function readableEntries(ids: readonly string[]): EntryScope {
  return {
    sql: (params, alias) => {
      params.push([...ids])
      return `${alias}.id = ANY($${String(params.length)}::text[])`
    },
  }
}
