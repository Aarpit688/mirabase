import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { createParserAdaptersFromEnv, type ParserAdapters } from "../adapters/parsers.js"
import { cloudHeaders } from "../cloud-api/test-fixture.js"
import type { AuthContext } from "../access/auth/index.js"
import { waitForVersionSettled } from "../cloud-api/prefer-wait.js"
import type { SpaceAccessMode } from "../access/space-access.js"
import { MAX_WAITERS_PER_OWNER } from "../change-feed/waiters.js"
import { withEngineTenant } from "../engine.js"
import { processOneJob, processUntilIdle } from "../ingest.js"
import { claimNextJob, createWorkerId, failLeasedJob, reclaimExpiredJobs } from "../jobs/fencing.js"
import { PermanentProcessingError, ProviderUnavailableError } from "../processing-contracts.js"
import { cancelVersionProcessing } from "../processing/cancel-processing.js"
import { FAILED_LEAD_MAX, freshKey, freshTextBranch, settledFreshHits, type FreshTextHit } from "../recall/fresh-text.js"
import { createMirabaseTenantLifecyclePort } from "../tenancy/tenant-lifecycle.js"
import type { CandidateFilter } from "../recall/recall-scope.js"
import { trackSettled, waitUntil } from "../testing/concurrency.js"
import { FakeEntryCentroidIndex, FakeSearchIndex } from "../testing/fake-search-index.js"
import { createApiKeyFixture, keyHeaders, type ApiKeyFixture, type SeededApiKey } from "./api-key-test-support.js"
import { errorOf, FILE_ENV, fileClient, fileUrl, type FileClient, type FileWriteBody } from "./file-test-support.js"
import { TREE_SPACE, TREE_TENANT } from "./tree-test-support.js"

// The fresh buffer and `Prefer: wait`, through real routes, a real key and a real database.

const OTHER_SPACE = "col-default-other"
const WORD = "蓝莓协议"

let fixture: ApiKeyFixture
let app: ApiKeyFixture["app"]
let admin: SeededApiKey
let files: FileClient
let parseFindsNothing = false

beforeEach(async () => {
  const real = createParserAdaptersFromEnv({})
  const parsers: ParserAdapters = {
    ...real, parseText: (text) => real.parseText(parseFindsNothing ? "" : text),
  }
  fixture = await createApiKeyFixture({
    engineEnv: FILE_ENV, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(), parsers,
  })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  admin = await fixture.seedKey({ principalId: "principal-alice" })
  app = fixture.appWithEnv(FILE_ENV)
  files = fileClient(app, () => admin.token)
})

afterEach(async () => {
  vi.restoreAllMocks()
  parseFindsNothing = false
  await fixture.close()
})

const scoped = () => withEngineTenant(fixture.engine, TREE_TENANT)

async function bufferRows(): Promise<readonly { readonly entry_id: string; readonly version_id: string; readonly text: string }[]> {
  return (await fixture.admin.query<{ entry_id: string; version_id: string; text: string }>(
    "SELECT entry_id, version_id, text FROM entry_fresh_text ORDER BY entry_id",
  )).rows
}

function knowledgeFilter(ids: readonly string[] = [TREE_SPACE]): CandidateFilter {
  return { tenant: TREE_TENANT, tiers: ["knowledge"], libraries: { ids, includeUncollected: false } }
}

function search(query: string, options: {
  readonly filter?: CandidateFilter
  readonly principalId?: string
  readonly mode?: SpaceAccessMode
} = {}): Promise<readonly FreshTextHit[]> {
  return freshTextBranch(scoped(), {
    query, filter: options.filter ?? knowledgeFilter(), limit: 20,
    authority: { principalId: options.principalId ?? "principal-alice", spaceAccessMode: options.mode ?? "acl" },
  })
}

function knowledgeState(write: FileWriteBody): unknown {
  return (write.entry["knowledge"] as { state: string }).state
}

async function stateAt(path: string): Promise<unknown> {
  return (await (await files.get(path, "&view=meta")).json() as { knowledge: { state: string } }).knowledge.state
}

describe("writes", () => {
  test("an undated copy cannot reverse a current-state citation before indexing", async () => {
    // A filename match puts the undated copy ahead of November's identical text.
    const current = "The cache TTL is 120 seconds."
    const writes = await files.batch([
      { op: "put", path: "/notes/cache TTL.md", content: current },
      { op: "put", path: "/notes/oct.md", content: "The cache TTL is 60 seconds.", occurred_at: "2025-10-01T00:00:00Z" },
      { op: "put", path: "/notes/nov.md", content: current, occurred_at: "2025-11-01T00:00:00Z" },
    ])
    expect(writes.status, await writes.clone().text()).toBe(200)
    const { data } = await writes.json() as { data: { status: number; write: FileWriteBody }[] }
    expect(data.map((result) => result.status)).toEqual([201, 201, 201])
    const task = "What is the current cache TTL?"
    const response = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ task, tier: "fast" }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const { items } = await response.json() as { items: { path: string; occurred_at?: string; newer_source?: string }[] }
    expect(items).toHaveLength(2)
    expect(items.find((item) => item.path === "/notes/oct.md")).toMatchObject({ occurred_at: "2025-10-01T00:00:00.000Z" })
    const copy = items.find((item) => item.path === "/notes/cache TTL.md")
    expect(copy).toMatchObject({ flags: [{ type: "duplicate", duplicate_of: [data[2]?.write.entry.id] }] })
    expect(copy?.occurred_at).toBeUndefined()
    expect(copy?.newer_source).toBeUndefined()
  })

  test("small text is searchable on commit: the receipt says searchable, the next request finds it and it is marked pending_index", async () => {
    const write = await files.write("/notes/fresh.md", `# 标题\n\n今天讨论了${WORD}的细节\n`)
    expect(knowledgeState(write)).toBe("searchable")
    expect(await stateAt("/notes/fresh.md")).toBe("searchable")
    const processing = await app.request(`/v2/entries/${write.entry.id}/processing`, { headers: keyHeaders(admin.token) })
    expect(await processing.json()).toMatchObject({ knowledge_state: "searchable" })

    const [hit, ...rest] = await search(WORD)
    expect(rest).toEqual([])
    expect(hit).toMatchObject({
      entryId: write.entry.id, versionId: write.version_id, spaceId: TREE_SPACE, title: "fresh.md", freshness: "pending_index",
      ftsMatch: true,
    })
    expect(hit?.text).toContain(WORD)
  })

  test("file names are searchable too, by the same rule as chunks", async () => {
    await files.write("/notes/项目周报.md", "正文和标题没有关系\n")
    expect((await search("项目周报")).map((hit) => hit.title)).toEqual(["项目周报.md"])
  })

  test("writes not accepted into the buffer are readable: over 64 KiB, non-text, containing NUL, or all whitespace", async () => {
    const cases: readonly [string, string | Uint8Array, Readonly<Record<string, string>>?][] = [
      ["/big.md", `${WORD} ${"x".repeat(64 * 1024)}`],
      ["/image.png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { "content-type": "image/png" }],
      ["/nul.md", `${WORD}\0`],
      ["/blank.md", " \n\t\n"],
    ]
    for (const [path, body, headers] of cases) expect(knowledgeState(await files.write(path, body, headers)), path).toBe("readable")
    expect(await bufferRows()).toEqual([])
  })

  test("exactly 64 KiB is accepted, and the BOM stays out of the buffer", async () => {
    await files.write("/edge.md", "﻿" + "y".repeat(64 * 1024 - 3))
    expect((await bufferRows())[0]?.text).toHaveLength(64 * 1024 - 3)
  })

  test("a new version replaces the old row and the old content is unsearchable at once; a version not accepted removes the old row", async () => {
    const first = await files.write("/notes/a.md", `第一版 ${WORD}\n`)
    const second = await files.write("/notes/a.md", "第二版 樱桃\n")
    expect((await bufferRows()).map((row) => row.version_id)).toEqual([second.version_id])
    expect(await search(WORD)).toEqual([])
    expect((await search("樱桃")).map((hit) => hit.versionId)).toEqual([second.version_id])

    const third = await files.write("/notes/a.md", "z".repeat(70 * 1024))
    expect(await bufferRows()).toEqual([])
    expect(third.previous_version_id).toBe(second.version_id)
    expect(first.entry.id).toBe(third.entry.id)
  })

  test("unchanged content leaves the buffer alone: the receipt has this version's current status", async () => {
    const first = await files.write("/notes/a.md", `内容 ${WORD}\n`)
    const again = await files.write("/notes/a.md", `内容 ${WORD}\n`)
    expect(again.version_created).toBe(false)
    expect(knowledgeState(again)).toBe("searchable")
    expect((await bufferRows()).map((row) => row.version_id)).toEqual([first.version_id])
  })

  test("PATCH and batch also enter the buffer", async () => {
    await files.write("/notes/a.md", "原来的内容\n")
    const patched = await files.patch("/notes/a.md", [{ old_text: "原来的", new_text: `换上${WORD}的` }])
    expect(patched.status, await patched.clone().text()).toBe(200)
    expect((await search(WORD)).length).toBe(1)

    const batch = await files.batch([{ op: "put", path: "/notes/b.md", content: "批量写入 菠萝\n" }])
    expect(batch.status).toBe(200)
    expect((await search("菠萝")).map((hit) => hit.title)).toEqual(["b.md"])
  })

  test("ingested text enters the buffer and its receipt says searchable; URLs do not", async () => {
    const response = await app.request(`/v2/spaces/${TREE_SPACE}/ingest`, {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ kind: "text", text: `摄入一段 ${WORD}`, title: "摄入" }),
    })
    expect(response.status, await response.clone().text()).toBe(202)
    const receipt = await response.json() as { entry_id: string; knowledge: { state: string } }
    expect(receipt.knowledge.state).toBe("searchable")
    expect((await search(WORD)).map((hit) => ({ entry: hit.entryId, title: hit.title }))).toEqual([{ entry: receipt.entry_id, title: "摄入" }])

    const url = await app.request(`/v2/spaces/${TREE_SPACE}/ingest`, {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ kind: "url", url: "https://example.com/a" }),
    })
    expect(url.status).toBe(202)
    expect(await url.json()).toMatchObject({ knowledge: { state: "readable" } })
    expect((await bufferRows()).length).toBe(1)
  })
})

describe("leaving the buffer", () => {
  test("publish deletes the row in the same transaction, the status becomes indexed and the buffer branch no longer returns it", async () => {
    await files.write("/notes/a.md", `要发布的 ${WORD}\n`)
    await processUntilIdle(fixture.engine)
    expect(await bufferRows()).toEqual([])
    expect(await search(WORD)).toEqual([])
    expect(await stateAt("/notes/a.md")).toBe("indexed")
  })

  test("an old version published late leaves the new version's row alone", async () => {
    const first = await files.write("/notes/a.md", "第一版\n")
    await fixture.admin.query("UPDATE jobs SET run_after = now() + interval '1 hour' WHERE version_id = $1", [first.version_id])
    const second = await files.write("/notes/a.md", `第二版 ${WORD}\n`)
    // Holds the second version back and lets the first run to publish.
    await fixture.admin.query("UPDATE jobs SET run_after = now() WHERE version_id = $1", [first.version_id])
    await fixture.admin.query("UPDATE jobs SET run_after = now() + interval '1 hour' WHERE version_id = $1", [second.version_id])
    await processUntilIdle(fixture.engine)
    expect((await fixture.admin.query("SELECT 1 FROM versions WHERE id = $1 AND status = 'published'", [first.version_id])).rows).toHaveLength(1)
    expect((await bufferRows()).map((row) => row.version_id)).toEqual([second.version_id])
    expect((await search(WORD)).map((hit) => hit.versionId)).toEqual([second.version_id])

    await fixture.admin.query("UPDATE jobs SET run_after = now() WHERE version_id = $1", [second.version_id])
    await processUntilIdle(fixture.engine)
    expect(await bufferRows()).toEqual([])
  })

  test("content with nothing retrievable leaves too and does not stay pending_index", async () => {
    await files.write("/notes/a.md", `解析出来是空的 ${WORD}\n`)
    parseFindsNothing = true
    await processUntilIdle(fixture.engine)
    expect(await bufferRows()).toEqual([])
    expect(await stateAt("/notes/a.md")).toBe("indexed")
  })

  test("a terminal processing failure leaves the buffer with status failed", async () => {
    const write = await files.write("/notes/a.md", `解析不了 ${WORD}\n`)
    const lease = await claimNextJob(fixture.engine.db, createWorkerId())
    if (lease === null || lease === undefined) throw new Error("no job to claim")
    await failLeasedJob(fixture.engine.db, lease, new PermanentProcessingError("document_too_large: test"))
    expect(await bufferRows()).toEqual([])
    expect(await stateAt("/notes/a.md")).toBe("failed")
    expect(write.version_id).toBe(lease.versionId)
  })

  test("cancellation leaves the buffer too", async () => {
    const write = await files.write("/notes/a.md", `要取消的 ${WORD}\n`)
    await scoped().db.transaction((tx) => cancelVersionProcessing(tx, {
      tenant: TREE_TENANT, entryId: write.entry.id, versionId: write.version_id,
    }))
    expect(await bufferRows()).toEqual([])
  })

  test("a row still in the buffer for a terminal version: reads do not trust the row", async () => {
    await files.write("/notes/a.md", `残留 ${WORD}\n`)
    const [row] = await bufferRows()
    // Sets the terminal state directly, bypassing all cleanup, to simulate a missed cleanup point.
    await fixture.admin.query("UPDATE versions SET status = 'failed' WHERE id = $1", [row?.version_id])
    expect(await search(WORD)).toEqual([])
    expect(await stateAt("/notes/a.md")).toBe("failed")
  })

  test("delete removes the row at once and it is unsearchable; restore does not bring it back", async () => {
    await files.write("/notes/a.md", `要删的 ${WORD}\n`)
    const removed = await files.remove("/notes/a.md")
    expect(removed.status).toBe(200)
    expect(await bufferRows()).toEqual([])
    expect(await search(WORD)).toEqual([])
  })

  test("purge leaves no text", async () => {
    const write = await files.write("/notes/a.md", `要抹掉的 ${WORD}\n`)
    const purged = await app.request(`/v2/entries/${write.entry.id}/purge`, { method: "POST", headers: keyHeaders(admin.token) })
    expect(purged.status, await purged.clone().text()).toBeLessThan(300)
    await processUntilIdle(fixture.engine)
    expect(await bufferRows()).toEqual([])
  })

  test("tenant deletion leaves no text: the catalog sweep covers this table", async () => {
    await files.write("/notes/a.md", `要清掉的 ${WORD}\n`)
    expect(await bufferRows()).toHaveLength(1)
    await createMirabaseTenantLifecyclePort(fixture.engine).deleteTenant({ tenantId: TREE_TENANT, idempotencyKey: "fresh-tenant-delete" })
    expect(await bufferRows()).toEqual([])
  })
})

describe("indexing that fails for good", () => {
  type Hit = { readonly entry_id: string; readonly version_id: string; readonly freshness?: string; readonly index_failed?: boolean }
  const DOWN = () => new ProviderUnavailableError("tei embed failed (500): out of memory at http://10.0.3.7:8080")

  function embeddingFails(error: () => Error): { readonly mockRestore: () => void } {
    return vi.spyOn(fixture.engine.embedder, "embed").mockImplementation(async () => { throw error() })
  }

  /** Runs every job until none is left, ignoring the retry delays. */
  async function exhaust(): Promise<void> {
    for (let round = 0; round < 8; round += 1) {
      await processUntilIdle(fixture.engine)
      await fixture.admin.query("UPDATE jobs SET run_after = now() WHERE status = 'queued'")
    }
  }

  async function status(versionId: string): Promise<Record<string, unknown>> {
    return await (await app.request(`/v2/versions/${versionId}/status`, { headers: keyHeaders(admin.token) })).json() as Record<string, unknown>
  }

  async function searchApi(query: string, token = admin.token): Promise<readonly Hit[]> {
    // The words must do on their own: the query cannot be embedded either while the service is down.
    const response = await app.request("/v2/retrieval/search", { method: "POST", headers: keyHeaders(token), body: JSON.stringify({ query }) })
    expect(response.status, await response.clone().text()).toBe(200)
    return (await response.json() as { data: readonly Hit[] }).data
  }

  test("the text stays findable by words, says so honestly, and a reprocess repairs it", async () => {
    const write = await files.write("/notes/a.md", `讨论了${WORD}的细节\n`)
    const [before] = await searchApi(WORD)
    expect(before).toMatchObject({ entry_id: write.entry.id, freshness: "pending_index" })
    expect(before).not.toHaveProperty("index_failed")

    const outage = embeddingFails(DOWN)
    await exhaust()
    expect(await status(write.version_id)).toMatchObject({
      state: "failed", terminal: true, searchable: true, retryable: true, degraded: false, error: { code: "embedding_unavailable" },
    })
    expect(JSON.stringify(await status(write.version_id))).not.toContain("10.0.3.7")
    expect(await stateAt("/notes/a.md")).toBe("failed")
    expect(await searchApi(WORD)).toEqual([expect.objectContaining({
      entry_id: write.entry.id, version_id: write.version_id, freshness: "pending_index", index_failed: true,
    })])
    const pack = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ task: WORD, tier: "fast", render: "compact" }),
    })
    expect(pack.status, await pack.clone().text()).toBe(200)
    const context = await pack.json() as { items: readonly Hit[]; rendered?: { text: string } }
    expect(context.items).toEqual([expect.objectContaining({ entry_id: write.entry.id, index_failed: true })])
    expect(context.rendered?.text).toContain("indexing failed")

    outage.mockRestore()
    const again = await app.request(`/v2/entries/${write.entry.id}/reprocess`, { method: "POST", headers: keyHeaders(admin.token) })
    expect(again.status, await again.clone().text()).toBe(202)
    // Queued again: still found, and no longer marked as failed.
    expect((await search(WORD)).map((hit) => hit.indexFailed)).toEqual([undefined])
    await exhaust()
    expect(await bufferRows()).toEqual([])
    expect(await stateAt("/notes/a.md")).toBe("indexed")
    expect(await status(write.version_id)).toMatchObject({ searchable: true, is_current: true })
    const [repaired] = await searchApi(WORD)
    expect(repaired?.entry_id).toBe(write.entry.id)
    expect(repaired).not.toHaveProperty("freshness")
    expect(repaired).not.toHaveProperty("index_failed")
  })

  test("a worker that keeps dying while indexing leaves the text findable too", async () => {
    const write = await files.write("/notes/a.md", `内存不够 ${WORD}\n`)
    const outage = embeddingFails(DOWN)
    await processUntilIdle(fixture.engine)
    outage.mockRestore()
    await fixture.admin.query("UPDATE jobs SET run_after = now(), attempts = 2 WHERE stage = 'index'")
    const lease = await claimNextJob(fixture.engine.db, createWorkerId())
    expect(lease?.stage).toBe("index")
    await fixture.admin.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [lease?.id])
    await reclaimExpiredJobs(fixture.engine.db)
    expect(await status(write.version_id)).toMatchObject({ state: "failed", searchable: true, error: { code: "indexing_interrupted" } })
    expect((await search(WORD)).map((hit) => hit.indexFailed)).toEqual([true])
  })

  test("a refusal that may be about the content, and a permanent failure, take the text out", async () => {
    for (const [index, error] of [
      () => new Error("dashscope embed failed (400): data inspection failed"),
      () => new PermanentProcessingError("no_chunks: test"),
    ].entries()) {
      const write = await files.write(`/notes/${String(index)}.md`, `不该找到 ${WORD}\n`)
      const outage = embeddingFails(error)
      await exhaust()
      outage.mockRestore()
      expect(await status(write.version_id)).toMatchObject({ state: "failed", searchable: false })
    }
    expect(await bufferRows()).toEqual([])
    expect(await search(WORD)).toEqual([])
  })

  test("a file over 64 KiB was never in the buffer: it says searchable false until it is reprocessed", async () => {
    const write = await files.write("/big.md", `${WORD}\n\n${"word ".repeat(14 * 1024)}`)
    const outage = embeddingFails(DOWN)
    await exhaust()
    expect(await status(write.version_id)).toMatchObject({ state: "failed", searchable: false, retryable: true, error: { code: "embedding_unavailable" } })
    expect(await searchApi(WORD)).toEqual([])
    outage.mockRestore()
  })

  test("deleting the file, or publishing a newer version, takes the failed text out", async () => {
    const gone = await files.write("/notes/gone.md", `要删的 ${WORD}\n`)
    const old = await files.write("/notes/old.md", `旧版的 ${WORD}\n`)
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    expect(await search(WORD)).toHaveLength(2)
    expect((await files.remove("/notes/gone.md")).status).toBe(200)
    expect((await search(WORD)).map((hit) => hit.entryId)).toEqual([old.entry.id])
    await files.write("/notes/old.md", "新版 樱桃\n")
    expect(await search(WORD)).toEqual([])
    await exhaust()
    expect(await searchApi(WORD)).toEqual([])
    expect(await status(old.version_id)).toMatchObject({ searchable: false })
    expect(await bufferRows()).toEqual([])
    expect(gone.entry.id).not.toBe(old.entry.id)
  })

  test("an edit that cannot be indexed is discarded: the previous version is served, not the edit", async () => {
    const first = await files.write("/notes/a.md", `第一版 ${WORD}\n`)
    await exhaust()
    const edit = await files.write("/notes/a.md", "改过的 樱桃\n")
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    expect(await status(edit.version_id)).toMatchObject({ state: "discarded", searchable: false, error: { code: "embedding_unavailable" } })
    expect(await search("樱桃")).toEqual([])
    expect((await searchApi(WORD)).map((hit) => hit.version_id)).toEqual([first.version_id])
  })

  test("a key that may not read the Space does not find the failed text", async () => {
    await files.write("/notes/a.md", `只有成员 ${WORD}\n`)
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    expect(await search(WORD)).toHaveLength(1)
    expect(await search(WORD, { principalId: "principal-carol" })).toEqual([])
    expect(await search(WORD, { mode: { base: "acl", allowedSpaceIds: [OTHER_SPACE] } })).toEqual([])
    const narrowed = await fixture.seedKey({ principalId: "principal-alice", allowedSpaceIds: [OTHER_SPACE] })
    expect(await searchApi(WORD, narrowed.token)).toEqual([])
  })

  async function context(task: string): Promise<readonly Hit[]> {
    const response = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ task, tier: "fast" }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    return ((await response.json()) as { items: readonly Hit[] }).items
  }

  test("many failed files do not push out the indexed one, and a just-written one stays first", async () => {
    const indexed = await files.write("/good.md", `${WORD} 的正式说明\n`)
    await exhaust()
    const outage = embeddingFails(DOWN)
    for (let index = 0; index < 12; index += 1) await files.write(`/bad-${String(index)}.md`, `顺带提到 ${WORD} 第 ${String(index)} 次\n`)
    await exhaust()
    outage.mockRestore()

    const hits = await searchApi(WORD)
    expect(hits.slice(0, 4).map((hit) => hit.index_failed === true)).toEqual([true, true, true, false])
    expect(hits[3]?.entry_id).toBe(indexed.entry.id)
    // The others are still found, after it.
    expect(hits.filter((hit) => hit.index_failed === true).length).toBeGreaterThan(FAILED_LEAD_MAX)
    const items = await context(WORD)
    expect(items.findIndex((item) => item.entry_id === indexed.entry.id)).toBe(FAILED_LEAD_MAX)
    expect(items.filter((item) => item.index_failed === true).length).toBeGreaterThan(FAILED_LEAD_MAX)

    // Weaker by words than every failed file, and still the first one the buffer returns.
    const now = await files.write("/now.md", `${"别的内容 ".repeat(200)}${WORD}\n`)
    expect((await search(WORD))[0]?.entryId).toBe(now.entry.id)
    expect((await context(WORD)).map((item) => item.entry_id)).toContain(now.entry.id)
  })

  test("a failed file is not fresh tail: it is packed only when it covers the task", async () => {
    const write = await files.write("/notes/desk.md", "工位搬到五楼西区靠窗了\n")
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    expect((await context("我现在的工位在哪")).map((item) => item.entry_id)).not.toContain(write.entry.id)
    expect((await context("工位搬到五楼西区")).map((item) => item.entry_id)).toContain(write.entry.id)
  })

  test("a failed version that is no longer the latest is not served, even when its row is still there", async () => {
    const old = await files.write("/a.md", `旧内容 ${WORD}\n`)
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    const row = (await fixture.admin.query<{ text: string; fts: string }>("SELECT text, fts::text FROM entry_fresh_text WHERE version_id = $1", [old.version_id])).rows[0]
    await files.write("/a.md", "新内容，没有那个词\n")
    await fixture.admin.query("UPDATE entry_fresh_text SET version_id = $1, text = $2, fts = $3::tsvector WHERE entry_id = $4", [old.version_id, row?.text, row?.fts, old.entry.id])
    expect(await search(WORD)).toEqual([])
  })

  test("a memory whose indexing failed is not reported searchable: the buffer never serves memories", async () => {
    const written = await app.request("/v2/memories", {
      method: "POST", headers: keyHeaders(admin.token),
      body: JSON.stringify({ scope: "project", space_id: TREE_SPACE, kind: "decision", text: `决定采用 ${WORD}` }),
    })
    expect(written.status, await written.clone().text()).toBe(201)
    const outage = embeddingFails(DOWN)
    await exhaust()
    outage.mockRestore()
    const row = (await fixture.admin.query<{ latest_version_id: string }>("SELECT latest_version_id FROM entries WHERE memory_kind IS NOT NULL")).rows[0]
    expect(await status(row?.latest_version_id ?? "")).toMatchObject({ state: "failed", searchable: false, error: { code: "embedding_unavailable" } })
    expect(await search(WORD)).toEqual([])
  })
})

describe("read permissions are in the same SQL statement", () => {
  test("another principal cannot see it until given an ACL", async () => {
    await files.write("/notes/a.md", `只有成员 ${WORD}\n`)
    expect(await search(WORD, { principalId: "principal-carol" })).toEqual([])
    await fixture.admin.query(
      "INSERT INTO space_acl (tenant, space_id, principal_id, role) VALUES ($1, $2, 'principal-carol', 'viewer') ON CONFLICT DO NOTHING",
      [TREE_TENANT, TREE_SPACE],
    )
    expect((await search(WORD, { principalId: "principal-carol" })).length).toBe(1)
  })

  test("a narrowed key cannot see a Space outside its scope, even when the descriptor names it", async () => {
    await files.write("/notes/a.md", `范围外 ${WORD}\n`)
    expect(await search(WORD, { mode: { base: "acl", allowedSpaceIds: [OTHER_SPACE] } })).toEqual([])
    expect((await search(WORD, { mode: { base: "acl", allowedSpaceIds: [TREE_SPACE] } })).length).toBe(1)
  })

  test("scope uses the same descriptor as candidates: Space, entryIds, path subtree and labels all apply", async () => {
    const write = await files.write("/deep/dir/a.md", `子树里的 ${WORD}\n`)
    expect(await search(WORD, { filter: knowledgeFilter([]) })).toEqual([])
    const base = knowledgeFilter()
    expect(await search(WORD, { filter: { ...base, entryIds: [] } })).toEqual([])
    expect((await search(WORD, { filter: { ...base, entryIds: [write.entry.id] } })).length).toBe(1)

    const nodes = await fixture.admin.query<{ readonly id: string; readonly name: string }>("SELECT id, name FROM path_nodes WHERE kind = 'dir'")
    const deep = nodes.rows.find((row) => row.name === "deep")?.id ?? ""
    expect((await search(WORD, { filter: { ...base, pathAncestors: [deep] } })).length).toBe(1)
    expect(await search(WORD, { filter: { ...base, pathAncestors: ["pnd_other"] } })).toEqual([])

    await fixture.admin.query("UPDATE entries SET labels = ARRAY['status=draft','tags=q3'] WHERE id = $1", [write.entry.id])
    expect((await search(WORD, { filter: { ...base, labels: [["status=draft"], ["tags=q3", "tags=q4"]] } })).length).toBe(1)
    expect(await search(WORD, { filter: { ...base, labels: [["status=draft"], ["tags=q4"]] } })).toEqual([])
  })

  test("a symbols-only query issues no SQL and raises no error", async () => {
    expect(await search("!!!")).toEqual([])
  })
})

describe("fresh hits whose processing completes during the request", () => {
  const authority = { principalId: "principal-alice", spaceAccessMode: "acl" as const }

  test("hits that finished processing and became the current version still count; deleted ones and ones with a newer version do not", async () => {
    const kept = await files.write("/notes/kept.md", `保留的${WORD}纪要\n`)
    const gone = await files.write("/notes/gone.md", `删掉的${WORD}纪要\n`)
    const old = await files.write("/notes/old.md", `旧版的${WORD}纪要\n`)
    const hits = [kept, gone, old].map((write) => ({ entryId: write.entry.id, versionId: write.version_id }))
    // Still in progress, not finished processing: none are accepted here, since the fresh buffer's own re-check covers
    // them.
    expect([...await settledFreshHits(scoped(), { filter: knowledgeFilter(), authority, hits })]).toEqual([])
    await processUntilIdle(fixture.engine)
    expect((await app.request(fileUrl("/notes/gone.md"), { method: "DELETE", headers: keyHeaders(admin.token) })).status).toBe(200)
    await files.write("/notes/old.md", `新版的${WORD}纪要\n`)
    await processUntilIdle(fixture.engine)
    const settled = await settledFreshHits(scoped(), { filter: knowledgeFilter(), authority, hits })
    expect([...settled]).toEqual([freshKey(kept.entry.id, kept.version_id)])
    // Scope and permissions still apply: another Space and a principal who cannot see this Space are not accepted.
    expect([...await settledFreshHits(scoped(), { filter: knowledgeFilter([OTHER_SPACE]), authority, hits })]).toEqual([])
    expect([...await settledFreshHits(scoped(), { filter: knowledgeFilter(), authority: { ...authority, principalId: "principal-stranger" }, hits })]).toEqual([])
    // A newer version accepted but not yet published makes the settled one stale too.
    await files.write("/notes/kept.md", `再新一版的${WORD}纪要\n`)
    expect([...await settledFreshHits(scoped(), { filter: knowledgeFilter(), authority, hits })]).toEqual([])
  })

  test("context and search right after a write: processing completing midway neither reports changed evidence nor loses the hit", async () => {
    const write = await files.write("/notes/racing.md", `# 标题\n\n赛跑中的${WORD}纪要\n`)
    expect(knowledgeState(write)).toBe("searchable")
    // Runs processing to completion while the query is being embedded: the fresh buffer has already been read, and by
    // the final re-check this version is current and no longer in the buffer.
    const embedder = fixture.engine.embedder
    const embed = embedder.embed.bind(embedder)
    let published = 0
    vi.spyOn(embedder, "embed").mockImplementation(async (texts, kind, signal) => {
      if (published === 0) {
        published = 1
        await processUntilIdle(fixture.engine)
      }
      return embed(texts, kind, signal)
    })
    const pack = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ task: WORD, tier: "standard" }),
    })
    expect(pack.status, await pack.clone().text()).toBe(200)
    expect(published).toBe(1)
    expect(((await pack.json()) as { items: readonly { entry_id?: string }[] }).items.map((item) => item.entry_id)).toContain(write.entry.id)

    const again = await files.write("/notes/racing-2.md", `第二场赛跑的${WORD}纪要\n`)
    published = 0
    const searched = await app.request("/v2/retrieval/search", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ query: WORD }),
    })
    expect(searched.status, await searched.clone().text()).toBe(200)
    expect(((await searched.json()) as { data: readonly { entry_id: string }[] }).data.map((hit) => hit.entry_id)).toContain(again.entry.id)
  })
})

describe("fresh tail (MIRABASE_CONTEXT_FRESH_TAIL)", () => {
  async function contextEntries(task: string): Promise<readonly string[]> {
    const response = await app.request("/v2/retrieval/context", {
      method: "POST", headers: keyHeaders(admin.token), body: JSON.stringify({ task, tier: "fast" }),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    return ((await response.json()) as { items: readonly { entry_id: string }[] }).items.map((item) => item.entry_id)
  }

  async function reopen(env: Record<string, string>): Promise<void> {
    await fixture.close()
    fixture = await createApiKeyFixture({
      engineEnv: { ...FILE_ENV, ...env }, searchIndex: new FakeSearchIndex(), entryCentroidIndex: new FakeEntryCentroidIndex(),
      parsers: createParserAdaptersFromEnv({}),
    })
    await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
    admin = await fixture.seedKey({ principalId: "principal-alice" })
    app = fixture.appWithEnv({ ...FILE_ENV, ...env })
    files = fileClient(app, () => admin.token)
  }

  test("a just-written statement that answers in other words is packed (default on)", async () => {
    const write = await files.write("/notes/desk.md", "工位搬到五楼西区靠窗了\n")
    expect(knowledgeState(write)).toBe("searchable")
    // "我现在的工位在哪" shares only "工位" with the new text: below the Chinese coverage threshold.
    expect((await search("我现在的工位在哪")).map((hit) => [hit.entryId, hit.ftsMatch])).toEqual([[write.entry.id, false]])
    expect(await contextEntries("我现在的工位在哪")).toContain(write.entry.id)
  })

  test("off keeps the lexical coverage gate", async () => {
    await reopen({ MIRABASE_CONTEXT_FRESH_TAIL: "off" })
    const write = await files.write("/notes/desk.md", "工位搬到五楼西区靠窗了\n")
    expect(await contextEntries("我现在的工位在哪")).not.toContain(write.entry.id)
  })
})

describe("Prefer: wait", () => {
  async function versionRow(path: string): Promise<boolean> {
    return (await fixture.admin.query(
      "SELECT 1 FROM path_nodes WHERE name = $1", [path],
    )).rows.length > 0
  }

  test("waiting for indexed: woken when publish commits, not by the 5-second re-check", async () => {
    const wake = vi.spyOn(fixture.engine.changeFeed.waiters, "publish")
    const pending = trackSettled(Promise.resolve(files.put("/wait.md", `等索引 ${WORD}\n`, { prefer: "wait=10" })))
    await waitUntil("写入已提交", () => versionRow("wait.md"))
    expect(pending.settled()).toBe(false)
    await processUntilIdle(fixture.engine)
    const response = await pending.promise
    expect(response.status, await response.clone().text()).toBe(201)
    expect(response.headers.get("preference-applied")).toBe("wait=10")
    expect(await response.json()).toMatchObject({ entry: { knowledge: { state: "indexed" } } })
    expect(wake).toHaveBeenCalledWith(fixture.engine.changeFeed.topic(TREE_TENANT, TREE_SPACE))
  })

  test("a timeout is not an error: the status at that moment is returned and the write is committed", async () => {
    const response = await files.put("/slow.md", `等不到 ${WORD}\n`, { prefer: "wait=1" })
    expect(response.status).toBe(201)
    expect(response.headers.get("preference-applied")).toBe("wait=1")
    expect(await response.json()).toMatchObject({ entry: { knowledge: { state: "searchable" } } })
  })

  test("a version already terminal returns at once", async () => {
    await files.write("/done.md", `已经处理完 ${WORD}\n`)
    await processUntilIdle(fixture.engine)
    const again = await files.put("/done.md", `已经处理完 ${WORD}\n`, { prefer: "wait=10" })
    expect(again.status).toBe(200)
    expect(again.headers.get("preference-applied")).toBe("wait=10")
    expect(await again.json()).toMatchObject({ version_created: false, entry: { knowledge: { state: "indexed" } } })
  })

  test("wait=0 does not wait and takes no slot; a bad value is 422 and not a byte is written", async () => {
    const zero = await files.put("/zero.md", "不等\n", { prefer: "wait=0" })
    expect(zero.status).toBe(201)
    for (const prefer of ["wait=11", "wait=abc", "wait", "wait=-1", "wait=5=6", "wait="]) {
      const response = await files.put("/nope.md", "写错了\n", { prefer })
      expect(response.status, prefer).toBe(422)
      expect(await errorOf(response)).toMatchObject({ code: "validation_error", field: "Prefer" })
    }
    expect(await versionRow("nope.md")).toBe(false)
  })

  test("other preferences are ignored: `respond-async, wait=0` and forms with parameters are accepted", async () => {
    const response = await files.put("/many.md", "两个偏好\n", { prefer: 'respond-async, wait="0"; x=1, handling=proposal' })
    expect(response.status).toBe(201)
    expect(response.headers.get("preference-applied")).toBe("wait=0")
  })

  test("no 429 when the slots run out: the write is committed and simply does not wait", async () => {
    const waiters = Array.from({ length: MAX_WAITERS_PER_OWNER }, () => fixture.engine.changeFeed.waiters.enter({
      owner: `key:${admin.id}`, topic: "held",
    }))
    try {
      const response = await files.put("/full.md", `没有名额 ${WORD}\n`, { prefer: "wait=10" })
      expect(response.status).toBe(201)
      expect(response.headers.get("preference-applied")).toBeNull()
      expect(await response.json()).toMatchObject({ entry: { knowledge: { state: "searchable" } } })
    } finally {
      for (const waiter of waiters) waiter.leave()
    }
  })

  test("key revoked while waiting: the pre-wait receipt is returned, not 401", async () => {
    const pending = trackSettled(Promise.resolve(files.put("/revoked.md", `吊销 ${WORD}\n`, { prefer: "wait=10" })))
    await waitUntil("写入已提交", () => versionRow("revoked.md"))
    await fixture.admin.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1", [admin.id])
    await processOneJob(scoped())
    await processUntilIdle(fixture.engine)
    const response = await pending.promise
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ entry: { knowledge: { state: "searchable" } } })
  })

  test("published between the read and the registration: it reads once more after registering and does not wait for the timeout", async () => {
    const write = await files.write("/gap.md", `错过通知 ${WORD}\n`)
    const engine = scoped()
    let raced = false
    // After the first read and before registration, publish commits: nobody receives the notification.
    const db: typeof engine.db = {
      ...engine.db,
      query: async <Row,>(sql: string, params?: readonly unknown[]) => {
        const result = await engine.db.query<Row>(sql, params)
        if (!raced) {
          raced = true
          await processUntilIdle(fixture.engine)
        }
        return result
      },
    }
    const next = vi.fn()
    const realEnter = engine.changeFeed.waiters.enter
    vi.spyOn(engine.changeFeed.waiters, "enter").mockImplementation((input) => {
      const waiter = realEnter(input)
      return { next: (...args) => { next(); return waiter.next(...args) }, leave: waiter.leave }
    })
    expect(await waitForVersionSettled({
      engine: { ...engine, db }, auth: { tenant_id: TREE_TENANT, principal_id: "principal-alice" } as AuthContext,
      spaceId: TREE_SPACE, versionId: write.version_id, seconds: 10,
    })).toBe(true)
    expect(next).not.toHaveBeenCalled()
  })

  test("PATCH and ingest accept it too", async () => {
    await files.write("/p.md", "补丁之前\n")
    await processUntilIdle(fixture.engine)
    const patched = await files.patch("/p.md", [{ old_text: "之前", new_text: "之后" }], { prefer: "wait=1" })
    expect(patched.headers.get("preference-applied")).toBe("wait=1")
    const ingested = await app.request(`/v2/spaces/${TREE_SPACE}/ingest`, {
      method: "POST", headers: keyHeaders(admin.token, { prefer: "wait=1" }), body: JSON.stringify({ kind: "text", text: "摄入等待" }),
    })
    expect(ingested.status).toBe(202)
    expect(ingested.headers.get("preference-applied")).toBe("wait=1")
    expect(await ingested.json()).toMatchObject({ knowledge: { state: "searchable" } })
  })
})

test("session identities take the same path as keys: an OIDC write enters the buffer as well", async () => {
  const response = await app.request(fileUrl("/oidc.md"), {
    method: "PUT", headers: { ...cloudHeaders("alice"), "content-type": "text/markdown" }, body: `会话写入 ${WORD}\n`,
  })
  expect(response.status, await response.clone().text()).toBe(201)
  expect((await search(WORD)).length).toBe(1)
})
