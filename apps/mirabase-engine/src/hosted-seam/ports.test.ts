import { expect, test } from "vitest"

import { hostedPorts, missingHostedPorts, useHostedPortsForTest, type HostedPorts } from "./ports.js"

// The port registry. Assertions read what is installed only through `useHostedPortsForTest`, so they hold whichever
// ports the build under test installs.

/** Every required port as a function; the billing group's members are the ones named in `billing`. */
function portsWith(billing: readonly string[]): unknown {
  const fn = (): Promise<void> => Promise.resolve()
  return {
    carriedUsageSql: () => "0",
    productEvents: { record: fn, answerSucceeded: fn, close: fn },
    shrinking: { run: fn, outside: fn },
    retention: {
      sweepProductEvents: fn, sweepConsoleLoginTraces: fn, sweepClosedAccounts: fn, sweepBilling: fn, billingSweepRunner: fn,
    },
    startWorkerServices: () => undefined,
    operatorEmailLogDelivery: () => false,
    billing: Object.fromEntries(billing.map((name) => [name, fn])),
  }
}

const BILLING = [
  "chargeWrites", "assertStorageGrowthCovered", "assertWriteBalance", "recordIndexedText", "assertKeyMayIssueKeys",
  "carryKeyLimitOnRotation", "readKeyTokenFigures", "assertModelRoom", "createModelCallGate",
]

test("a complete set of ports includes index metering", () => {
  expect(missingHostedPorts(portsWith(BILLING))).toEqual([])
  expect(missingHostedPorts(portsWith(BILLING.filter((name) => name !== "recordIndexedText")))).toEqual(["billing.recordIndexedText"])
})

test("ports swapped for a test are put back", () => {
  const before = hostedPorts()
  const swapped = portsWith(BILLING) as HostedPorts
  const restore = useHostedPortsForTest(swapped)
  expect(hostedPorts()).toBe(swapped)
  const restoreNone = useHostedPortsForTest(undefined)
  expect(hostedPorts()).toBeUndefined()
  restoreNone()
  expect(hostedPorts()).toBe(swapped)
  restore()
  expect(hostedPorts()).toBe(before)
})
