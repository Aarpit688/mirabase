import { expect, test } from "vitest"

import { lexicalCandidates } from "./lexical-needs.js"

const launch = "regional launch date"
const owner = "rollback approval owner"
const alert = "paging threshold"
const clauses = [launch, owner, alert]
const task = clauses.join("? ")

type Match = readonly [id: string, words: string, score?: number]

function fixture(first: readonly Match[], extra: Readonly<Record<string, readonly Match[]>> = {}) {
  const reads: [string, number][] = []
  const read: Parameters<typeof lexicalCandidates>[3] = async (query, limit, matched) => {
    reads.push([query, limit])
    const rows = reads.length === 1 ? first : extra[query] ?? []
    return rows.slice(0, limit).map(([chunkId, words, score]) => {
      matched(chunkId, words.split(" "))
      return { chunkId, entryId: chunkId, ftsMatch: true, score: score ?? 0.7 }
    })
  }
  return { read, reads }
}

test("recover a missing clause without evicting another clause's only lead at the tail", async () => {
  const { read, reads } = fixture([["top", launch], ["again", launch], ["last", owner]], { [alert]: [["irrelevant", "paging"], ["page", alert]] })
  const found = await lexicalCandidates(task, clauses, 3, read)
  expect(reads).toEqual([[task, 3], [alert, 3]])
  expect(found.map((ref) => ref.chunkId)).toEqual(["top", "last", "page", "again"])
})

test("a shared supplementary hit enters once and follow-up reads stay small", async () => {
  const first = Array.from({ length: 12 }, (_, i): Match => [String(i), launch])
  const { read, reads } = fixture(first, { [owner]: [["both", owner]], [alert]: [["both", alert]] })
  const found = await lexicalCandidates(task, clauses, first.length, read)
  expect(reads).toEqual([[task, 12], [owner, 4], [alert, 4]])
  expect(found.slice(0, 12).filter((ref) => ref.chunkId === "both")).toHaveLength(1)
  expect(found.filter((ref) => ref.chunkId === "both")).toHaveLength(1)
  expect(found[0]?.score).toBe(0.7)
})

test("no supplementary read for a quoted constraint, a single request, an open window or complete coverage", async () => {
  for (const [query, parts, limit] of [
    ['"regional launch" rollback approval owner?', clauses, 2],
    [task, [launch], 2],
    [task, clauses, 4],
    [task, clauses, 3],
  ] as const) {
    const { read, reads } = fixture([["a", launch], ["b", owner], ["c", alert]])
    await lexicalCandidates(query, parts, limit, read)
    expect(reads).toEqual([[query, limit]])
  }
})

test("cancellation after the whole-task read starts no follow-up lookup", async () => {
  const { read, reads } = fixture([["one", launch], ["two", launch]])
  const controller = new AbortController()
  const result = lexicalCandidates(task, clauses, 2, read, controller.signal)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: "AbortError" })
  expect(reads).toEqual([[task, 2]])
})

test("a tight candidate cap keeps the only lead for a later clause", async () => {
  const { read } = fixture([["top", launch], ["last", alert]], { [owner]: [["owner", owner]] })
  const found = await lexicalCandidates(task, clauses, 2, read)
  expect(found.map((ref) => ref.chunkId)).toEqual(["top", "last"])
})

test("an open window starts no lookup, even for a clause without evidence", async () => {
  const { read, reads } = fixture([["a", launch], ["b", owner]])
  await lexicalCandidates(task, clauses, 4, read)
  expect(reads).toEqual([[task, 4]])
})

test("a clause with words that the first read left out is looked up although the window has room", async () => {
  const words = (letter: string): string => Array.from({ length: 32 }, (_, index) => `${letter}${String(index)}`).join(" ")
  const long = `${words("a")}. ${words("b")}. ${alert}?`
  const { read, reads } = fixture([["a", words("a")]], { [alert]: [["page", alert]] })
  const found = await lexicalCandidates(long, [words("a"), words("b"), alert], 4, read)
  // The first read searched all words of the second clause and found nothing: another read would not either.
  expect(reads).toEqual([[long, 4], [alert, 4]])
  expect(found.map((ref) => ref.chunkId)).toEqual(["a", "page"])

  const none = fixture([], { [alert]: [["page", alert]] })
  expect((await lexicalCandidates(long, [words("a"), words("b"), alert], 4, none.read)).map((ref) => ref.chunkId)).toEqual(["page"])
})

test("one word that the first read left out is enough for a lookup", async () => {
  const filler = Array.from({ length: 63 }, (_, index) => `w${String(index)}`).join(" ")
  // "paging" is the 64th word and searched, "threshold" is not.
  const { read, reads } = fixture([["a", "w0"]], { [alert]: [["page", alert]] })
  const found = await lexicalCandidates(`${filler}. ${alert}?`, [filler, alert], 4, read)
  expect(reads.map(([query]) => query)).toEqual([`${filler}. ${alert}?`, alert])
  expect(found.map((ref) => ref.chunkId)).toEqual(["a", "page"])
})

test("a clause that cannot find more leaves the three lookups to the others", async () => {
  const filler = Array.from({ length: 64 }, (_, index) => `w${String(index)}`).join(" ")
  const { read, reads } = fixture([])
  await lexicalCandidates(`${filler}. ${task}`, [filler, ...clauses], 4, read)
  expect(reads.slice(1).map(([query]) => query)).toEqual(clauses)
})

test("a hit below the floor is looked up by its own clause when only the search expression holds its words", async () => {
  // The Chinese part takes all 32 `terms`; the English words are searched, but the floor does not count them.
  const chinese = "华东区域的正式上线日期是哪一天？回滚审批由哪一位同事负责？接口告警的阈值是多少"
  const query = `${chinese}？${alert}?`
  const reads: string[] = []
  const found = await lexicalCandidates(query, [chinese, alert], 4, async (text, _limit, matched) => {
    reads.push(text)
    if (text === alert) matched("page", alert.split(" "))
    return text === alert ? [{ chunkId: "page", entryId: "page", ftsMatch: true, score: 0.7 }]
      : [{ chunkId: "page", entryId: "page", ftsMatch: false, score: 0.2 }]
  })
  expect(reads).toContain(alert)
  expect(found.map((ref) => [ref.chunkId, ref.ftsMatch])).toEqual([["page", true]])
})

test("the first hit stays when it supports no single clause", async () => {
  const { read } = fixture([["mixed", "launch rollback paging"], ["a", launch], ["b", launch]], { [owner]: [["owner", owner]], [alert]: [["alert", alert]] })
  const found = await lexicalCandidates(task, clauses, 3, read)
  expect(found.slice(0, 3).map((ref) => ref.chunkId)).toEqual(["mixed", "a", "owner"])
})

test("the lowest score is released, not the end of the window, and stays behind the limit", async () => {
  const { read } = fixture([["a", launch, 0.4], ["b", launch, 0.3], ["best", launch, 0.9]], { [owner]: [["owner", owner]] })
  const found = await lexicalCandidates(`${launch}? ${owner}`, [launch, owner], 3, read)
  expect(found.map((ref) => ref.chunkId)).toEqual(["a", "best", "owner", "b"])
})

test("a fourth clause keeps the hit it has, and only three clauses are looked up", async () => {
  const vendor = "cooling vendor contract", hotel = "offsite hotel booking"
  const { read, reads } = fixture([["top", launch], ["again", launch], ["vendor", vendor]])
  const found = await lexicalCandidates(task, [launch, owner, alert, hotel, "invoice export auditor", vendor], 3, read)
  expect(reads.map(([query]) => query)).toEqual([task, owner, alert, hotel])
  expect(found.map((ref) => ref.chunkId)).toEqual(["top", "again", "vendor"])
})

test("a hit below the floor of the whole task takes the match of the lookup that found it", async () => {
  let reads = 0
  const found = await lexicalCandidates("Quokka 区域上线日期是哪天？API 阈值是多少？", ["Quokka 区域上线日期是哪天", "API 阈值是多少"], 2, async (_query, _limit, matched) => {
    reads += 1
    matched("limit", ["阈值"])
    if (reads === 2) return [{ chunkId: "limit", entryId: "limit", ftsMatch: true, score: 0.2 }]
    matched("report", ["quokka", "区域", "域上", "上线", "线日", "日期"])
    return [{ chunkId: "report", entryId: "report", ftsMatch: true, score: 0.7 }, { chunkId: "limit", entryId: "limit", ftsMatch: false, score: 0.2 }]
  })
  expect(found.map((ref) => [ref.chunkId, ref.ftsMatch])).toEqual([["report", true], ["limit", true]])
})
