// Home's Activity feed (pages/home/feed-model.ts): what is one row, what is folded, where the visit line falls;
// and that every text of Home exists in the three languages.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { RequestLog } from "./observe/types.ts"
import { dayOf, dayText, feedItems, feedRows, fileEvent, foldedStates, folderOfPath, type FeedInput } from "./pages/home/feed-model.ts"
import { HOME_STRINGS } from "./pages/home/strings.ts"
import type { Entry, Memory } from "./space-data.ts"
import { stringsProblems } from "./x/strings-check.ts"

const at = (hour: number, minute = 0, day = 22): string => new Date(2026, 11, day, hour, minute).toISOString()
const NOW = new Date(2026, 11, 22, 10, 42)

const file = (id: string, path: string, created: string, modified = created, state = "indexed"): Entry => ({
  id, space_id: "sp_a", title: path, created_at: created, file: { path, modified_at: modified }, knowledge: { state },
}) as unknown as Entry
const memory = (id: string, created: string, more: Record<string, unknown> = {}): Memory => ({ id, text: `text ${id}`, status: "confirmed", space_id: "sp_a", created_at: created, ...more }) as unknown as Memory
const request = (key: string, time: string, status = 200, route = "POST /v2/context"): RequestLog => ({
  id: `${key}:${time}:${String(status)}:${route}`, key_id: key, principal_id: "p", client: "api", status, created_at: time, route,
  usage: { model_tokens: 4812 },
}) as unknown as RequestLog

const input = (over: Partial<FeedInput> = {}): FeedInput => ({
  spaceId: "sp_a", entries: [], memories: [], superseded: [], requests: undefined, agentName: (row) => `agent ${row.key_id ?? ""}`,
  isWrite: (row) => row.route.startsWith("PUT"), actors: undefined, visit: undefined, ...over,
})
const shape = (over: Partial<FeedInput>): string[] => feedRows(input(over)).map((row) => row.type === "files" ? `files:${row.folder}:${String(row.entries.length)}`
  : row.type === "file" ? `${row.what}:${row.entry.id}` : row.type === "memory" ? `memory:${row.memory.id}` : row.type === "readers" ? `readers:${String(row.agents)}:${String(row.requests)}` : `agent:${row.credential}:${String(row.requests)}`)

test("a file is added when its content is as old as the file, changed otherwise", () => {
  assert.deepEqual(fileEvent(file("a", "/a.md", at(9))), { at: at(9), what: "added" })
  assert.deepEqual(fileEvent(file("a", "/a.md", at(9, 0, 20), at(9))), { at: at(9), what: "changed" })
})

test("files added to one folder within an hour of each other are one row; a change is its own row", () => {
  const rows = shape({ entries: [
    file("t1", "/support/transcripts/1.txt", at(8, 50)), file("t2", "/support/transcripts/2.txt", at(8, 20)), file("t3", "/support/transcripts/3.txt", at(7, 40)),
    file("old", "/support/transcripts/0.txt", at(5)), file("p", "/policies/returns.md", at(9), at(9)), file("edit", "/support/transcripts/9.txt", at(8, 0, 1), at(8, 30)),
  ] })
  assert.deepEqual(rows, ["added:p", "files:support/transcripts/:3", "changed:edit", "added:old"])
})

test("files of two folders in the same hour are two rows", () => {
  assert.deepEqual(shape({ entries: [file("a", "/x/a.md", at(9)), file("b", "/y/b.md", at(9, 1)), file("c", "/x/c.md", at(9, 2))] }), ["files:x/:2", "added:b"])
})

test("an agent's requests are one row per credential and day, with writes and failures counted", () => {
  const rows = feedRows(input({ requests: [
    request("k1", at(9)), request("k1", at(9, 5), 200, "PUT /v2/spaces/{id}/files/{path}"), request("k1", at(9, 8), 429), request("k1", at(9, 9), 500),
    request("k1", at(9, 10), 500, "PUT /v2/spaces/{id}/files/{path}"), request("k1", at(15, 0, 21)), request("k2", at(8)),
  ] }))
  assert.deepEqual(rows.map((row) => row.type === "agent" ? [row.credential, dayOf(row.at), row.requests, row.writes, row.failed, row.rateLimited] : row.type), [
    // One quiet agent a day is a row with its name, as before.
    ["k1", "2026-12-22", 5, 1, 1 + 1, 1], ["k2", "2026-12-22", 1, 0, 0, 0], ["k1", "2026-12-21", 1, 0, 0, 0],
  ])
  // The newest request dates the row.
  assert.equal(rows[0]?.at, at(9, 10))
})

const PUT = "PUT /v2/spaces/{id}/files/{path}"

test("agents that only read without an error are one row a day; who changed something or failed has a row of its own", () => {
  const rows = feedRows(input({ requests: [
    request("k1", at(9)), request("k2", at(9, 30)), request("k2", at(8)), request("k3", at(7)),
    request("writer", at(9, 5), 200, PUT), request("failing", at(9, 8), 500), request("limited", at(9, 9), 429),
    // The day before one agent alone was quiet: it keeps its name.
    request("k1", at(15, 0, 21)), request("writer", at(14, 0, 21), 200, PUT),
  ] }))
  assert.deepEqual(rows.map((row) => (row.type === "readers" ? ["readers", dayOf(row.at), row.agents, row.requests] : row.type === "agent" ? [row.credential, dayOf(row.at), row.requests] : row.type)), [
    ["readers", "2026-12-22", 3, 4], ["limited", "2026-12-22", 1], ["failing", "2026-12-22", 1], ["writer", "2026-12-22", 1],
    ["k1", "2026-12-21", 1], ["writer", "2026-12-21", 1],
  ])
  assert.equal(rows[0]?.at, at(9, 30), "the newest of their requests dates the row")
})

test("many quiet agents leave the room to what changed: new files and memories stay on the list", () => {
  const quiet = Array.from({ length: 30 }, (_, n) => request(`k${String(n)}`, at(10, n)))
  const rows = shape({ requests: quiet, entries: [file("a", "/a.md", at(9))], memories: [memory("m", at(8))] })
  assert.deepEqual(rows, ["readers:30:30", "added:a", "memory:m"])
})

test("a day the log was not read back to the start of: lower bounds today, no partial count of older reads", () => {
  const rows = feedRows(input({ requestsFrom: at(12, 0, 21), requests: [request("k1", at(9)), request("k2", at(13, 0, 21)), request("k3", at(13, 0, 21), 200, PUT)] }))
  assert.deepEqual(rows.map((row) => (row.type === "agent" ? [row.credential, row.whole] : row.type)), [["k1", true], ["k3", false]])
  assert.deepEqual(rows.map((row) => (row.type === "agent" ? row.counted : row.type)), [true, false], "a part of an older day has no number")
  const today = feedRows(input({ requestsFrom: at(8), requests: [request("k1", at(9)), request("k2", at(9, 1))] }))[0]
  assert.ok(today?.type === "readers")
  assert.equal(today.whole, false)
})

test("a request that names no Space counts only when its key can reach this one", () => {
  const reach = new Map([["elsewhere", ["sp_b"]], ["both", ["sp_a", "sp_b"]]])
  const failing = (key: string) => request(key, at(9), 500)
  assert.deepEqual(shape({ reach, requests: [failing("elsewhere"), failing("both"), failing("everywhere")] }).sort(), ["agent:both:1", "agent:everywhere:1"])
})

test("a row of the feed carries no token count", () => {
  const rows = feedRows(input({ requests: [request("k1", at(9))], entries: [file("a", "/a.md", at(8))], memories: [memory("m", at(7))] }))
  assert.equal(rows.length, 3)
  assert.doesNotMatch(JSON.stringify(rows.map((row) => (row.type === "agent" ? { ...row } : { type: row.type }))), /token|4812/u)
  for (const key of Object.keys(HOME_STRINGS.en)) if (key.startsWith("home.feed.")) assert.doesNotMatch(HOME_STRINGS.en[key as keyof typeof HOME_STRINGS.en], /token/iu, key)
})

test("requests of another Space, and a Member's feed, have no agent rows", () => {
  assert.deepEqual(shape({ requests: [{ ...request("k1", at(9)), space_id: "sp_b" } as RequestLog] }), [])
  assert.deepEqual(shape({ requests: undefined, entries: [file("a", "/a.md", at(9))] }), ["added:a"])
})

test("who changed a file is named only where the edition records it", () => {
  const entries = [file("a", "/a.md", at(8, 0, 20), at(9))]
  const cloud = feedRows(input({ entries }))[0]
  const local = feedRows(input({ entries, actors: new Map([["a", "Dana"]]) }))[0]
  assert.ok(cloud?.type === "file" && local?.type === "file")
  assert.equal(cloud.actor, undefined)
  assert.equal(local.actor, "Dana")
})

test("a memory row names its source and the value it replaced; the replaced value is not a row", () => {
  const rows = feedRows(input({
    entries: [file("e1", "/policies/returns.md", at(6))],
    memories: [memory("new", at(9), { supersedes: "old", entry_id: "e1" }), memory("chat", at(8), { origin: "conversation" }), memory("stale", at(7), { replaced_by: "x" }), memory("other", at(7), { space_id: "sp_b" })],
    superseded: [memory("old", at(5), { text: "30 days" })],
  })).filter((row) => row.type === "memory")
  assert.deepEqual(rows.map((row) => [row.memory.id, row.was, row.from]), [
    ["new", "30 days", { entryId: "e1", name: "returns.md" }], ["chat", undefined, "conversation"],
  ])
})

test("at most twelve rows, newest first", () => {
  const entries = Array.from({ length: 20 }, (_, n) => file(`f${String(n)}`, `/d${String(n)}/a.md`, at(1, n)))
  const rows = feedRows(input({ entries }))
  assert.equal(rows.length, 12)
  assert.equal(rows[0]?.key, "file:f19")
  assert.equal(feedRows(input({ entries, limit: 3 })).length, 3)
})

test("the visit line stands before the first row the person has seen; day headers where the day changes", () => {
  const entries = [file("a", "/a/a.md", at(9)), file("b", "/b/b.md", at(8)), file("c", "/c/c.md", at(17, 0, 21))]
  const kinds = (visit: string | undefined) => feedItems(input({ entries, visit })).map((item) => (item.type === "row" ? item.row.key : item.type === "day" ? item.day : "visit"))
  assert.deepEqual(kinds(at(8, 30)), ["2026-12-22", "file:a", "visit", "file:b", "2026-12-21", "file:c"])
  // Between two days: the line, then the header of the older day.
  assert.deepEqual(kinds(at(18, 0, 21)), ["2026-12-22", "file:a", "file:b", "visit", "2026-12-21", "file:c"])
  // Nothing new since the visit: the line is the first thing.
  assert.deepEqual(kinds(at(10))[0], "visit")
  // Everything is newer than the visit, or there was no visit before: no line.
  assert.ok(!kinds(at(1, 0, 20)).includes("visit"))
  assert.ok(!kinds(undefined).includes("visit"))
})

test("paths, folders and the states of a folded row", () => {
  assert.equal(folderOfPath("/support/transcripts/1.txt"), "support/transcripts/")
  assert.equal(folderOfPath("/a.md"), "/")
  assert.deepEqual(foldedStates([file("a", "/a", at(1)), file("b", "/b", at(1), at(1), "searchable"), file("c", "/c", at(1), at(1), "failed"), file("d", "/d", at(1), at(1), "readable")]), { ready: 1, processing: 2, failed: 1 })
})

test("dates are said in the person's language", () => {
  assert.match(dayText(at(9), NOW, "en"), /Dec/u)
  assert.match(dayText(at(9), NOW, "es"), /dic/u)
})

test("every text of Home exists in English, Chinese and Spanish, with the same placeholders", () => {
  assert.deepEqual(stringsProblems(HOME_STRINGS), [])
})
