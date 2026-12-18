import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

/**
 * Sealed copies of API key tokens, so that an administrator can show a key again (`POST /v2/api-keys/{id}/reveal`).
 *
 * A token is sealed with AES-256-GCM when the key is issued. The stored value is `nonce (12 bytes) || ciphertext ||
 * tag (16 bytes)`, next to the id of the ring key that sealed it (`kid`). The additional data binds the purpose, the
 * tenant, the key id and the kid, so a sealed value copied to another row, another tenant or another kid cannot be
 * opened.
 *
 * The ring comes from `MIRABASE_API_KEY_SEAL_KEYS` (`developer-api/config.ts`): the first entry seals, every entry
 * opens, so a ring key is retired by adding a new one in front and removing the old one once no live key uses it. The
 * key material stays inside this closure; it is never in `engine.env`.
 */

const NONCE_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const PURPOSE = "mirabase.api-key-token/1"

/** A ring key id: what is stored beside each sealed token. */
export const SEAL_KID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/u

export type ApiKeySealBinding = { readonly tenantId: string; readonly keyId: string }

export type SealedApiKeyToken = { readonly sealed: Buffer; readonly kid: string }

export type ApiKeySealRingKey = { readonly kid: string; readonly key: Buffer }

export type ApiKeySealRing = {
  /** The id of the ring key new tokens are sealed with. */
  readonly activeKid: string
  /** Whether a token sealed under `kid` can be opened by this ring. */
  readonly opens: (kid: string) => boolean
  readonly seal: (token: string, binding: ApiKeySealBinding) => SealedApiKeyToken
  /** Throws when the kid is unknown or the value does not authenticate. */
  readonly open: (sealed: SealedApiKeyToken, binding: ApiKeySealBinding) => string
}

function aad(binding: ApiKeySealBinding, kid: string): Buffer {
  return Buffer.from(JSON.stringify([PURPOSE, binding.tenantId, binding.keyId, kid]), "utf8")
}

export class ApiKeySealError extends Error {
  override readonly name = "ApiKeySealError"
}

/** `keys` in ring order: the first one seals. Each key is 32 bytes and each kid unique. */
export function createApiKeySealRing(keys: readonly ApiKeySealRingKey[]): ApiKeySealRing {
  const active = keys[0]
  if (active === undefined) throw new ApiKeySealError("an API key seal ring needs at least one key")
  const material = new Map<string, Buffer>()
  for (const { kid, key } of keys) {
    if (!SEAL_KID_PATTERN.test(kid)) throw new ApiKeySealError("an API key seal kid is 1 to 32 letters, digits, '-' or '_'")
    if (key.length !== KEY_BYTES) throw new ApiKeySealError("an API key seal key must be 32 bytes")
    if (material.has(kid)) throw new ApiKeySealError("API key seal kids must be unique")
    material.set(kid, Buffer.from(key))
  }
  const activeKey = material.get(active.kid)
  if (activeKey === undefined) throw new ApiKeySealError("the active API key seal key is missing")
  return {
    activeKid: active.kid,
    opens: (kid) => material.has(kid),
    seal(token, binding) {
      const nonce = randomBytes(NONCE_BYTES)
      const cipher = createCipheriv("aes-256-gcm", activeKey, nonce)
      cipher.setAAD(aad(binding, active.kid))
      const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()])
      return { sealed: Buffer.concat([nonce, body, cipher.getAuthTag()]), kid: active.kid }
    },
    open({ sealed, kid }, binding) {
      const key = material.get(kid)
      if (key === undefined) throw new ApiKeySealError("the API key seal key that sealed this token is not in the ring")
      if (sealed.length <= NONCE_BYTES + TAG_BYTES) throw new ApiKeySealError("a sealed API key token is too short")
      const nonce = sealed.subarray(0, NONCE_BYTES)
      const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES)
      const tag = sealed.subarray(sealed.length - TAG_BYTES)
      const decipher = createDecipheriv("aes-256-gcm", key, nonce)
      decipher.setAAD(aad(binding, kid))
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")
    },
  }
}
