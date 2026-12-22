// How many files a Space has: the server's summary counts a memory that was written as one like a file, and no file
// list shows it (`filesOnly` in `processing.ts`).
import assert from "node:assert/strict"
import { test } from "node:test"

import { filesOnly, type ProcessingSummary } from "./processing.ts"

const file = (id: string, state: "readable" | "searchable" | "indexed" | "failed") => ({ id, knowledge: { state } })
const summary = (counts: Partial<ProcessingSummary["counts"]>): ProcessingSummary =>
  ({ counts: { queued: 0, processing: 0, searchable: 0, ready: 0, failed: 0, ...counts }, merged: false, source: "space" })
const FILES = [file("a", "indexed"), file("b", "failed")]

test("two files and three memories are two files, whichever state the memories are in", () => {
  assert.deepEqual(filesOnly(summary({ ready: 3, searchable: 1, failed: 1 }), FILES, true).counts, { queued: 0, processing: 0, searchable: 0, ready: 1, failed: 1 })
  assert.equal(filesOnly(summary({ ready: 1 }), [], true).counts.ready, 0, "a Space with one memory has no files")
})

test("a file that just arrived stays counted, and a list that goes on takes nothing off", () => {
  assert.equal(filesOnly(summary({ ready: 1, failed: 1, queued: 1 }), FILES, true).counts.queued, 1)
  assert.equal(filesOnly(summary({ ready: 400 }), FILES, false).counts.ready, 400)
})
