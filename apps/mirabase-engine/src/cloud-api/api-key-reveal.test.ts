import { expect, test } from "vitest"

import { API_KEY_SEAL_KEYS_ENV, DeveloperApiConfigurationError, resolveApiKeySealRing, WEBHOOK_SECRET_KEY_ENV } from "../developer-api/config.js"
import { createApiKeySealRing } from "../security/api-key-seal.js"
import { revealUnavailableReason } from "./api-key-reveal.js"

const KEY_A = Buffer.alloc(32, 1)
const KEY_B = Buffer.alloc(32, 2)
const ON = { MIRABASE_DEVELOPER_API: "on", MIRABASE_API_KEY: "ops" } as const

test("MIRABASE_API_KEY_SEAL_KEYS: unset or with the developer API off is no ring; a bad value fails at startup", () => {
  expect(resolveApiKeySealRing(ON)).toBeUndefined()
  expect(resolveApiKeySealRing({ [API_KEY_SEAL_KEYS_ENV]: `a:${KEY_A.toString("base64")}` })).toBeUndefined()
  const ring = resolveApiKeySealRing({ ...ON, [API_KEY_SEAL_KEYS_ENV]: ` b:${KEY_B.toString("base64url")} , a:${KEY_A.toString("base64")}` })
  expect(ring?.activeKid).toBe("b")
  expect(ring?.opens("a")).toBe(true)
  const bad = (value: string, extra: Readonly<Record<string, string>> = {}) =>
    () => resolveApiKeySealRing({ ...ON, ...extra, [API_KEY_SEAL_KEYS_ENV]: value })
  expect(bad(KEY_A.toString("base64"))).toThrow(DeveloperApiConfigurationError)
  expect(bad(`a:${Buffer.alloc(16).toString("base64")}`)).toThrow(/32-byte keys/u)
  expect(bad(`a b:${KEY_A.toString("base64")}`)).toThrow(/<kid>:<key>/u)
  expect(bad(`a:${KEY_A.toString("base64")},a:${KEY_B.toString("base64")}`)).toThrow(/repeat a kid/u)
  // One key never serves two purposes.
  expect(bad(`a:${KEY_A.toString("base64")}`, { [WEBHOOK_SECRET_KEY_ENV]: KEY_A.toString("base64") })).toThrow(/must not reuse/u)
  // The message names the variable, never the value.
  try {
    bad(`a:${KEY_A.toString("base64").slice(0, 20)}`)()
  } catch (error) {
    expect(String(error)).not.toContain(KEY_A.toString("base64").slice(0, 20))
  }
})

test("why a key cannot be shown again, in order", () => {
  const ring = createApiKeySealRing([{ kid: "a", key: KEY_A }])
  const live = { managed: false, live: true, sealKid: "a", optedOut: false }
  expect(revealUnavailableReason(live, ring)).toBeUndefined()
  expect(revealUnavailableReason({ ...live, managed: true }, ring)).toBe("managed")
  expect(revealUnavailableReason({ ...live, live: false }, ring)).toBe("not_live")
  expect(revealUnavailableReason(live, undefined)).toBe("not_configured")
  expect(revealUnavailableReason({ ...live, optedOut: true, sealKid: null }, ring)).toBe("opted_out")
  expect(revealUnavailableReason({ ...live, sealKid: null }, ring)).toBe("not_sealed")
  expect(revealUnavailableReason({ ...live, sealKid: "gone" }, ring)).toBe("seal_key_retired")
})
