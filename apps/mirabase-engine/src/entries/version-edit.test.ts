import { expect, test } from "vitest"
import { z } from "zod"

import { createEdit, editProvenance, versionEditOf, withLineChanges } from "./version-edit.js"
import { replayProvenance } from "./version-replay.js"

// Line counts are stored beside the edit record (`provenance.edit_lines`), not in it: the previous release parses
// `provenance.edit` strictly, so an unknown key there would make it drop the whole record during a rolling upgrade.

/** `provenance.edit` as the previous release reads it, before line counts: strict. */
const PREVIOUS_RELEASE_EDIT = z.object({
  kind: z.enum(["create", "patch", "rewrite"]),
  edits: z.number().int().nonnegative().optional(),
  bytes_changed: z.number().int().nonnegative().optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  previous_size_bytes: z.number().int().nonnegative().optional(),
}).strict()

test("the stored edit record is one the previous release still parses; the line counts sit beside it", () => {
  const patch = withLineChanges({ kind: "patch", edits: 2, bytes_changed: 9, size_bytes: 40, previous_size_bytes: 35 }, { added: 3, removed: 1 })
  const stored = editProvenance(patch)
  expect(stored).toEqual({
    edit: { kind: "patch", edits: 2, bytes_changed: 9, size_bytes: 40, previous_size_bytes: 35 },
    edit_lines: { added: 3, removed: 1 },
  })
  expect(PREVIOUS_RELEASE_EDIT.parse(stored.edit)).toEqual(stored.edit)
  // Read back, the record carries its counts again, as the API shows them.
  expect(versionEditOf(stored.edit, stored.edit_lines)).toEqual(patch)
})

test("a record without counts stores no edit_lines; counts that do not parse are left out, the record kept", () => {
  const created = createEdit(12)
  expect(editProvenance(created)).toEqual({ edit: created })
  expect(versionEditOf(created, undefined)).toEqual(created)
  for (const lines of [{ added: -1, removed: 0 }, { added: 1 }, { added: 1, removed: 2, more: 3 }, "3/1", null]) {
    expect(versionEditOf(created, lines), JSON.stringify(lines)).toEqual(created)
  }
  expect(versionEditOf({ kind: "moved" }, { added: 1, removed: 1 })).toBeUndefined()
})

test("a replayed version (a revert) does not inherit the counts of the version it copies", () => {
  const replayed = replayProvenance({ title: "plan.md", ...editProvenance(withLineChanges(createEdit(4), { added: 2, removed: 0 })) })
  expect(replayed).toEqual({ title: "plan.md" })
})
