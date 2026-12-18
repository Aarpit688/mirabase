import assert from "node:assert/strict"
import { test } from "node:test"

import { REVOKE_AFTER_MS, saveFile } from "./download.ts"

test("saveFile clicks a download link and revokes its URL only after a delay, so slow browsers still get the file", () => {
  const created: string[] = []
  const revoked: string[] = []
  const clicked: { download: string; href: string }[] = []
  const timers: { run: () => void; ms: number }[] = []
  const originals = {
    URL: globalThis.URL, document: (globalThis as { document?: unknown }).document, setTimeout: globalThis.setTimeout,
  }
  const FakeURL = Object.assign(function FakeURL() {}, {
    createObjectURL: (blob: Blob) => { created.push(blob.type); return `blob:${created.length}` },
    revokeObjectURL: (url: string) => { revoked.push(url) },
  })
  Object.assign(globalThis, {
    URL: FakeURL,
    document: {
      body: { append: () => undefined },
      createElement: () => {
        const link = { download: "", href: "", click: () => { clicked.push({ download: link.download, href: link.href }) }, remove: () => undefined, style: {} }
        return link
      },
    },
    setTimeout: (run: () => void, ms: number) => { timers.push({ run, ms }); return 0 },
  })
  let revokedBeforeTimer: readonly string[] = []
  try {
    saveFile("usage.csv", "a,b\r\n1,2\r\n")
    revokedBeforeTimer = [...revoked]
    for (const timer of timers) timer.run()
  } finally {
    Object.assign(globalThis, originals)
  }
  assert.deepEqual(clicked, [{ download: "usage.csv", href: "blob:1" }])
  assert.deepEqual(created, ["text/csv;charset=utf-8"])
  assert.deepEqual(revokedBeforeTimer, [])
  assert.equal(timers.length, 1)
  assert.equal(timers[0]?.ms, REVOKE_AFTER_MS)
  assert.deepEqual(revoked, ["blob:1"])
})
