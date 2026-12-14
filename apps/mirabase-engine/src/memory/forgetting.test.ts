import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"

import { sweepMemoryLifecycle } from "../cloud-api/memory-lifecycle-sweep.js"
import { createEngine, type Engine } from "../engine.js"
import { findSupersededEntries, resolveForgettingPolicy } from "./forgetting.js"

const policy = resolveForgettingPolicy({ MIRABASE_MEMORY_STALE_GRACE_MINUTES: "60" })
let engine: Engine
let root: string

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "mirabase-forgetting-"))
  engine = await createEngine({ l0Dir: root, env: { MIRABASE_EMBEDDING: "hash" } })
})

afterEach(async () => {
  await engine.db.close()
  rmSync(root, { recursive: true, force: true })
})

test("a full batch of supported memories cannot starve the next entry's expired memory", async () => {
  const { db, tenant } = engine
  // Each of the first 100 entries has one old stale quote. A second source keeps the fact from retirement:
  // live here, recently stale here, live elsewhere, or stale elsewhere. Only the last entry is due.
  await db.query(
    `INSERT INTO entries (tenant, id, input_hash, write_intent)
     SELECT $1, 'blocked-' || i, 'hash', 'append' FROM generate_series(1, 100) AS i
     UNION ALL VALUES ($1, 'other', 'hash', 'append'), ($1, 'z-due', 'hash', 'append')`, [tenant],
  )
  await db.query(
    `INSERT INTO facts (tenant, id, kind, statement)
     SELECT tenant, 'distill:' || id || ':fact', 'summary', 'from ' || id
       FROM entries WHERE tenant = $1 AND id <> 'other'`, [tenant],
  )
  await db.query(
    `INSERT INTO memory_provenance (tenant, memory_kind, memory_id, entry_id, quote_hash, state, state_changed_at)
     SELECT tenant, 'fact', id, split_part(id, ':', 2), repeat('a', 64), 'stale', now() - interval '2 hours'
       FROM facts WHERE tenant = $1
     UNION ALL
     SELECT $1, 'fact', 'distill:blocked-' || i || ':fact',
            CASE WHEN i % 4 < 2 THEN 'blocked-' || i ELSE 'other' END, repeat('b', 64),
            CASE WHEN i % 2 = 0 THEN 'live' ELSE 'stale' END,
            CASE WHEN i % 4 = 1 THEN now() ELSE now() - interval '2 hours' END
       FROM generate_series(1, 100) AS i`, [tenant],
  )
  const report = await sweepMemoryLifecycle(engine, { policy, skipSlowRules: true })
  expect(report.superseded).toBe(1)
  expect((await db.query("SELECT id FROM facts WHERE status = 'deleted'")).rows).toEqual([{ id: "distill:z-due:fact" }])
  expect((await db.query("SELECT entry_id, reason FROM memory_provenance WHERE state = 'retired'")).rows)
    .toEqual([{ entry_id: "z-due", reason: "superseded_version" }])
  expect(await findSupersededEntries(db, policy, 1)).toEqual([])
})

test("only a live owning entry takes a slot, and support for another fact on it does not hide a due fact", async () => {
  const { db, tenant } = engine
  await db.query(
    `INSERT INTO entries (tenant, id, input_hash, write_intent, deleted)
     SELECT $1, id, 'hash', 'append', id = 'deleted'
       FROM unnest(ARRAY['deleted', 'foreign', 'malformed', 'z-mixed']) AS id`, [tenant],
  )
  await db.query(
    `INSERT INTO memory_provenance (tenant, memory_kind, entry_id, memory_id, quote_hash, state, state_changed_at)
     SELECT $1, 'fact', entry_id, memory_id, repeat(hash, 64), state, now() - interval '2 hours'
       FROM (VALUES ('deleted', 'distill:deleted:old', 'a', 'stale'),
                    ('foreign', 'distill:other:old', 'a', 'stale'),
                    ('malformed', 'distill:malformed:', 'a', 'stale'),
                    ('z-mixed', 'distill:z-mixed:kept', 'a', 'stale'),
                    ('z-mixed', 'distill:z-mixed:kept', 'b', 'live'),
                    ('z-mixed', 'distill:z-mixed:old:revision', 'a', 'stale'))
         AS sources(entry_id, memory_id, hash, state)`, [tenant],
  )
  expect(await findSupersededEntries(db, policy, 1)).toEqual([{ tenant, entryId: "z-mixed" }])
  expect((await sweepMemoryLifecycle(engine, { policy, skipSlowRules: true })).superseded).toBe(1)
  expect((await db.query("SELECT memory_id FROM memory_provenance WHERE state = 'retired'")).rows)
    .toEqual([{ memory_id: "distill:z-mixed:old:revision" }])
})
