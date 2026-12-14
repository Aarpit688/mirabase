import { expect, test } from "vitest"

import { resolveEngineRoles } from "./runtime-role.js"
import { applyServiceContractHeaders, serviceAuthority, serviceDiscovery, serviceIdentity } from "./service-status.js"

test("discovery agrees with the health probes and HTTP contract headers", () => {
  const env = { MIRABASE_ROLE: "worker,ingest", MIRABASE_AUTHORITY_EPOCH: "  release-2  " }
  const roles = resolveEngineRoles(env)
  const identity = serviceIdentity(roles)
  const headers = new Headers()
  applyServiceContractHeaders(headers)

  expect(identity.roles).toEqual(["ingest", "worker"])
  expect(identity.version).toBe(headers.get("Mirabase-Service-Version"))
  expect(serviceAuthority(env).epoch).toBe("release-2")
  expect(serviceDiscovery(env, roles, 42)).toMatchObject({
    service: identity.name,
    service_version: identity.version,
    roles: identity.roles,
    authority: serviceAuthority(env),
    migration: { required: 42 },
    contract_version: headers.get("Mirabase-Contract-Version"),
    public_spec_sha256: headers.get("Mirabase-Spec-SHA256"),
  })
})

test("only discovery for the developer API advertises its spec and enabled features", () => {
  const env = { MIRABASE_DEVELOPER_API: "on", MIRABASE_KNOWLEDGE_MAP: "on" }
  const roles = resolveEngineRoles(env)
  const standard = serviceDiscovery(env, roles, 42)
  expect(standard).not.toHaveProperty("features")
  expect(standard).not.toHaveProperty("developer_spec_sha256")
  expect(serviceDiscovery(env, roles, 42, true)).toMatchObject({
    features: expect.arrayContaining(["knowledge_map"]),
    developer_spec_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  })
})
