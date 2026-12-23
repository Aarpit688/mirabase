import assert from "node:assert/strict"
import { test } from "node:test"

import { batchSize, createApi, SNAPSHOT_BATCH } from "./api.ts"
import { translator } from "./i18n.ts"
import {
  addSample, enrichmentNote, estimateEta, factsOf, fromEntries, fromSpaceSummary, pendingNote, processingComplete, processingStatus,
  type Counts, type ProcessingSummary,
} from "./processing.ts"
import { appendUnique, EMPTY_SNAPSHOT, listOf, mergeEntries, withList, type Entry, type Memory, type Snapshot } from "./space-data.ts"
import { addTallies, atLeast, exactly, tallyOf, tallyText } from "./tally.ts"

// 让人以为一个 Space 只能放 300 个文件。这里钉住：每句话随状态变，每个数要么是总数要么写成“下限+”。

const zh = translator("zh")
const en = translator("en")

function summary(counts: Partial<Counts>, extra: Partial<ProcessingSummary> = {}): ProcessingSummary {
  return { counts: { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0, ...counts }, merged: false, source: "space", ...extra }
}

/** 把状态拼成界面上那句话，和 `ProcessPanel` 的拼法一样。 */
function sentence(t: typeof zh, value: ProcessingSummary, eta?: number): string {
  const status = processingStatus(value, eta, "en")
  const time = status.eta === undefined ? undefined : t("progress.eta.minutes", { n: Math.round(status.eta / 60) })
  return t(status.headline.key, {
    ...status.headline.values,
    eta: time === undefined ? "" : t("process.eta", { time }),
    etaSentence: time === undefined ? "" : t("process.etaSentence", { time }),
  })
}

test("计数：数完了是总数，没数完写成“下限+”；加起来时有一个不是总数，和就不是总数", () => {
  assert.equal(tallyText(exactly(300), "en"), "300")
  assert.equal(tallyText(atLeast(300), "en"), "300+")
  assert.equal(tallyText(exactly(12_345), "en"), "12,345")
  assert.equal(tallyText(tallyOf(300, false), "en"), "300+")
  assert.deepEqual(addTallies(exactly(2), exactly(3)), exactly(5))
  assert.deepEqual(addTallies(exactly(2), atLeast(3)), atLeast(5))
})

test("第 4 步：全部可检索时说“全部 N 个文件已可检索”，并算做完", () => {
  const all = summary({ ready: 298 })
  assert.equal(sentence(zh, all), "全部 298 个文件已可搜索。")
  assert.equal(sentence(en, all), "All 298 files are searchable.")
  assert.equal(processingComplete(all), true)
  assert.equal(pendingNote(all, "en"), undefined)
})

test("第 4 步：部分可检索时写明 X / N、其余 Y 个在处理、预计时间，提问只会用到已处理的", () => {
  // 线上那一屏：52 个能搜到，246 个还在处理。
  const partly = summary({ ready: 40, searchable: 12, processing: 46, queued: 200 })
  assert.equal(sentence(zh, partly, 240), "已有 52 / 298 个文件可搜索，其余 246 个在处理，预计还需 4 分钟。现在提问只会用到已处理的文件。")
  assert.equal(sentence(en, partly, 240), "52 of 298 files are searchable; the other 246 are still processing, with about 4 min remaining. Questions asked now use only the processed files.")
  // 估不出时间时不编一个。
  assert.equal(sentence(zh, partly), "已有 52 / 298 个文件可搜索，其余 246 个在处理。现在提问只会用到已处理的文件。")
  assert.equal(processingComplete(partly), false)
  assert.equal(processingStatus(partly, undefined, "en").enriching, "12")
})

test("第 4 步：一个都还检索不到时说“正在处理，还没有可搜索的文件”", () => {
  const none = summary({ queued: 290, processing: 8 })
  assert.equal(sentence(zh, none), "正在处理，还没有可搜索的文件。")
  assert.equal(sentence(en, none), "Files are still processing. No files are searchable yet.")
  // 估得出时间时另起一句，第一句保持原样。
  assert.equal(sentence(zh, none, 600), "正在处理，还没有可搜索的文件。预计还需 10 分钟。")
  assert.equal(sentence(en, none, 600), "Files are still processing. No files are searchable yet. About 10 min remaining.")
  assert.equal(processingComplete(none), false)
})

test("第 4 步：有失败的另起一行，说“其余”不对时改说“另有”；处理完但有失败的不说“全部”", () => {
  const busy = summary({ ready: 50, processing: 40, failed: 8 })
  assert.equal(sentence(zh, busy), "已有 50 / 98 个文件可搜索，另有 40 个在处理。现在提问只会用到已处理的文件。")
  assert.equal(processingStatus(busy, undefined, "en").failed, "8")
  assert.equal(zh("process.failed", { n: "8" }), "8 个文件处理失败。")
  const settled = summary({ ready: 90, failed: 8 })
  assert.equal(sentence(zh, settled), "共 98 个文件，其中 90 个可搜索。")
  // 失败的停下了，处理算做完；失败那一行另外说。
  assert.equal(processingComplete(settled), true)
})

test("第 4 步：还没有文件时不说“全部 0 个”，也不算做完", () => {
  const empty = summary({})
  assert.equal(sentence(zh, empty), "此 Space 暂无文件。")
  assert.equal(processingComplete(empty), false)
})

test("真实总数：汇总接口给的是总数；控制台自己数、列表没读完时每个数都带“+”，也不说“全部”", () => {
  const exact = factsOf(fromSpaceSummary({ counts: { queued: 0, processing: 246, searchable: 0, ready: 52, failed: 0 } })!)
  assert.equal(tallyText(exact.total, "en"), "298")
  assert.equal(tallyText(exact.searchable, "en"), "52")
  assert.equal(tallyText(exact.processing, "en"), "246")

  const entries = Array.from({ length: SNAPSHOT_BATCH }, (_, at): Pick<Entry, "id" | "knowledge"> => ({ id: `e${String(at)}`, knowledge: { state: "indexed" } }))
  const partial = fromEntries(entries, undefined, true)
  const facts = factsOf(partial)
  assert.equal(tallyText(facts.total, "en"), "300+")
  assert.equal(tallyText(facts.searchable, "en"), "300+")
  assert.equal(sentence(zh, partial), "已有 300+ 个文件可搜索，文件总数尚未统计。")
  assert.equal(processingComplete(partial), false)
  // 读完了的列表就是总数。
  assert.equal(tallyText(factsOf(fromEntries(entries, undefined, false)).total, "en"), "300")
})

test("分不清排队和处理时合成一格“排队或处理中”，不另报排队的数", () => {
  const facts = factsOf(fromEntries([{ id: "a", knowledge: { state: "readable" } }, { id: "b", knowledge: { state: "indexed" } }]))
  assert.equal(facts.queued, undefined)
  assert.equal(tallyText(facts.processing, "en"), "1")
  assert.equal(tallyText(facts.waiting, "en"), "1")
})

test("第 5、6 步的提示：还检索不到的优先说；都检索得到、只是还在提炼时说记忆不完整；做完了不说", () => {
  assert.deepEqual(pendingNote(summary({ ready: 52, processing: 246 }), "en"), { key: "onboard.pending.search", n: "246" })
  assert.equal(zh("onboard.pending.search", { n: "246" }), "还有 246 个文件在处理，回答和 Agent 检索暂时不完整。")
  assert.deepEqual(pendingNote(summary({ ready: 52, searchable: 4 }), "en"), { key: "onboard.pending.memory", n: "4" })
  assert.equal(pendingNote(summary({ ready: 52 }), "en"), undefined)
})

test("没有界面文字带感叹号", () => {
  const keys = ["process.none", "process.partly", "process.all", "process.failed", "onboard.pending.search", "list.batch"] as const
  for (const key of keys) {
    assert.doesNotMatch(zh(key), /[!！]/u)
    assert.doesNotMatch(en(key), /!/u)
  }
  assert.equal(zh("list.batch", { n: SNAPSHOT_BATCH }), "列表一次加载 300 个，可继续加载。")
})

// ---- 翻页 ----

/** 一个按游标翻页的假接口：`count` 条 Entry、`memories` 条记忆，每页 100。记下每次请求的地址。 */
function pagedBackend(count: number, memories = 0) {
  const urls: string[] = []
  const entry = (at: number) => ({
    id: `ent_${String(count - at).padStart(5, "0")}`, space_id: "spc", title: `f${String(at)}.md`, created_at: "2026-11-17T00:00:00Z",
    updated_at: "2026-11-17T00:00:00Z", file: { path: `/docs/f${String(at)}.md`, size: 10, media_type: "text/markdown" }, knowledge: { state: "indexed" },
  })
  const page = (items: readonly unknown[], url: URL) => {
    const from = Number(url.searchParams.get("cursor") ?? "0")
    const next = from + 100
    return { data: items.slice(from, next), ...(next < items.length ? { next_cursor: String(next) } : {}) }
  }
  const all = Array.from({ length: count }, (_, at) => entry(at))
  const notes = Array.from({ length: memories }, (_, at) => ({ id: `mem_${String(at)}`, kind: "fact", status: "confirmed", text: `m${String(at)}`, pinned: false, created_at: "x", updated_at: "x" }))
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    urls.push(`${url.pathname}${url.search}`)
    const body = url.pathname === "/v2/entries"
      ? page(all.filter((item) => !url.searchParams.has("q") || item.file.path.includes(url.searchParams.get("q") ?? "")), url)
      : url.pathname === "/v2/memories" ? page(notes, url) : { data: [] }
    return new Response(JSON.stringify(body), { status: 200 })
  })
  return { api, urls }
}

test("翻页：看板一次读 300 个并留下游标，加载更多从游标接着读，读完就没有游标了；Space 没有 300 的上限", async () => {
  const { api, urls } = pagedBackend(450, 80)
  const snapshot = await api.snapshot("spc")
  assert.equal(snapshot.entries.length, 300)
  assert.equal(snapshot.memories.length, 80)
  assert.equal(snapshot.more.entries, "300")
  assert.equal(snapshot.more.memories, undefined)
  assert.equal(snapshot.truncated, true)
  const rest = await api.more("entries", "spc", snapshot.more.entries!)
  assert.equal(rest.items.length, 150)
  assert.equal(rest.next, undefined)
  assert.ok(urls.includes("/v2/entries?space_id=spc&limit=100&cursor=300"))
  assert.equal(appendUnique(snapshot.entries, rest.items).length, 450)
})

test("memories: the board reads one page (100), never a page only to count them; Load more reads the next one page", async () => {
  const { api, urls } = pagedBackend(10, 250)
  assert.equal(batchSize("memories"), 100)
  assert.equal(batchSize("entries"), SNAPSHOT_BATCH)
  const snapshot = await api.snapshot("spc")
  assert.equal(snapshot.memories.length, 100)
  assert.equal(snapshot.more.memories, "100")
  assert.deepEqual(urls.filter((url) => url.startsWith("/v2/memories")), ["/v2/memories?space_id=spc&limit=100"])
  const second = await api.more("memories", "spc", snapshot.more.memories!)
  assert.equal(second.items.length, 100)
  assert.equal(second.next, "200")
  const third = await api.more("memories", "spc", second.next!)
  assert.equal(third.items.length, 50)
  assert.equal(third.next, undefined)
  assert.deepEqual(urls.filter((url) => url.startsWith("/v2/memories")), [
    "/v2/memories?space_id=spc&limit=100",
    "/v2/memories?space_id=spc&limit=100&cursor=100",
    "/v2/memories?space_id=spc&limit=100&cursor=200",
  ])
  assert.equal(zh("list.batch", { n: batchSize("memories") }), "列表一次加载 100 个，可继续加载。")
})

test("服务端搜索：带 q 和 state 打 /v2/entries，记忆带 q 打 /v2/memories 的每份列表，都按 100 一页", async () => {
  const { api, urls } = pagedBackend(450)
  const found = await api.findEntries("spc", { q: "f44", state: "failed" })
  assert.ok(urls.at(-1)?.startsWith("/v2/entries?space_id=spc&limit=100&q=f44&state=failed"))
  assert.ok(found.data.length > 0)
  await api.findMemories("spc", "50% done")
  assert.deepEqual(urls.slice(-3), [
    "/v2/memories?space_id=spc&limit=100&q=50%25%20done",
    "/v2/memories?space_id=spc&limit=100&status=superseded&q=50%25%20done",
    "/v2/memories?space_id=spc&limit=100&status=rejected&q=50%25%20done",
  ])
})

test("memories: the history lists are read only where asked for, one page each, and a search pages each list on its own", async () => {
  const sizes: Readonly<Record<string, number>> = { default: 40, superseded: 130, rejected: 100 }
  const urls: string[] = []
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    urls.push(`${url.pathname}${url.search}`)
    if (url.pathname !== "/v2/memories") return new Response(JSON.stringify({ data: [] }), { status: 200 })
    const list = url.searchParams.get("status") ?? "default"
    const from = Number(url.searchParams.get("cursor") ?? "0")
    const size = sizes[list] ?? 0
    const data = Array.from({ length: Math.min(100, size - from) }, (_, at) => ({ id: `${list}_${String(from + at)}`, status: list }))
    return new Response(JSON.stringify({ data, ...(from + 100 < size ? { next_cursor: String(from + 100) } : {}) }), { status: 200 })
  })
  const plain = await api.snapshot("spc")
  assert.equal(plain.superseded, undefined, "not asked for is not the same as none")
  assert.equal(urls.filter((url) => url.startsWith("/v2/memories")).length, 1)
  const full = await api.snapshot("spc", { history: true })
  assert.deepEqual([full.memories.length, full.superseded?.length, full.rejected?.length], [40, 100, 100])
  assert.deepEqual(full.more, { superseded: "100" })
  const rest = await api.more("superseded", "spc", full.more.superseded!)
  assert.deepEqual([rest.items.length, rest.next], [30, undefined])
  assert.equal(urls.at(-1), "/v2/memories?space_id=spc&limit=100&status=superseded&cursor=100")

  const first = await api.findMemories("spc", "x")
  assert.equal(first.data.length, 240)
  const before = urls.length
  const second = await api.findMemories("spc", "x", first.next_cursor)
  assert.deepEqual(urls.slice(before), ["/v2/memories?space_id=spc&limit=100&status=superseded&q=x&cursor=100"], "a list read to its end is not asked again")
  assert.deepEqual([second.data.length, second.next_cursor], [30, undefined])
})

test("memories: a history list that fails is named and left out; the snapshot and the search keep what the others answered", async () => {
  let failing = new Set(["superseded"])
  const urls: string[] = []
  const api = createApi("https://api.test", async (input) => {
    const url = new URL(String(input))
    if (url.pathname !== "/v2/memories") return new Response(JSON.stringify({ data: [] }), { status: 200 })
    urls.push(url.search)
    const list = url.searchParams.get("status") ?? "default"
    if (failing.has(list)) return new Response(JSON.stringify({ error: { code: "bad_gateway", message: "unexpected response" } }), { status: 502 })
    return new Response(JSON.stringify({ data: [{ id: `${list}_${url.searchParams.get("cursor") ?? "0"}`, status: list }], ...(list === "default" && !url.searchParams.has("cursor") ? { next_cursor: "1" } : {}) }), { status: 200 })
  })
  const snapshot = await api.snapshot("spc", { history: true })
  assert.deepEqual([snapshot.memories.length, snapshot.superseded, snapshot.rejected?.length, snapshot.unread], [1, undefined, 1, ["superseded"]])

  const first = await api.findMemories("spc", "x")
  assert.deepEqual([first.data.map((memory) => memory.id), first.unread], [["default_0", "rejected_0"], ["superseded"]])
  assert.deepEqual(JSON.parse(first.next_cursor ?? "{}"), { memories: "1", superseded: "" }, "the list that failed is asked again from its start")
  failing = new Set()
  const before = urls.length
  const second = await api.findMemories("spc", "x", first.next_cursor)
  assert.deepEqual(urls.slice(before), ["?space_id=spc&limit=100&q=x&cursor=1", "?space_id=spc&limit=100&status=superseded&q=x"])
  assert.deepEqual([second.data.map((memory) => memory.id), second.unread, second.next_cursor], [["default_1", "superseded_0"], undefined, undefined])

  // No list answers: the search fails, and so does a snapshot whose default list fails.
  failing = new Set(["default", "superseded", "rejected"])
  await assert.rejects(api.findMemories("spc", "x"))
  await assert.rejects(api.snapshot("spc", { history: true }))
})

test("memories: a read changes the one list it read: its rows, its cursor and whether it is unread; the others stay", () => {
  const memory = (id: string) => ({ id }) as Memory
  const held: Snapshot = { ...EMPTY_SNAPSHOT, memories: [memory("a")], rejected: [memory("r")], unread: ["rejected"], more: { entries: "e", memories: "m" }, truncated: true }
  assert.deepEqual(listOf(held, "memories"), { items: [memory("a")], next: "m", failed: false })
  assert.deepEqual(listOf(held, "rejected"), { items: [memory("r")], failed: true })
  assert.deepEqual(listOf(held, "superseded"), { failed: false }, "never read")
  // Read to its end: the rows are replaced, the cursor goes, and it is no longer unread.
  const read = withList(withList(held, "rejected", { items: [memory("r2")], failed: false }), "memories", { items: [memory("b")], failed: false })
  assert.deepEqual(read, { ...EMPTY_SNAPSHOT, memories: [memory("b")], rejected: [memory("r2")], more: { entries: "e" }, truncated: true })
  // A failed read keeps what was held and says so; a list never read stays absent.
  const failed = withList(withList(read, "memories", { ...listOf(read, "memories"), failed: true }), "superseded", { ...listOf(read, "superseded"), failed: true })
  assert.deepEqual([failed.memories, failed.superseded, failed.unread, "superseded" in failed], [[memory("b")], undefined, ["memories", "superseded"], false])
  // A list is put back as another snapshot has it, and the last cursor gone means nothing is truncated.
  const back = withList({ ...read, more: {}, truncated: false }, "rejected", listOf(held, "rejected"))
  assert.deepEqual([back.rejected, back.unread, back.truncated], [[memory("r")], ["rejected"], false])
  assert.equal(withList(held, "superseded", { items: [], next: "s", failed: false }).more.superseded, "s")
})

test("轮询读到的最前面几页整段换掉，更早加载的接在后面；读到了末尾就以它为准", () => {
  const e = (id: string) => ({ id }) as Entry
  const current = [e("9"), e("8"), e("7"), e("6"), e("5")]
  // 新写入了 10，删掉了 8；只读了前三条。
  assert.deepEqual(mergeEntries(current, [e("10"), e("9"), e("7")], false).map((item) => item.id), ["10", "9", "7", "6", "5"])
  assert.deepEqual(mergeEntries(current, [e("10"), e("9"), e("7")], true).map((item) => item.id), ["10", "9", "7"])
  // 两批之间有新写入时同一条可能落进两批：只留一份。
  assert.deepEqual(appendUnique([e("3"), e("2")], [e("2"), e("1")]).map((item) => item.id), ["3", "2", "1"])
})

test("预计时间：停住超过一分钟就不报（按旧速度算只会越报越大）；又有进展时再报", () => {
  let samples = addSample([], { at: 0, settled: 0 })
  samples = addSample(samples, { at: 15_000, settled: 5 })
  assert.equal(estimateEta(samples, 30), 90)
  samples = addSample(samples, { at: 50_000, settled: 5 })
  assert.equal(typeof estimateEta(samples, 30), "number", "停了不到一分钟，照旧估")
  samples = addSample(samples, { at: 90_000, settled: 5 })
  assert.equal(estimateEta(samples, 30), undefined, "最后一次进展在 75 秒前")
  samples = addSample(samples, { at: 100_000, settled: 25 })
  assert.equal(estimateEta(samples, 10), 40)
})

test("searchable is not done: the Space endpoint's stages and memory lane are read, and enrichment is reported apart", () => {
  // `stages`: indexing is not searchable yet; enriching is (it equals counts.searchable).
  const staged = fromSpaceSummary({ stages: { queued: 48, extracting: 1, indexing: 3, enriching: 60 } })
  assert.deepEqual(staged?.counts, { queued: 48, processing: 4, searchable: 60, ready: 0, failed: 0 })

  const read = fromSpaceSummary({
    counts: { queued: 0, processing: 2, searchable: 60, ready: 8, failed: 0 }, eta_seconds: 74, memory: { pending: 60, eta_seconds: 7200 },
  })
  assert.deepEqual(read?.memory, { pending: 60, etaSeconds: 7200 })
  assert.deepEqual(enrichmentNote(read!), { n: 60, memoryEtaSeconds: 7200 })
  // The status keeps the two estimates apart: minutes to searchable, hours to memories.
  const status = processingStatus(read!, 74, "en")
  assert.equal(status.eta, 74)
  assert.equal(status.enriching, "60")
  assert.equal(status.memoryEta, 7200)

  // No memory estimate when nothing waits for it, or a malformed one.
  assert.deepEqual(fromSpaceSummary({ counts: { ready: 1 }, memory: { pending: 0, eta_seconds: 30 } })?.memory, { pending: 0 })
  assert.equal(fromSpaceSummary({ counts: { ready: 1 } })?.memory, undefined)
  assert.deepEqual(fromSpaceSummary({ counts: { searchable: 1 }, memory: { pending: 1, eta_seconds: Number.NaN } })?.memory, { pending: 1 })

  // Counted from the list, `searchable` is text that is not indexed yet: no enrichment note.
  assert.equal(enrichmentNote(fromEntries([{ id: "1", knowledge: { state: "searchable" } }] as never)), undefined)
  assert.equal(enrichmentNote(summary({ ready: 3 })), undefined)
  assert.equal(processingStatus(summary({ ready: 3 }, { memory: { pending: 0, etaSeconds: 10 } }), undefined, "en").memoryEta, undefined)

  assert.equal(en("progress.memoryEta", { time: en("progress.eta.hours", { h: 2, m: 0 }) }), " Memory extraction: about 2 h 0 min left.")
  assert.equal(zh("progress.eta", { time: zh("progress.eta.minutes", { n: 3 }) }), "，预计 3 分钟后全部可搜索")
})
