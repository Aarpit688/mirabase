import { expect, test } from "vitest"

import { createApiKeySealRing } from "./api-key-seal.js"

const KEY_A = Buffer.alloc(32, 1)
const KEY_B = Buffer.alloc(32, 2)
const BINDING = { tenantId: "tenant-acme", keyId: "key_1" }
const TOKEN = `mb_live_${"A".repeat(43)}`

test("a sealed token opens only with its tenant, key id and kid, and never contains the plaintext", () => {
  const ring = createApiKeySealRing([{ kid: "a", key: KEY_A }])
  const sealed = ring.seal(TOKEN, BINDING)
  expect(sealed.kid).toBe("a")
  expect(sealed.sealed.includes(Buffer.from(TOKEN))).toBe(false)
  expect(ring.open(sealed, BINDING)).toBe(TOKEN)
  expect(() => ring.open(sealed, { ...BINDING, keyId: "key_2" })).toThrow()
  expect(() => ring.open(sealed, { ...BINDING, tenantId: "tenant-beta" })).toThrow()
  // Two seals of one token differ: a fresh nonce each time.
  expect(ring.seal(TOKEN, BINDING).sealed.equals(sealed.sealed)).toBe(false)
  const tampered = Buffer.from(sealed.sealed)
  tampered[tampered.length - 1] = (tampered.at(-1) ?? 0) ^ 1
  expect(() => ring.open({ sealed: tampered, kid: "a" }, BINDING)).toThrow()
})

test("rotation of the ring: the first key seals, older keys still open, a removed key does not", () => {
  const old = createApiKeySealRing([{ kid: "a", key: KEY_A }])
  const sealedBefore = old.seal(TOKEN, BINDING)
  const rotated = createApiKeySealRing([{ kid: "b", key: KEY_B }, { kid: "a", key: KEY_A }])
  expect(rotated.activeKid).toBe("b")
  expect(rotated.opens("a")).toBe(true)
  expect(rotated.open(sealedBefore, BINDING)).toBe(TOKEN)
  expect(rotated.seal(TOKEN, BINDING).kid).toBe("b")
  // The kid is bound too: the same bytes under another kid's key do not open.
  expect(() => rotated.open({ ...sealedBefore, kid: "b" }, BINDING)).toThrow()
  const retired = createApiKeySealRing([{ kid: "b", key: KEY_B }])
  expect(retired.opens("a")).toBe(false)
  expect(() => retired.open(sealedBefore, BINDING)).toThrow(/not in the ring/u)
})
