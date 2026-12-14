import type { Queryable } from "@mirabase/database"
import { expect, test } from "vitest"

import { ENTITY_FACT_SCAN } from "../cloud-api/knowledge-entities.js"
import { processUntilIdle } from "../ingest.js"
import { keyHeaders } from "./api-key-test-support.js"
import { fileClient } from "./file-test-support.js"
import { openReadWorld } from "./read-root-test-support.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"

const ENTITY = "ent_0123456789abcdef0123456789abcdef"

// One open claim and observation per fact. Seed in bulk so the regression exercises the real cap without
// thousands of worker jobs. The first spelling seen in the tenant must never name another Space's result.
async function seed(db: Queryable, entry: string, count: number, name: string, seen: string) {
  await db.query(
    `WITH batch AS (
       SELECT 'distill:' || $2 || ':' || i AS id FROM generate_series(1, $3::int) AS i
     ), facts_written AS (
       INSERT INTO facts (id, tenant, kind, statement)
       SELECT id, $1, 'decision', $4::text FROM batch
     ), observations_written AS (
       INSERT INTO observations (id, tenant, entry_id, observed_at, extraction_activity)
       SELECT 'obs_' || id, $1, $2, $5, 'test' FROM batch
     ), mentions_written AS (
       INSERT INTO entity_mentions (id, tenant, entity_id, observation_id, surface_text, extraction_activity)
       SELECT 'men_' || id, $1, $6, 'obs_' || id, $4, 'test' FROM batch
     ), claims_written AS (
       INSERT INTO claims (id, tenant, source_fact_id, statement, content_hash, typing, predicate,
                           polarity, modality, explicitness, extraction_activity)
       SELECT 'cl_' || id, $1, id, $4, md5(id), 'typed', jsonb_build_object('subject', $4::text),
              'positive', 'stated', 'explicit', 'test' FROM batch
     ), evidence_written AS (
       INSERT INTO claim_evidence (tenant, claim_id, observation_id)
       SELECT $1, 'cl_' || id, 'obs_' || id FROM batch
     )
     INSERT INTO entry_distillations (tenant, entry_id, version_id, content_hash, fingerprint, fact_ids)
     SELECT $1, $2, current_version_id, 'test', 'test', ARRAY(SELECT id FROM batch) FROM entries WHERE id = $2`,
    [TREE_TENANT, entry, count, name, seen, ENTITY],
  )
}

test("out-of-scope facts cannot crowd a visible entity out of detail, including when a key narrows the Space", async () => {
  const { app, fixture, admin: owner, carol } = await openReadWorld({
    env: { MIRABASE_KNOWLEDGE_MAP: "on", MIRABASE_AUTO_DISTILL: "off" },
  })
  try {
    const other = await app.request("/v2/spaces", { method: "POST", headers: keyHeaders(owner.token), body: JSON.stringify({ name: "other" }) })
    expect(other.status, await other.clone().text()).toBe(201)
    const write = async (space: string) => {
      const file = await fileClient(app, () => owner.token, `/v2/spaces/${space}/files`).write("/orion.md", "Orion and ORION")
      return { space, entry: file.entry.id }
    }
    const a = await write(TREE_SPACE), b = await write((await other.json() as { id: string }).id)
    await processUntilIdle(fixture.engine)
    // The out-of-scope entry owns all of the first 5,000 ids, but the visible fact is the newest one.
    const [hidden, visible] = a.entry < b.entry ? [a, b] : [b, a]
    await fixture.admin.query(
      `INSERT INTO canonical_entities (id, tenant, entity_type, display_name, normalized_name, normalizer_version)
       VALUES ($1, $2, 'term', 'ORION', 'orion', 'test')`, [ENTITY, TREE_TENANT],
    )
    await seed(fixture.admin, hidden.entry, ENTITY_FACT_SCAN, "ORION", "2025-01-01T00:00:00Z")
    await seed(fixture.admin, visible.entry, 1, "Orion", "2026-01-01T00:00:00Z")
    // The visibility join can see more than one capture of the same version. Its fact still counts once.
    await fixture.admin.query(
      `INSERT INTO captures (id, version_id, kind, l0_path)
       SELECT 'extra_capture', latest_version_id, 'file', '/orion.md' FROM entries WHERE id = $1`, [visible.entry],
    )
    await fixture.admin.query("ANALYZE facts, claims, claim_evidence, observations, entity_mentions, entry_distillations, entries")
    const key = await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [visible.space] })
    const detail = async (token: string, query = "") => {
      const response = await app.request(`/v2/knowledge/entities/${ENTITY}${query}`, { headers: keyHeaders(token) })
      expect(response.status, await response.clone().text()).toBe(200)
      return await response.json()
    }
    const scoped = await detail(key.token)
    expect(scoped).toMatchObject({
      name: "Orion", fact_count: 1, facts: [{ space_id: visible.space, text: "Orion", source: { entry_id: visible.entry } }],
    })
    expect(await detail(owner.token, `?space_id=${visible.space}`)).toEqual(scoped)
    expect(await detail(owner.token, "?limit=1")).toMatchObject({
      fact_count: ENTITY_FACT_SCAN, facts: [{ space_id: visible.space, text: "Orion" }],
    })
    // Carol can only read /team in the first Space. Neither /orion.md is in her read root.
    expect((await app.request(`/v2/knowledge/entities/${ENTITY}`, { headers: keyHeaders(carol.token) })).status).toBe(404)
    // The mention still exists, but the current entry no longer vouches for this fact.
    await fixture.admin.query("UPDATE entry_distillations SET fact_ids = '{}' WHERE entry_id = $1", [visible.entry])
    expect((await app.request(`/v2/knowledge/entities/${ENTITY}`, { headers: keyHeaders(key.token) })).status).toBe(404)
  } finally {
    await fixture.close()
  }
})
