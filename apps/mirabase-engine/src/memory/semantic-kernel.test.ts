import type { QueryResult, Transaction } from "@mirabase/database"
import { expect, test, vi } from "vitest"

import { distilledFactId, entryIdOfDistilledFact } from "../memory-model/distilled-facts.js"
import type { MemoryFactInput } from "../memory-model/facts.js"
import { claimContentHash, dualWriteSemanticKernel, semanticQuoteHash, stableClaimId, stableObservationId } from "./semantic-kernel.js"

const tenant = "tenant-a"
const fact: MemoryFactInput = {
  id: distilledFactId("ent_a", "w1:c"), kind: "profile", statement: "I live in Berlin.",
  sources: [{ rawEventId: "ent_a", quote: "Berlin" }],
}

test("distilled fact, claim and observation identities remain compatible with stored rows", () => {
  expect(fact.id).toBe("distill:ent_a:w1:c")
  expect(entryIdOfDistilledFact(fact.id)).toBe("ent_a")
  const hash = claimContentHash(fact)
  expect(stableClaimId(tenant, fact.id, hash, 1)).toBe("claim_d5b7135f70bb5bcf2671c0277bee927f")
  expect(stableObservationId(tenant, "ent_a", semanticQuoteHash("Berlin"))).toBe("obs_024444daf84bd314c3b4c4e65da6854b")
})

function projection(status: "active" | "deleted") {
  const tx: Transaction = {
    async query<Row>(): Promise<QueryResult<Row>> { return { rows: [] } },
    async exec() { return [] },
  }
  const query = vi.spyOn(tx, "query").mockImplementation(async (sql) => {
    if (sql.includes("FROM facts")) return { rows: [{ id: fact.id, status }] }
    if (sql.includes("FROM entries")) return { rows: [{ id: "ent_a", created_at: "2026-01-01" }] }
    if (sql.startsWith("SELECT id FROM claims")) return { rows: [{ id: "previous" }, { id: "current" }] }
    if (sql.includes("FROM claims")) {
      return { rows: [{ id: "previous", source_fact_id: fact.id, content_hash: "old", recorded_to: null }] }
    }
    return { rows: [] }
  })
  return { tx, query }
}

test("a new claim revises the previous one in the same transaction and cites the source", async () => {
  const { tx, query } = projection("active")
  await dualWriteSemanticKernel(tx, tenant, [fact])
  const id = stableClaimId(tenant, fact.id, claimContentHash(fact), 0)
  const link = query.mock.calls.find(([sql]) => sql.startsWith("INSERT INTO claim_links"))
  expect(link?.[1]?.slice(1)).toEqual([tenant, "updates", id, "previous", "fact-revision", "1", JSON.stringify({ sourceFactId: fact.id })])
  expect(query.mock.calls.find(([sql]) => sql.startsWith("INSERT INTO claim_evidence"))?.[1]).toEqual([
    id, stableObservationId(tenant, "ent_a", semanticQuoteHash("Berlin")), tenant,
  ])
})

test("a stale backfill closes the existing claim when the locked fact is already deleted", async () => {
  const { tx, query } = projection("deleted")
  await dualWriteSemanticKernel(tx, tenant, [fact])
  expect(query.mock.calls[0]).toEqual([expect.stringContaining("FOR UPDATE"), [tenant, [fact.id]]])
  expect(query.mock.calls.find(([sql]) => sql.startsWith("UPDATE claims"))?.[1]).toEqual(["previous", tenant])
  expect(query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO"))).toBe(false)
})
