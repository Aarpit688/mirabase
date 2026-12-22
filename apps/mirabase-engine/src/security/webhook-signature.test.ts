import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

import { signWebhookPayload, verifyWebhookSignature, WEBHOOK_SIGNATURE_TOLERANCE_SECONDS } from "./webhook-signature.js"

const SECRET = "whsec_unit"
const BODY = JSON.stringify({ kind: "cost_alert", text: "x" })
const T = 1_763_000_000

test("a fresh, untampered message verifies; the MAC covers the timestamp", () => {
  const header = signWebhookPayload(SECRET, T, BODY)
  expect(header).toMatch(/^t=1763000000,v1=[0-9a-f]{64}$/u)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T + 10 })).toBe(true)
  // Same signature, a different timestamp: the MAC no longer matches.
  expect(verifyWebhookSignature({ secret: SECRET, header: header.replace(`t=${T}`, `t=${T + 1}`), body: BODY, nowSeconds: T })).toBe(false)
})

test("tampered body, wrong secret and a replay outside the window are rejected", () => {
  const header = signWebhookPayload(SECRET, T, BODY)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: `${BODY} `, nowSeconds: T })).toBe(false)
  expect(verifyWebhookSignature({ secret: "whsec_other", header, body: BODY, nowSeconds: T })).toBe(false)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T + WEBHOOK_SIGNATURE_TOLERANCE_SECONDS })).toBe(true)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T + WEBHOOK_SIGNATURE_TOLERANCE_SECONDS + 1 })).toBe(false)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T - WEBHOOK_SIGNATURE_TOLERANCE_SECONDS - 1 })).toBe(false)
  expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T + 60, toleranceSeconds: 30 })).toBe(false)
})

test("malformed headers fail closed", () => {
  const good = signWebhookPayload(SECRET, T, BODY)
  const digest = good.split("v1=")[1] ?? ""
  for (const header of [
    "", "garbage", `v1=${digest}`, `t=${T}`, `t=abc,v1=${digest}`, `t=${T},v1=${digest.slice(0, 63)}`,
    `t=${T},v1=${digest.toUpperCase()}`, `t=${T},t=${T + 1},v1=${digest}`, `t=${T},v1=${digest}${",x".repeat(600)}`,
    `sha256=${digest}`,
  ]) {
    expect(verifyWebhookSignature({ secret: SECRET, header, body: BODY, nowSeconds: T }), header.slice(0, 40)).toBe(false)
  }
  expect(verifyWebhookSignature({ secret: SECRET, header: good, body: BODY, nowSeconds: Number.NaN })).toBe(false)
  expect(verifyWebhookSignature({ secret: SECRET, header: good, body: BODY, nowSeconds: T, toleranceSeconds: -1 })).toBe(false)
  // Rotation: any matching v1 among several is enough.
  expect(verifyWebhookSignature({ secret: SECRET, header: `t=${T},v1=${"0".repeat(64)},v1=${digest}`, body: BODY, nowSeconds: T })).toBe(true)
  expect(() => signWebhookPayload(SECRET, -1, BODY)).toThrow(RangeError)
})

test("an empty secret never verifies, even against a header signed with an empty key", () => {
  // What anyone can sign when the receiver's secret is unset.
  const forged = signWebhookPayload("", T, BODY)
  expect(verifyWebhookSignature({ secret: "", header: forged, body: BODY, nowSeconds: T })).toBe(false)
  expect(verifyWebhookSignature({ secret: SECRET, header: signWebhookPayload(SECRET, T, BODY), body: BODY, nowSeconds: T })).toBe(true)
})

test("shared webhook signature vectors", () => {
  const vectors = JSON.parse(
    readFileSync(new URL("../../../../sdk/test-vectors/webhooks/mirabase-signature.json", import.meta.url), "utf8"),
  ) as {
    defaults: { secret: string; body: string; nowSeconds: number; toleranceSeconds: number }
    cases: Array<{
      name: string
      header: string
      expected: boolean
      secret?: string
      body?: string
      nowSeconds?: number
      toleranceSeconds?: number
    }>
  }
  for (const c of vectors.cases) {
    const ok = verifyWebhookSignature({
      secret: c.secret ?? vectors.defaults.secret,
      header: c.header,
      body: c.body ?? vectors.defaults.body,
      nowSeconds: c.nowSeconds ?? vectors.defaults.nowSeconds,
      toleranceSeconds: c.toleranceSeconds ?? vectors.defaults.toleranceSeconds,
    })
    expect(ok, c.name).toBe(c.expected)
  }
})
