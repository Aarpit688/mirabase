import { afterEach, beforeEach, expect, test, vi } from "vitest"

import type { Db, Transaction } from "@mirabase/database"
import { chargeSpaceUsage } from "../cloud-api/usage-counters.js"
import { useHostedPortsForTest, type HostedPorts } from "../hosted-seam/ports.js"
import { openSharedSchema, type SharedSchema } from "../testing/concurrency.js"
import { resolveDeveloperLimits, type DeveloperApiLimits } from "./config.js"

// Storage growth on a prepaid account: inside the write that adds stored bytes, the billing port is told the tenant and
// exactly how many bytes were added (`assertStorageGrowthCovered`), and may refuse. A refusal rolls the counter back.
// Nothing is asked for an empty write, for a plan that is not metered, or with prepaid tokens off.
//
// The open schema has no account rows, so every tenant reads as `standard`; here the plan expression is replaced so
// that one tenant is on the `free` plan.

const { FREE_TENANT } = vi.hoisted(() => ({ FREE_TENANT: "tenant-free" }))
const STANDARD_TENANT = "tenant-standard"

vi.mock("./plans.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./plans.js")>()
  return {
    ...actual,
    tenantPlanSql: (tenant: string) => `(CASE WHEN ${tenant}::text = '${FREE_TENANT}' THEN 'free' ELSE 'standard' END)`,
  }
})

const PREPAID: DeveloperApiLimits = { ...resolveDeveloperLimits({}), prepaidBilling: true }
const BILLING_OFF: DeveloperApiLimits = resolveDeveloperLimits({})

type GrowthCall = { readonly tx: Transaction; readonly tenant: string; readonly addedBytes: number }

let schema: SharedSchema
let db: Db
let calls: GrowthCall[]
let refuse: Error | undefined
let restorePorts: () => void

/** Ports whose only billing member that may be reached is `assertStorageGrowthCovered`; it records each call. */
function recordingPorts(): HostedPorts {
  const billing = new Proxy({} as HostedPorts["billing"], {
    get: (_target, name) => {
      if (name !== "assertStorageGrowthCovered") return () => { throw new Error(`billing.${String(name)} was not expected`) }
      return async (tx: Transaction, tenant: string, addedBytes: number) => {
        calls.push({ tx, tenant, addedBytes })
        if (refuse !== undefined) throw refuse
      }
    },
  })
  return new Proxy({ billing } as HostedPorts, { get: (target, name) => name === "billing" ? target.billing : undefined })
}

beforeEach(async () => {
  schema = await openSharedSchema()
  db = await schema.open()
  calls = []
  refuse = undefined
  restorePorts = useHostedPortsForTest(recordingPorts())
  for (const tenant of [FREE_TENANT, STANDARD_TENANT]) {
    await db.query("INSERT INTO collections (id, tenant, name) VALUES ($1, $2, 'growth')", [`space-${tenant}`, tenant])
  }
})

afterEach(async () => {
  restorePorts()
  await schema.dispose()
})

async function chargeStorage(limits: DeveloperApiLimits, tenantId: string, amount: number): Promise<Transaction> {
  let used: Transaction | undefined
  await db.transaction(async (tx) => {
    used = tx
    await chargeSpaceUsage(tx, limits, { tenantId, spaceId: `space-${tenantId}`, metric: "storage_bytes", amount })
  })
  return used!
}

async function storedBytes(tenantId: string): Promise<number | undefined> {
  const row = (await db.query<{ used: string | number }>(
    "SELECT used FROM api_usage_counters WHERE tenant = $1 AND metric = 'storage_bytes'",
    [tenantId],
  )).rows[0]
  return row === undefined ? undefined : Number(row.used)
}

test("a prepaid account's storage growth is reported to the port with the write's transaction, tenant and bytes", async () => {
  const tx = await chargeStorage(PREPAID, FREE_TENANT, 4_096)
  expect(calls).toHaveLength(1)
  expect(calls[0]!.tx).toBe(tx)
  expect(calls[0]!.tenant).toBe(FREE_TENANT)
  expect(calls[0]!.addedBytes).toBe(4_096)
  expect(await storedBytes(FREE_TENANT)).toBe(4_096)
})

test("a write that adds no bytes asks nothing, and a negative amount is refused before the port", async () => {
  await chargeStorage(PREPAID, FREE_TENANT, 0)
  await expect(chargeStorage(PREPAID, FREE_TENANT, -1)).rejects.toBeInstanceOf(RangeError)
  expect(calls).toEqual([])
})

test("a plan that is not metered asks nothing", async () => {
  await chargeStorage(PREPAID, STANDARD_TENANT, 4_096)
  expect(calls).toEqual([])
  expect(await storedBytes(STANDARD_TENANT)).toBe(4_096)
})

test("with prepaid tokens off, nothing is asked even on the free plan", async () => {
  restorePorts()
  restorePorts = useHostedPortsForTest(undefined)
  await chargeStorage(BILLING_OFF, FREE_TENANT, 4_096)
  expect(calls).toEqual([])
  expect(await storedBytes(FREE_TENANT)).toBe(4_096)
})

test("a refusal from the port rolls the counter back", async () => {
  await chargeStorage(PREPAID, FREE_TENANT, 1_000)
  refuse = Object.assign(new Error("storage is not covered"), { status: 402 })
  await expect(chargeStorage(PREPAID, FREE_TENANT, 2_000)).rejects.toBe(refuse)
  expect(calls.map((call) => call.addedBytes)).toEqual([1_000, 2_000])
  expect(await storedBytes(FREE_TENANT)).toBe(1_000)
})
