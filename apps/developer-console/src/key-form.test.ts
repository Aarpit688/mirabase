// The rules of the "New API key" form: what it begins with, alone and from another key.
import assert from "node:assert/strict"
import { test } from "node:test"

import type { ApiKey, Space } from "./api.ts"
import { ACCESS_CAPABILITIES, accessOf, capabilitiesOf, changed, defaultExpiry, draftOf, toggled } from "./pages/agents/key-form.ts"

const spaces = [{ id: "col_1", name: "Docs" }, { id: "col_2", name: "Ops", is_default: true }] as Space[]
const now = new Date(2026, 11, 23, 12)
const key = (change: Partial<ApiKey>): ApiKey => ({ id: "key_1", name: "ci", prefix: "mb", capabilities: ["knowledge:read"], created_at: "", ...change })

test("alone, the form is for the Space in view and runs out in 90 days", () => {
  const draft = draftOf({ base: undefined, spaces, spaceId: "col_1", now })
  assert.deepEqual([draft.everySpace, draft.spaceIds, draft.access, draft.expiry], [false, ["col_1"], "write", "2027-03-23"])
  assert.deepEqual(draftOf({ base: undefined, spaces, spaceId: "gone", now }).spaceIds, ["col_2"])
  assert.equal(draftOf({ base: undefined, spaces: [], spaceId: undefined, now }).everySpace, true)
})

test("from a key: its settings, without the Spaces that are gone, and never with a date that has passed", () => {
  const draft = draftOf({ base: key({ allowed_space_ids: ["col_2", "col_9"], expires_at: "2026-12-24T00:00:00Z", reveal_unavailable: "opted_out" }), spaces, spaceId: "col_1", now })
  assert.deepEqual([draft.name, draft.spaceIds, draft.dropped, draft.everySpace], ["ci", ["col_2"], 1, false])
  assert.equal(draft.expiry, defaultExpiry(now))
  assert.equal(draft.onceOnly, true)
  assert.deepEqual(capabilitiesOf(draft), ["knowledge:read"])
  assert.equal(draft.access, "custom")
  assert.equal(draftOf({ base: key({}), spaces, spaceId: undefined, now }).expiry, "")
})

test("neither level in one click may manage Spaces", () => {
  for (const level of ["read", "write"] as const) {
    assert.equal(ACCESS_CAPABILITIES[level].includes("knowledge:manage"), false)
    assert.equal(accessOf(ACCESS_CAPABILITIES[level]), level)
  }
  assert.equal(ACCESS_CAPABILITIES.read.includes("knowledge:write"), false)
})

test("the form knows whether something would be lost", () => {
  const start = draftOf({ base: undefined, spaces, spaceId: "col_1", now })
  assert.equal(changed(start, start), false)
  assert.equal(changed({ ...start, access: "custom" }, start), true)
  assert.equal(changed({ ...start, spaceIds: ["col_2"] }, start), true)
  assert.deepEqual(toggled(["knowledge:write"], "knowledge:read"), ["knowledge:read", "knowledge:write"])
})
