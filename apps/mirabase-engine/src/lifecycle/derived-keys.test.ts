import type { QueryResult, Transaction } from "@mirabase/database"
import { expect, test, vi } from "vitest"

import { snapshotKey, snapshotObjectId } from "../entries/snapshot-locators.js"
import { eraseEntrySuppressions, suppressionScopes } from "../memory/suppression-scopes.js"
import { consolidationCacheTenantMarker, distillWindowRepliesKey, summaryFingerprintKey } from "../processing-contracts/derived-keys.js"

test("purge can still locate existing stage outputs, including unregistered per-run snapshots", () => {
  expect(summaryFingerprintKey("ent_a")).toBe("summarize:fp:ent_a")
  expect(distillWindowRepliesKey("ent_a")).toBe("distill:windows:ent_a")
  expect(consolidationCacheTenantMarker("tenant-a")).toBe("@fe08fe668cb4596d")
  expect(snapshotKey("ver_a")).toBe("snapshots/ver_a.html")
  expect(snapshotObjectId("ver_a", "run_1")).toBe("snapshot-ver_a-run_1")
})

test("entry purge clears only its own suppression scope, retaining the shared private-agent rule", async () => {
  const tx: Transaction = {
    async query<Row>(): Promise<QueryResult<Row>> { return { rows: [] } },
    async exec() { return [] },
  }
  const query = vi.spyOn(tx, "query")
  const scopes = suppressionScopes({ id: "ent_a", collection_id: "sp_a", memory_scope: "agent:alice" })
  expect(scopes).toEqual({ shared: "space:sp_a:agent:alice", entry: "entry:ent_a" })
  await eraseEntrySuppressions(tx, "tenant-a", "ent_a")
  expect(query.mock.calls).toEqual([
    [expect.stringContaining("WHERE tenant = $1 AND scope = $2"), ["tenant-a", scopes.entry]],
  ])
})
