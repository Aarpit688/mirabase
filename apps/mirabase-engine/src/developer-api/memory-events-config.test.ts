import { expect, test } from "vitest"

import { DeveloperApiConfigurationError, memoryEventsEnabled, resolveDeveloperApiConfig } from "./config.js"

const DEVELOPER_ENV = { MIRABASE_DEVELOPER_API: "on", MIRABASE_API_KEY: "k".repeat(32) } as const

test("MIRABASE_DEVELOPER_MEMORY_EVENTS is off by default, on only as the literal with the developer API, and anything else fails at startup", () => {
  expect(memoryEventsEnabled(DEVELOPER_ENV)).toBe(false)
  expect(memoryEventsEnabled({ ...DEVELOPER_ENV, MIRABASE_DEVELOPER_MEMORY_EVENTS: " on " })).toBe(true)
  expect(memoryEventsEnabled({ MIRABASE_DEVELOPER_MEMORY_EVENTS: "on" })).toBe(false)
  expect(resolveDeveloperApiConfig({ ...DEVELOPER_ENV, MIRABASE_DEVELOPER_MEMORY_EVENTS: "off" })).toBeDefined()
  const resolve = () => resolveDeveloperApiConfig({ ...DEVELOPER_ENV, MIRABASE_DEVELOPER_MEMORY_EVENTS: "yes" })
  expect(resolve).toThrow(DeveloperApiConfigurationError)
  expect(resolve).toThrow("MIRABASE_DEVELOPER_MEMORY_EVENTS must be on or off")
  // Not read when the developer API is off.
  expect(resolveDeveloperApiConfig({ MIRABASE_DEVELOPER_MEMORY_EVENTS: "yes" })).toBeUndefined()
})
