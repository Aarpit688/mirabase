import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { describe, expect, test } from "vitest"

import { CONSOLE_ROUTE_PATHS, parseRecordParam, recordHref, routeOf } from "./console-links.js"

const CONSOLE = resolve(import.meta.dirname, "../../../developer-console/src")

describe("console links", () => {
  test("the record links are the literals the console's own tests pin", () => {
    expect(recordHref({ kind: "file", id: "ent_1" })).toBe("/files?select=file%3Aent_1")
    expect(recordHref({ kind: "memory", id: "mem_1" })).toBe("/memory?select=memory%3Amem_1")
    expect(parseRecordParam("memory:mem_1")).toEqual({ kind: "memory", id: "mem_1" })
    expect(parseRecordParam("other:x")).toBeUndefined()
    expect(parseRecordParam("file:")).toBeUndefined()
    expect(parseRecordParam(null)).toBeUndefined()
  })

  test("the console still has exactly these pages and these record links", () => {
    const routes = readFileSync(resolve(CONSOLE, "routes.ts"), "utf8")
    const paths = [...routes.matchAll(/path: "([^"]+)"/gu)].map((match) => match[1])
    expect(paths.toSorted()).toEqual([...CONSOLE_ROUTE_PATHS].toSorted())
    const tests = readFileSync(resolve(CONSOLE, "overview-model.test.ts"), "utf8")
    expect(tests).toContain(recordHref({ kind: "file", id: "ent_1" }))
    expect(tests).toContain(recordHref({ kind: "memory", id: "mem_1" }))
  })

  test("routeOf names real pages and sends anything else to the overview", () => {
    expect(routeOf("https://console.example/billing")).toBe("/billing")
    expect(routeOf("/files?select=file%3Aent_1")).toBe("/files")
    expect(routeOf("/nope")).toBe("/")
  })
})
