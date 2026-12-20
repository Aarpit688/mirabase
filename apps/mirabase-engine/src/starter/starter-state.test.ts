import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, test } from "vitest"

import { starterApiUrl, starterBanner, starterForm, usesStandInModel } from "./starter-serve.js"
import { applySecrets, loadOrCreateSecrets, readCredentials, readSecrets, shellQuote, writeCredentials } from "./starter-state.js"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mirabase-starter-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("secrets are generated once, private, and read back unchanged", async () => {
  const first = await loadOrCreateSecrets(join(dir, "starter"))
  expect(first.created).toBe(true)
  expect(first.secrets.objectKeySecret).toMatch(/^[0-9a-f]{64}$/u)
  expect((await stat(join(dir, "starter", "secrets.json"))).mode & 0o777).toBe(0o600)
  const second = await loadOrCreateSecrets(join(dir, "starter"))
  expect(second).toEqual({ secrets: first.secrets, created: false })
})

test("a side command reads the secrets without creating them", async () => {
  expect(await readSecrets(join(dir, "starter"))).toBeUndefined()
  await expect(stat(join(dir, "starter"))).rejects.toThrow()
  const { secrets } = await loadOrCreateSecrets(join(dir, "starter"))
  expect(await readSecrets(join(dir, "starter"))).toEqual(secrets)
})

test("a damaged secrets file stops the start instead of being replaced", async () => {
  await loadOrCreateSecrets(dir)
  await writeFile(join(dir, "secrets.json"), "{\"operatorKey\": \"\"}")
  await expect(loadOrCreateSecrets(dir)).rejects.toThrow(/not a starter secrets file/u)
})

test("a variable the deployment sets wins over the generated secret", async () => {
  const { secrets } = await loadOrCreateSecrets(dir)
  const env: NodeJS.ProcessEnv = { MIRABASE_OBJECT_STORE_KEY_SECRET: "operator-managed", MIRABASE_API_KEY: " " }
  applySecrets(env, secrets)
  expect(env["MIRABASE_OBJECT_STORE_KEY_SECRET"]).toBe("operator-managed")
  expect(env["MIRABASE_API_KEY"]).toBe(secrets.operatorKey)
  expect(env["MIRABASE_ACCOUNT_MEMORY_KEY_SECRET"]).toBe(secrets.memoryKeySecret)
})

test("the seal ring is generated, added to a file written before it, and can be turned off", async () => {
  const { secrets } = await loadOrCreateSecrets(dir)
  expect(secrets.apiKeySealKeys).toMatch(/^k1:[A-Za-z0-9+/]{43}=$/u)
  // A file from an earlier starter: the ring is added, nothing else changes.
  const { apiKeySealKeys: _ring, ...older } = secrets
  await writeFile(join(dir, "secrets.json"), JSON.stringify(older))
  const upgraded = await loadOrCreateSecrets(dir)
  expect(upgraded.created).toBe(false)
  expect(upgraded.secrets).toMatchObject(older)
  expect(upgraded.secrets.apiKeySealKeys).toMatch(/^k1:/u)
  expect((await readSecrets(dir))?.apiKeySealKeys).toBe(upgraded.secrets.apiKeySealKeys)
  const filled: NodeJS.ProcessEnv = {}
  applySecrets(filled, upgraded.secrets)
  expect(filled["MIRABASE_API_KEY_SEAL_KEYS"]).toBe(upgraded.secrets.apiKeySealKeys)
  // Empty is the operator's "off", unlike the other secrets.
  const off: NodeJS.ProcessEnv = { MIRABASE_API_KEY_SEAL_KEYS: "" }
  applySecrets(off, upgraded.secrets)
  expect(off["MIRABASE_API_KEY_SEAL_KEYS"]).toBe("")
})

test("shellQuote keeps spaces, dollars and quotes literal in a POSIX shell", () => {
  expect(shellQuote("plain")).toBe("'plain'")
  expect(shellQuote("two words $HOME")).toBe("'two words $HOME'")
  expect(shellQuote("a'b $HOME")).toBe("'a'\\''b $HOME'")
  expect(shellQuote("it's Bob's")).toBe("'it'\\''s Bob'\\''s'")
  expect(shellQuote("")).toBe("''")
})

test("credentials round-trip and are private", async () => {
  expect(await readCredentials(dir)).toBeUndefined()
  const credentials = { api_url: "http://127.0.0.1:4010", api_key: "mb_live_x", tenant_id: "local", space_id: "col_1", key_id: "key_1" }
  await writeCredentials(dir, credentials)
  expect(await readCredentials(dir)).toEqual(credentials)
  expect((await stat(join(dir, "credentials.json"))).mode & 0o777).toBe(0o600)
  expect(JSON.parse(await readFile(join(dir, "credentials.json"), "utf8"))).toEqual(credentials)
})

test("the banner never prints the whole key: a prefix on the start that created it, and names the model mode", () => {
  const credentials = { api_url: "http://127.0.0.1:4010", api_key: ["mb_live", "secretsecretsecret"].join("_"), tenant_id: "local", space_id: "col_1", key_id: "key_1" }
  const lock = {} as never
  const env = { MIRABASE_PUBLIC_BASE_URL: "http://127.0.0.1:4010/" }
  expect(starterApiUrl(env)).toBe("http://127.0.0.1:4010")
  expect(starterApiUrl({ MIRABASE_PORT: "5000" })).toBe("http://127.0.0.1:5000")
  const first = starterBanner({ credentials, openedTenant: true, lock }, env)
  expect(first).toContain("mb_live_secr…")
  expect(first).not.toContain("mb_live_secretsecretsecret")
  expect(first).toContain("Answers:    no model")
  expect(first).toContain("Embeddings: not configured")
  expect(first).toContain("Not for real data")
  const later = starterBanner({ credentials, openedTenant: false, lock }, { ...env, LLM_BASE_URL: "http://stub:4414/v1", LLM_MODEL: "stub-answer" })
  expect(later).not.toContain("mb_live_secr")
  expect(later).toContain("NOT a language model")
  expect(later).toContain("./scripts/setup-models.sh")
  expect(usesStandInModel({ LLM_BASE_URL: "http://stub:4414/v1", LLM_MODEL: "stub-answer" })).toBe(true)
  expect(usesStandInModel({ LLM_BASE_URL: "https://api.example/v1", LLM_MODEL: "some-model" })).toBe(false)
  expect(usesStandInModel({ LLM_MODEL: "stub-answer" })).toBe(false)
  const bundled = { MIRABASE_EMBEDDING: "local", MIRABASE_EMBED_URL: "http://embeddings:8080/v1", MIRABASE_EMBED_MODEL: "qwen3-embedding-0.6b" }
  expect(starterBanner({ credentials, openedTenant: false, lock }, { ...env, ...bundled })).toContain("qwen3-embedding-0.6b, running on this machine")
  expect(starterBanner({ credentials, openedTenant: false, lock }, { ...env, MIRABASE_EMBEDDING: "hash" })).toContain("offline (hash)")
})

test("the banner names the commands of the form the starter runs in", () => {
  const credentials = { api_url: "http://127.0.0.1:4010", api_key: "mb_live_x", tenant_id: "local", space_id: "col_1", key_id: "key_1" }
  const lock = {} as never
  const compose = starterBanner({ credentials, openedTenant: false, lock }, {})
  expect(starterForm({})).toBe("compose")
  expect(compose).toContain("docker compose -f compose.quickstart.yml exec -T engine node dist/starter/main.js env")
  expect(compose).toContain("./scripts/setup-models.sh")
  expect(compose).not.toContain("docker exec <container>")

  const env = { MIRABASE_STARTER_FORM: "all-in-one" }
  expect(starterForm(env)).toBe("all-in-one")
  const allInOne = starterBanner({ credentials, openedTenant: false, lock }, env)
  expect(allInOne).toContain('eval "$(docker exec <container> /opt/mirabase/all-in-one/start.sh env)"')
  expect(allInOne).toContain("set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY on docker run")
  expect(allInOne).not.toContain("compose.quickstart.yml")
  expect(allInOne).not.toContain("setup-models.sh")
  expect(allInOne).toContain("docker exec <container> node /app/dist/starter/main.js demo")
  expect(allInOne).not.toContain("fixed database passwords")
  const standIn = starterBanner({ credentials, openedTenant: false, lock }, { ...env, LLM_BASE_URL: "http://stub:4414/v1", LLM_MODEL: "stub-answer" })
  expect(standIn).toContain("NOT a language model")
  expect(standIn).not.toContain("setup-models.sh")
})
