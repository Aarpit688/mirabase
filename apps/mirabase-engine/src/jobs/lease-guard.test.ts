import type { QueryResult, Transaction } from "@mirabase/database"
import { expect, test, vi } from "vitest"

import { assertActiveLease } from "../db/job-lease-guard.js"
import { TENANT_LIFECYCLE_WRITE_REJECTED_SQLSTATE } from "../db/tenant-lifecycle-fence.js"
import { assertActiveLease as assertWorkerLease } from "./lease-guard.js"
import { JobCancellationError, JobLeaseLostError, LeaseTokenSchema } from "./types.js"

const lease = {
  tenant: "tenant-a", id: "job-a", entryId: "entry-a", versionId: "version-a",
  leaseToken: LeaseTokenSchema.parse("00000000-0000-4000-8000-000000000001"),
}
const running = { status: "running", owns_lease: true, lease_active: true, cancel_requested: false }

function fixture() {
  const tx: Transaction = {
    async query<Row>(): Promise<QueryResult<Row>> { return { rows: [] } },
    async exec() { return [] },
  }
  return { tx, query: vi.spyOn(tx, "query") }
}

test("domain writes and workers use the same fence and lock tenant before job", async () => {
  expect(assertActiveLease).toBe(assertWorkerLease)
  const { tx, query } = fixture()
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [running] })
  await assertActiveLease(tx, lease)
  expect(query.mock.calls).toEqual([
    [expect.stringContaining("mirabase_guard_tenant_lifecycle_write"), [lease.tenant]],
    [expect.stringContaining("FOR UPDATE"), [lease.id, lease.leaseToken]],
  ])
})

test.each([
  [{ ...running, owns_lease: false }, JobLeaseLostError],
  [{ ...running, lease_active: false }, JobLeaseLostError],
  [{ ...running, status: "done" }, JobLeaseLostError],
  [{ ...running, cancel_requested: true }, JobCancellationError],
] as const)("workers recognize domain write failures for %j", async (state, error) => {
  const { tx, query } = fixture()
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [state] })
  await expect(assertActiveLease(tx, lease)).rejects.toBeInstanceOf(error)
})

test("a tenant being deleted loses the lease before the job row is locked", async () => {
  const { tx, query } = fixture()
  query.mockRejectedValueOnce({ code: TENANT_LIFECYCLE_WRITE_REJECTED_SQLSTATE })
  await expect(assertActiveLease(tx, lease)).rejects.toBeInstanceOf(JobLeaseLostError)
  expect(query).toHaveBeenCalledTimes(1)
})
