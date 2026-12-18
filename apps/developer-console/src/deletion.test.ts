import assert from "node:assert/strict"
import { test } from "node:test"

import type { EntryProcessing, Job, TreeOperation, TreeResult } from "./api.ts"
import { deleteRequests, PartialDeletion, permissionsFor, planDelete, runDelete, runUndo, toggleSelection, type DeletionApi } from "./deletion.ts"
import {
  addSample, canReprocess, estimateEta, fromEntries, fromSpaceSummary, inFlight, nextDelay, POLL_MAX_MS, POLL_START_MS, stageOf, statusLine,
} from "./processing.ts"
import type { KnowledgeState } from "./space-data.ts"

const ALL = ["knowledge:read", "knowledge:answer", "knowledge:write", "knowledge:manage", "memory:candidate", "memory:confirm"] as const

test("谁能做什么：写能力加非只读能进废纸篓；manage 加 Space 主人才能永久删除；默认 Space 删不了；读不到能力时不拦", () => {
  const owner = { access_role: "owner", is_default: false }
  assert.deepEqual(permissionsFor(ALL, owner), { trash: undefined, purge: undefined, deleteSpace: undefined })
  assert.equal(permissionsFor(ALL, { ...owner, is_default: true }).deleteSpace, "perm.defaultSpace")
  assert.deepEqual(permissionsFor(["knowledge:read"], owner), { trash: "perm.needWrite", purge: "perm.needManage", deleteSpace: "perm.needManage" })
  const editor = permissionsFor(ALL, { access_role: "editor", is_default: false })
  assert.equal(editor.trash, undefined)
  assert.equal(editor.purge, "perm.notOwner")
  assert.equal(permissionsFor(ALL, { access_role: "viewer", is_default: false }).trash, "perm.viewer")
  assert.deepEqual(permissionsFor(undefined, owner), { trash: undefined, purge: undefined, deleteSpace: undefined })
})

const TREE = [
  { path: "/a", kind: "dir" as const }, { path: "/a/1.md", kind: "file" as const }, { path: "/a/b", kind: "dir" as const },
  { path: "/a/b/2.md", kind: "file" as const }, { path: "/c.md", kind: "file" as const }, { path: "/ab.md", kind: "file" as const },
]

test("删什么：落在选中目录下的不重复删；文件数和节点数按子树算；同名前缀不算在目录里", () => {
  const plan = planDelete([{ kind: "dir", path: "/a" }, { kind: "file", path: "/a/1.md" }, { kind: "file", path: "/ab.md" }], TREE)
  assert.deepEqual(plan.targets.map((target) => target.path), ["/a", "/ab.md"])
  assert.equal(plan.files, 3)
  assert.equal(plan.nodes, 5)
  assert.deepEqual(deleteRequests(plan), [[{ op: "delete", path: "/a", recursive: true }, { op: "delete", path: "/ab.md" }]])
})

test("超过同步上限：每个目录单独一次（成任务），文件每 200 个一次", () => {
  const big = [{ path: "/big", kind: "dir" as const }, ...Array.from({ length: 300 }, (_, i) => ({ path: `/big/${String(i)}.md`, kind: "file" as const }))]
  const files = Array.from({ length: 250 }, (_, i) => ({ kind: "file" as const, path: `/f${String(i)}.md` }))
  const plan = planDelete([{ kind: "dir", path: "/big" }, ...files], big)
  assert.equal(plan.files, 550)
  const requests = deleteRequests(plan)
  assert.deepEqual(requests.map((request) => request.length), [1, 200, 50])
  assert.deepEqual(requests[0], [{ op: "delete", path: "/big", recursive: true }])
})

function fakeApi(jobs: Job[] = []): DeletionApi & { readonly calls: { spaceId: string; operations: readonly TreeOperation[]; async: boolean }[]; restored: string[] } {
  const calls: { spaceId: string; operations: readonly TreeOperation[]; async: boolean }[] = []
  const restored: string[] = []
  let batch = 0
  return {
    calls,
    restored,
    treeOperations: (spaceId, operations, async = false): Promise<TreeResult> => {
      calls.push({ spaceId, operations, async })
      if (operations.length === 1 && operations[0]?.op === "delete" && operations[0].path === "/big") return Promise.resolve({ job_id: "tjb_1" })
      batch += 1
      return Promise.resolve(operations[0]?.op === "restore" ? {} : { delete_batch_id: `dbt_${String(batch)}` })
    },
    job: () => Promise.resolve(jobs.shift() ?? { id: "tjb_1", kind: "tree", status: "succeeded", stage: "tree.delete", result: { delete_batch_id: "dbt_job" } }),
    trashEntry: () => Promise.resolve(),
    restoreEntry: (id) => { restored.push(id); return Promise.resolve({}) },
  }
}

test("删除和撤销：大目录成任务、轮询到做完，批次都记下；撤销按批次逐个恢复", async () => {
  const big = [{ path: "/big", kind: "dir" as const }, ...Array.from({ length: 300 }, (_, i) => ({ path: `/big/${String(i)}.md`, kind: "file" as const }))]
  const plan = planDelete([{ kind: "dir", path: "/big" }, { kind: "file", path: "/x.md" }], big)
  const api = fakeApi([
    { id: "tjb_1", kind: "tree", status: "running", stage: "tree.delete", progress: { done: 120, total: 301 } },
    { id: "tjb_1", kind: "tree", status: "succeeded", stage: "tree.delete", progress: { done: 301, total: 301 }, result: { delete_batch_id: "dbt_job" } },
  ])
  const progress: number[] = []
  const undo = await runDelete(api, "spc", plan, { pollMs: 0, onProgress: (step) => { progress.push(step.done) } })
  assert.deepEqual(undo, { batches: ["dbt_job", "dbt_1"], entries: [], files: 301 })
  assert.equal(api.calls[0]?.async, true)
  assert.ok(progress.includes(120), "进度跟着任务走")
  assert.equal(progress.at(-1), plan.nodes)

  await runUndo(api, "spc", { ...undo, entries: ["ent_1"] }, { pollMs: 0 })
  assert.deepEqual(api.calls.slice(2).map((call) => call.operations), [
    [{ op: "restore", delete_batch_id: "dbt_job" }], [{ op: "restore", delete_batch_id: "dbt_1" }],
  ])
  assert.deepEqual(api.restored, ["ent_1"])
})

test("中途失败：已经删掉的批次随错误交回，界面照样能撤销", async () => {
  const big = [{ path: "/big", kind: "dir" as const }, ...Array.from({ length: 300 }, (_, i) => ({ path: `/big/${String(i)}.md`, kind: "file" as const }))]
  const plan = planDelete([{ kind: "dir", path: "/big" }], big)
  const api = fakeApi([{ id: "tjb_1", kind: "tree", status: "failed", stage: "tree.delete", error: { code: "directory_is_write_root", message: "no" }, result: { delete_batch_id: "dbt_half" } }])
  await assert.rejects(runDelete(api, "spc", plan, { pollMs: 0 }), (error: unknown) => {
    assert.ok(error instanceof PartialDeletion)
    assert.deepEqual(error.undo.batches, ["dbt_half"])
    return true
  })
})

test("多选：点一下切换；Shift 把上次点的到这次之间设成同一个状态", () => {
  const order = ["a", "b", "c", "d"]
  let picked = toggleSelection(new Set(), order, "a", undefined, false)
  picked = toggleSelection(picked, order, "c", "a", true)
  assert.deepEqual([...picked].sort(), ["a", "b", "c"])
  picked = toggleSelection(picked, order, "b", "c", true)
  assert.deepEqual([...picked].sort(), ["a"])
})

// ---- 处理进度 ----

const entry = (id: string, state: KnowledgeState) => ({ id, knowledge: { state } })
const probe = (id: string, status: EntryProcessing["status"]): EntryProcessing => ({ entry_id: id, version_id: "v", status, knowledge_state: "readable" })

test("按列表汇总：问到了就分排队和抽取，没问到的合成一格；状态行说处理中几个、能搜几个", () => {
  const entries = [entry("1", "readable"), entry("2", "readable"), entry("3", "searchable"), entry("4", "indexed"), entry("5", "failed")]
  const coarse = fromEntries(entries)
  assert.deepEqual(coarse.counts, { queued: 0, processing: 2, searchable: 1, ready: 1, failed: 1 })
  assert.equal(coarse.merged, true)
  const fine = fromEntries(entries, new Map([["1", probe("1", "accepted")], ["2", probe("2", "processing")]]))
  assert.deepEqual(fine.counts, { queued: 1, processing: 1, searchable: 1, ready: 1, failed: 1 })
  assert.equal(fine.merged, false)
  assert.deepEqual(statusLine(fine), { key: "progress.line.busy", values: { busy: 3, total: 5, searchable: 2 } })
  assert.deepEqual(statusLine(fromEntries([entry("4", "indexed"), entry("5", "failed")])), { key: "progress.line.done", values: { total: 2, ready: 1, failed: 1 } })
})

test("Space 汇总只剩后台步骤（行上都写已索引）：状态行说已索引几个、几个还在后台处理（失败的另算），不说“正在处理”", () => {
  const space = fromSpaceSummary({ counts: { queued: 0, processing: 0, searchable: 2, ready: 0, failed: 0 } })
  assert.ok(space !== undefined)
  assert.deepEqual(statusLine(space), { key: "progress.line.background", values: { indexed: 2, total: 2, n: 2, failed: 0 } })
  const withFailed = fromSpaceSummary({ counts: { queued: 0, processing: 0, searchable: 2, ready: 0, failed: 1 } })
  assert.ok(withFailed !== undefined)
  assert.deepEqual(statusLine(withFailed), { key: "progress.line.background", values: { indexed: 2, total: 3, n: 2, failed: 1 } })
  const mixed = fromSpaceSummary({ counts: { queued: 1, processing: 0, searchable: 2, ready: 1, failed: 0 } })
  assert.ok(mixed !== undefined)
  assert.equal(statusLine(mixed).key, "progress.line.busy")
  // Counted from the list, `searchable` is text-only (rows read Parsed): still processing.
  assert.equal(statusLine(fromEntries([entry("1", "searchable"), entry("2", "indexed")])).key, "progress.line.busy")
})

test("Space 汇总接口：读得懂的同义词都认，预计时间照用；一格也读不出来就退回逐条汇总", () => {
  const read = fromSpaceSummary({ counts: { accepted: 2, extracting: 3, searchable: 4, indexed: 10, failed: 1 }, eta_seconds: 95 })
  assert.deepEqual(read?.counts, { queued: 2, processing: 3, searchable: 4, ready: 10, failed: 1 })
  assert.equal(read?.etaSeconds, 95)
  assert.equal(read?.source, "space")
  assert.equal(fromSpaceSummary({ counts: { unknown: 3 } }), undefined)
  assert.equal(fromSpaceSummary({}), undefined)
  assert.equal(fromSpaceSummary({ stages: { ready: 1 }, eta_at: "2026-11-17T00:01:00Z" }, Date.parse("2026-11-17T00:00:00Z"))?.etaSeconds, 60)
})

test("预计时间按做完的速度估：样本太近或没进展时不估；轮询有进展回到最快，没进展放慢到半分钟封顶", () => {
  let samples = addSample([], { at: 0, settled: 10 })
  assert.equal(estimateEta(samples, 30), undefined)
  samples = addSample(samples, { at: 5_000, settled: 12 })
  assert.equal(estimateEta(samples, 30), undefined, "不到十秒不估")
  samples = addSample(samples, { at: 20_000, settled: 20 })
  assert.equal(estimateEta(samples, 30), 60)
  assert.equal(nextDelay(POLL_START_MS, true), POLL_START_MS)
  let delay = POLL_START_MS
  for (let i = 0; i < 20; i += 1) delay = nextDelay(delay, false)
  assert.equal(delay, POLL_MAX_MS)
  assert.equal(inFlight({ queued: 1, processing: 2, searchable: 3, ready: 9, failed: 9 }), 6)
})

test("单个文件的阶段和能不能重新处理", () => {
  assert.equal(stageOf("readable"), "extracting")
  assert.equal(stageOf("readable", probe("1", "accepted")), "queued")
  assert.equal(stageOf("searchable"), "searchable")
  assert.equal(stageOf("indexed"), "ready")
  assert.equal(stageOf("indexed", { ...probe("1", "published"), knowledge_state: "indexed", memory: { state: "pending" } }), "memories")
  assert.equal(stageOf("failed"), "failed")
  assert.equal(canReprocess(undefined, "failed"), true)
  assert.equal(canReprocess({ ...probe("1", "discarded"), knowledge_state: "failed" }, "failed"), false)
  assert.equal(canReprocess(undefined, "indexed"), false)
})

test("列表没读完时计数标成只覆盖一部分，界面据此说“只统计了前 N 个”", () => {
  assert.equal(fromEntries([entry("1", "indexed")], undefined, true).partial, true)
  assert.equal(fromEntries([entry("1", "indexed")]).partial, undefined)
})

test("英文按数量选单复数，中文不受影响", async () => {
  const { translator } = await import("./i18n.ts")
  const en = translator("en")
  assert.equal(en("delete.done", { n: 1 }), "Moved 1 file to the trash.")
  assert.equal(en("delete.done", { n: 3 }), "Moved 3 files to the trash.")
  assert.equal(en("process.partly", { x: 1, n: 3, y: 1, eta: "" }), "1 of 3 files is searchable; the other 1 is still processing. Questions asked now use only the processed files.")
  assert.equal(en("process.partly", { x: 1, n: 3, y: 2, eta: "" }), "1 of 3 files is searchable; the other 2 are still processing. Questions asked now use only the processed files.")
  assert.equal(en("trash.restoreFailed", { done: 1, failed: 2, error: "x" }), "Restored 1 item. 2 could not be restored: x")
  assert.equal(en("process.partly", { x: 2, n: 3, y: 1, eta: "" }), "2 of 3 files are searchable; the other 1 is still processing. Questions asked now use only the processed files.")
  assert.equal(translator("zh")("delete.done", { n: 1 }), "已将 1 个文件移到废纸篓。")
})
