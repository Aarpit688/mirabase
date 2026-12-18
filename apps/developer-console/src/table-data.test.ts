import assert from "node:assert/strict"
import { test } from "node:test"

import { DELIMITED_MAX_CELLS, DELIMITED_MAX_COLUMNS, DELIMITED_MAX_ROWS, delimiterOf, parseDelimited } from "./table-data.ts"

test("parseDelimited: the first row is the header; quotes, doubled quotes and line breaks inside quotes are kept", () => {
  const table = parseDelimited('name,note\r\n"Smith, J.","said ""hi""\nthen left"\nLee,\n', ",")
  assert.deepEqual(table.header, ["name", "note"])
  assert.deepEqual(table.rows, [["Smith, J.", 'said "hi"\nthen left'], ["Lee", ""]])
  assert.equal(table.truncated, false)
})

test("parseDelimited: rows are cut or padded to the header's width; blank lines are skipped; tabs for TSV", () => {
  const table = parseDelimited("a\tb\n\n1\t2\t3\n4\n", "\t")
  assert.deepEqual(table.header, ["a", "b"])
  assert.deepEqual(table.rows, [["1", "2"], ["4", ""]])
})

test("parseDelimited: past the row limit only the first rows are kept, and it says so", () => {
  const source = ["n", ...Array.from({ length: DELIMITED_MAX_ROWS + 5 }, (_, index) => String(index))].join("\n")
  const table = parseDelimited(source, ",")
  assert.equal(table.rows.length, DELIMITED_MAX_ROWS)
  assert.equal(table.total, DELIMITED_MAX_ROWS + 5)
  assert.equal(table.truncated, true)
  assert.deepEqual(table.rows.at(-1), [String(DELIMITED_MAX_ROWS - 1)])
})

test("parseDelimited: an empty file has no header and no rows", () => {
  assert.deepEqual(parseDelimited("", ","), { header: [], rows: [], total: 0, columns: 0, truncated: false })
})

test("delimiterOf: tab for TSV by type or name, comma otherwise", () => {
  assert.equal(delimiterOf("text/tab-separated-values", "/a.txt"), "\t")
  assert.equal(delimiterOf("text/plain", "/a.TSV"), "\t")
  assert.equal(delimiterOf("text/csv", "/a.csv"), ",")
  assert.equal(delimiterOf("application/octet-stream", "/a.csv"), ",")
})

test("parseDelimited: a very wide header is cut to the column limit, and rows stop at the cell limit", () => {
  // 200,000 header cells then 2,000 one-cell rows: about 400 KB, under the text preview's size gate.
  const source = `${"a,".repeat(200_000)}a\n${"a\n".repeat(2_000)}`
  const table = parseDelimited(source, ",")
  assert.equal(table.header.length, DELIMITED_MAX_COLUMNS)
  assert.equal(table.columns, 200_001)
  assert.ok(table.rows.every((row) => row.length === DELIMITED_MAX_COLUMNS))
  assert.ok(table.rows.length * DELIMITED_MAX_COLUMNS <= DELIMITED_MAX_CELLS)
  assert.equal(table.rows.length, Math.floor(DELIMITED_MAX_CELLS / DELIMITED_MAX_COLUMNS))
  assert.equal(table.total, 2_000)
  assert.equal(table.truncated, true)
})
