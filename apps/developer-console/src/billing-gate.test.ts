import assert from "node:assert/strict"
import { beforeEach, test } from "node:test"

import { ApiError, type BillingBalance } from "./api.ts"
import { ASK_AGAIN_AFTER_MS, BILLING_FEATURE, forgetBillingRead, readBilling, tokenUsageAllowed } from "./billing-gate.ts"

// A deployment that does not sell tokens answers every `/v2/billing/*` with 404, and each probe lands in the account's
// request log. The console asks once per page load and, after a 404, not for a day.

const store = new Map<string, string>()
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => { store.clear() },
  },
})

beforeEach(() => { store.clear() })

const PREPAID: BillingBalance = {
  billing: "prepaid",
  plan: "free",
  tokens: 10,
  price_sheet: {
    version: "test",
    packs: [],
    signup_grant: { tokens: 0, valid_days: 90 },
    purchased_valid_days: 365,
    requests: [],
    model_work: [],
    storage: { free_bytes: 0, tokens_per_gib_day: 0 },
  },
}

function fakeApi(answer: () => Promise<BillingBalance>, features: readonly string[] = []) {
  const calls = { balance: 0, features: 0 }
  const api = {
    baseUrl: "https://api.mirabase.io",
    features: async () => {
      calls.features += 1
      return new Set(features)
    },
    billingBalance: async () => {
      calls.balance += 1
      return await answer()
    },
  }
  return { api, calls }
}

const notFound = () => Promise.reject(new ApiError(404, "not_found", "route not found"))

test("a deployment without billing: one balance read per page, none for a day after the 404", async () => {
  const now = 1_000_000
  const first = fakeApi(notFound)
  // The sidebar, the Usage header and the token section all ask; one request goes out.
  const reads = await Promise.all([readBilling(first.api, () => now), readBilling(first.api, () => now), readBilling(first.api, () => now)])
  assert.deepEqual(reads.map((read) => read.state), ["absent", "absent", "absent"])
  assert.equal(first.calls.balance, 1)
  assert.equal(tokenUsageAllowed(reads[0]!), false)

  // The next page load (a new Api) within the day: no balance request at all.
  const second = fakeApi(notFound)
  assert.equal((await readBilling(second.api, () => now + ASK_AGAIN_AFTER_MS - 1)).state, "absent")
  assert.equal(second.calls.balance, 0)

  // A day later the console asks again.
  const third = fakeApi(notFound)
  assert.equal((await readBilling(third.api, () => now + ASK_AGAIN_AFTER_MS)).state, "absent")
  assert.equal(third.calls.balance, 1)
})

test("an engine that lists billing in its feature list is asked at once, whatever the browser last learned", async () => {
  const now = 2_000_000
  await readBilling(fakeApi(notFound).api, () => now)
  const listed = fakeApi(async () => PREPAID, [BILLING_FEATURE])
  const read = await readBilling(listed.api, () => now + 1)
  assert.equal(read.state, "ok")
  assert.equal(listed.calls.balance, 1)
  assert.equal(tokenUsageAllowed(read), true)
  // The 404 is forgotten once the balance answers.
  const later = fakeApi(async () => PREPAID)
  assert.equal((await readBilling(later.api, () => now + 2)).state, "ok")
  assert.equal(later.calls.balance, 1)
})

test("a Member (403) is not remembered as a deployment without billing, and asks no token usage", async () => {
  const member = fakeApi(() => Promise.reject(new ApiError(403, "forbidden", "billing is for owners and admins")))
  const read = await readBilling(member.api)
  assert.equal(read.state, "denied")
  assert.equal(tokenUsageAllowed(read), false)
  assert.equal(store.size, 0)
})

test("a failed read is not kept: the next caller asks again, and the token section still tries", async () => {
  let fail = true
  const flaky = fakeApi(() => (fail ? Promise.reject(new ApiError(503, "service_unavailable", "try again")) : Promise.resolve(PREPAID)))
  const read = await readBilling(flaky.api)
  assert.equal(read.state, "failed")
  assert.equal(tokenUsageAllowed(read), true)
  fail = false
  assert.equal((await readBilling(flaky.api)).state, "ok")
  assert.equal(flaky.calls.balance, 2)
  assert.equal(store.size, 0)
})

test("another account on the same tab reads again: a Member's 403 does not hide Billing from the next Owner", async () => {
  let role: "member" | "owner" = "member"
  const tab = fakeApi(() => (role === "member"
    ? Promise.reject(new ApiError(403, "forbidden", "billing is for owners and admins"))
    : Promise.resolve(PREPAID)))
  assert.equal((await readBilling(tab.api)).state, "denied")
  assert.equal((await readBilling(tab.api)).state, "denied")
  assert.equal(tab.calls.balance, 1)
  // The Member signs out and an Owner signs in without a reload: the console drops the shared read.
  forgetBillingRead(tab.api)
  role = "owner"
  assert.equal((await readBilling(tab.api)).state, "ok")
  assert.equal(tab.calls.balance, 2)
})

test("a failed read that settles after the account changed does not drop the newer read", async () => {
  let release: (() => void) | undefined
  let first = true
  const tab = fakeApi(() => {
    if (!first) return Promise.resolve(PREPAID)
    first = false
    return new Promise<BillingBalance>((_, reject) => { release = () => { reject(new ApiError(503, "service_unavailable", "try again")) } })
  })
  const stale = readBilling(tab.api)
  await new Promise((resolve) => setImmediate(resolve))
  forgetBillingRead(tab.api)
  assert.equal((await readBilling(tab.api)).state, "ok")
  release?.()
  assert.equal((await stale).state, "failed")
  assert.equal((await readBilling(tab.api)).state, "ok")
  assert.equal(tab.calls.balance, 2)
})
