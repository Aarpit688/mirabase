import { afterAll, beforeAll, expect, test } from "vitest"

import { createMemoryObjectStore } from "../object-store/index.js"
import { createApiKeyFixture, type ApiKeyFixture } from "../developer-api/api-key-test-support.js"
import { FILE_ENV } from "../developer-api/file-test-support.js"
import { runStarterDemo } from "./starter-demo.js"

// The demo against real routes and a real database, without a model: the first four steps run, the memory and answer
// steps say what to connect. With a model the same calls run; the starter's smoke test covers that path.

let fixture: ApiKeyFixture
let token: string

beforeAll(async () => {
  fixture = await createApiKeyFixture({ objectStore: createMemoryObjectStore(), engineEnv: FILE_ENV })
  await fixture.admin.query("UPDATE principals SET roles = ARRAY['tenant_admin'] WHERE id = 'principal-alice'")
  token = (await fixture.seedKey({ principalId: "principal-alice" })).token
}, 120_000)

afterAll(async () => { await fixture.close() })

test("write, edit, versions and diff, then the steps that need a model say so", async () => {
  const app = fixture.appWithEnv(FILE_ENV)
  const lines: string[] = []
  const viaApp = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url))
    return app.request(`${target.pathname}${target.search}`, init)
  }) as typeof fetch
  const run = (form: "compose" | "all-in-one" = "compose") => runStarterDemo({
    form,
    credentials: { api_url: "http://engine.test", api_key: token, tenant_id: "tenant-acme", space_id: "col_x", key_id: "key_x" },
    localUrl: "http://engine.test",
    modelConfigured: false,
    searchTimeoutMs: 1,
    write: (line) => lines.push(line),
    fetch: viaApp,
  })
  await run()
  const text = lines.join("\n")
  expect(text).toMatch(/1\. Write \/demo\/launch\.md\n {3}version ver_/u)
  expect(text).toContain("-We ship the Quokka release on Friday.")
  expect(text).toContain("+We ship the Quokka release on Monday.")
  // Search needs no language model. This fixture runs no worker, so the edit is found in the fresh-text buffer.
  expect(text).toMatch(/4\. Search: When do we ship the Quokka release\?\n {3}\/demo\/launch\.md @ ver_\S+ \(the edited version\)\n {3}"We ship the Quokka release on Monday\."/u)
  expect(text).toContain("5. Memories extracted from the file\n   skipped: no language model is connected")
  expect(text).toContain("503 answer_not_configured")
  // Nothing is faked: the demo ends by naming the command that connects a model.
  expect(lines.slice(-3).join("\n")).toContain("./scripts/setup-models.sh")
  expect(text).not.toContain("stand-in")
  // A rerun finds the same Space by its external id and adds versions to the same file.
  lines.length = 0
  await run("all-in-one")
  expect(lines.join("\n")).toMatch(/3\. History of \/demo\/launch\.md: 4 versions/u)
  expect(lines.join("\n")).toContain("same data volume")
  expect(lines.join("\n")).toContain("LLM_BASE_URL, LLM_MODEL and LLM_API_KEY set on docker run")
  expect(lines.join("\n")).not.toContain("setup-models.sh")
})

// An edit right after a write can meet the file still held by background processing: the API answers 409 space_busy
// with Retry-After, nothing written, and the request is to be sent again (docs/api.md). The demo did not, so a busy
// worker failed the quickstart.
const busy = (retryAfter: string) => new Response(
  JSON.stringify({ error: { code: "space_busy", message: "The Space is busy.", remediation: { action: "wait_and_retry" } } }),
  { status: 409, headers: { "content-type": "application/json", "retry-after": retryAfter } },
)

test("an edit that meets space_busy is sent again and the demo goes on", async () => {
  const app = fixture.appWithEnv(FILE_ENV)
  const lines: string[] = []
  let patches = 0
  const viaApp = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url))
    if (init?.method === "PATCH" && ++patches === 1) return busy("0")
    return app.request(`${target.pathname}${target.search}`, init)
  }) as typeof fetch
  await runStarterDemo({
    credentials: { api_url: "http://engine.test", api_key: token, tenant_id: "tenant-acme", space_id: "col_x", key_id: "key_x" },
    localUrl: "http://engine.test",
    modelConfigured: false,
    searchTimeoutMs: 1,
    write: (line) => lines.push(line),
    fetch: viaApp,
  })
  expect(patches).toBe(2)
  expect(lines.join("\n")).toContain("+We ship the Quokka release on Monday.")
})

test("a Space that stays busy still fails, after a bounded number of tries", async () => {
  const app = fixture.appWithEnv(FILE_ENV)
  let patches = 0
  const viaApp = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url))
    if (init?.method === "PATCH") {
      patches += 1
      return busy("0")
    }
    return app.request(`${target.pathname}${target.search}`, init)
  }) as typeof fetch
  await expect(runStarterDemo({
    credentials: { api_url: "http://engine.test", api_key: token, tenant_id: "tenant-acme", space_id: "col_x", key_id: "key_x" },
    localUrl: "http://engine.test",
    modelConfigured: false,
    searchTimeoutMs: 1,
    write: () => undefined,
    fetch: viaApp,
  })).rejects.toThrow(/409 space_busy/u)
  expect(patches).toBe(8)
})

test("with the stand-in model the demo says so before the first step and on the two steps it fakes", async () => {
  const app = fixture.appWithEnv(FILE_ENV)
  const lines: string[] = []
  const viaApp = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url))
    return app.request(`${target.pathname}${target.search}`, init)
  }) as typeof fetch
  await runStarterDemo({
    credentials: { api_url: "http://engine.test", api_key: token, tenant_id: "tenant-acme", space_id: "col_x", key_id: "key_x" },
    localUrl: "http://engine.test",
    // The notice does not depend on what the steps find; the stand-in counts as a configured model.
    modelConfigured: true,
    memoryTimeoutMs: 1,
    searchTimeoutMs: 1,
    standIn: true,
    write: (line) => lines.push(line),
    fetch: viaApp,
  })
  const firstStep = lines.findIndex((line) => line.startsWith("1. Write"))
  const note = lines.findIndex((line) => line.startsWith("Note: ") && line.includes("NOT a language model"))
  expect(note).toBeGreaterThan(-1)
  expect(note).toBeLessThan(firstStep)
  const text = lines.join("\n")
  expect(text).toContain("5. Memories extracted from the file (by the stand-in")
  expect(text).toContain("6. Answer (by the stand-in")
  // The note before the first step names the command; the note under a stand-in answer is in starter-demo-stand-in.test.ts.
  expect(lines.slice(note, firstStep).join("\n")).toContain("./scripts/setup-models.sh")
})
