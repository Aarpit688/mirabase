// A pasted API key does not get into an address: the filter fields keep its visible prefix only.
import assert from "node:assert/strict"
import { test } from "node:test"

import { activityPatch, readActivity } from "./pages/activity/address.ts"
import { pastedId } from "./shell/palette.ts"
import { cutKeys } from "./x/key-text.ts"

const KEY = "mb_live_a1b2c3d4e5f6g7h8-_x"

test("a key is cut to its first twelve characters, wherever it stands; other text stays", () => {
  assert.equal(cutKeys(KEY), "mb_live_a1b2")
  assert.equal(cutKeys(`Bearer ${KEY}, twice ${KEY}`), "Bearer mb_live_a1b2, twice mb_live_a1b2")
  assert.equal(cutKeys("mb_live_a1b2"), "mb_live_a1b2")
  assert.equal(cutKeys("req_0123456789abcdef /docs/mb.md"), "req_0123456789abcdef /docs/mb.md")
})

test("Activity neither writes a key into the address nor keeps one that came with it", () => {
  assert.equal(JSON.stringify(activityPatch({ q: KEY })).includes("c3d4"), false)
  assert.equal(JSON.stringify(readActivity(new URLSearchParams({ q: KEY }))).includes("c3d4"), false)
})

test("a key pasted into Search is looked up by its prefix", () => {
  assert.deepEqual(pastedId(KEY), { kind: "key", id: "mb_live_a1b2" })
})
