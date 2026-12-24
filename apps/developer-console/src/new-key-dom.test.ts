// "New API key": what the form sends, the key shown once with its first call, a key that is replaced or started from,
// and a person who may not create keys.
import assert from "node:assert/strict"
import { after, before, beforeEach, test } from "node:test"

import { click, control, has, json, key as press, PAGE_PROPS, SPACE, startKit, text, type, until, type Kit } from "./pages/files/test-kit.ts"

const SESSION = { account_id: "a", tenant_id: "t", principal_id: "prn_me", role: "owner", providers: [], current_terms_version: "", terms_accepted: true, created_at: "" }
const TOKEN = "mb_live_secret_0123456789"
const OPS = { ...SPACE, id: "col_2", name: "Ops", is_default: false }
const OLD = {
  id: "key_1", name: "ci-docs-sync", prefix: "mb_live_ab", capabilities: ["knowledge:read"], allowed_space_ids: ["col_2", "col_gone"], metadata_scope: { team: ["eng"] },
  expires_at: "2026-12-24T00:00:00Z", created_at: "2026-10-01T00:00:00Z", principal_id: "prn_agent", created_by: "prn_me",
}
let kit: Kit
let NewKey: unknown
let copied: string[] = []
const said: string[] = []
const real = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug }
before(async () => {
  kit = await startKit("new-key")
  NewKey = (await kit.load<{ NewKey: unknown }>("/src/pages/agents/NewKey.tsx")).NewKey
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied.push(value) } } })
  for (const name of Object.keys(real) as (keyof typeof real)[]) console[name] = (...parts: unknown[]) => { said.push(parts.map(String).join(" ")); real[name](...parts) }
})
after(async () => { Object.assign(console, real); await kit.close() })
beforeEach(() => { copied = [] })

async function open(change: Record<string, unknown> = {}, { spaces = [SPACE, OPS] as unknown[], features = [] as string[], keys = [OLD] as unknown[], cut = false, fail = [] as string[] } = {}) {
  kit.reset("/agents?new=key")
  const calls = { issued: 0, closed: 0, opened: [] as unknown[] }
  const log: { rows: unknown[] } = { rows: [] }
  const engine = kit.engine({ routes: {
    "GET /v2/spaces": () => json({ data: spaces }),
    "GET /v2/api-keys": () => json({ data: keys, ...(cut ? { next_cursor: "more" } : {}) }),
    "GET /v2/request-logs": () => json({ data: log.rows }),
    "POST /v2/api-keys": (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      return json({ id: "key_new", name: body["name"], prefix: "mb", capabilities: body["grant_capabilities"], allowed_space_ids: body["allowed_space_ids"], metadata_scope: body["metadata_scope"], expires_at: body["expires_at"], created_at: "", token: TOKEN }, 201)
    },
  } })
  for (const route of fail) engine.routes[route] = 500
  const host = await kit.mount("en", NewKey, {
    ...PAGE_PROPS, features: new Set(features), api: engine.api, session: SESSION, spaceId: SPACE.id,
    onClose: () => { calls.closed += 1 }, onIssued: () => { calls.issued += 1 }, onOpenAgent: (what: unknown) => { calls.opened.push(what) }, ...change,
  })
  const sent = () => engine.bodies.find((item) => item.route === "POST /v2/api-keys")?.body as Record<string, unknown> | undefined
  const nameField = () => host.querySelector("input[maxlength]") as HTMLInputElement
  const box = (label: string) => [...host.querySelectorAll("label")].find((item) => item.textContent?.startsWith(label) === true)?.querySelector("input") as HTMLInputElement
  return { host, engine, calls, log, sent, nameField, box }
}

test("the form asks for a name, sends the Space in view and 90 days, then shows the key once with its first call", async () => {
  const { host, calls, log, sent, nameField } = await open()
  await until("the form", () => nameField() !== null)
  await click(control("Create key", host))
  assert.match(text(host), /Enter a name\./u)
  await until("the focus on what is missing", () => (document.activeElement as unknown) === nameField())
  assert.equal(sent(), undefined)
  await type(nameField(), "docs-importer")
  await press(nameField(), "Enter", { metaKey: true })
  await until("the key", () => text(host).includes(TOKEN))
  const body = sent()
  assert.deepEqual(body?.["grant_capabilities"], ["knowledge:read", "knowledge:answer", "knowledge:write", "memory:candidate"])
  assert.deepEqual([body?.["name"], body?.["actor_id"], body?.["allowed_space_ids"], body?.["revealable"]], ["docs-importer", "prn_me", ["col_1"], undefined])
  assert.equal(Math.round((Date.parse(String(body?.["expires_at"])) - Date.now()) / 86_400_000) >= 90, true)
  assert.equal(calls.issued, 1)
  assert.match(text(host), /Created·Reads and writes Docs·Expires /u)
  assert.match(text(host), /Copy the key now\. It is shown once\./u)
  assert.equal(calls.closed, 0, "the panel stays: it has the key")

  await click(control("Copy: API key", host))
  await click(control("Copy: Set the variable", host))
  assert.deepEqual(copied, [TOKEN, `export MIRABASE_API_KEY='${TOKEN}'`])
  const code = () => [...host.querySelectorAll('[data-step="2"] pre')].map((item) => item.textContent ?? "")
  assert.equal(code().length, 2)
  assert.ok(code().every((item) => item.includes("col_1") && !item.includes(TOKEN) && item.startsWith("curl")))
  await click(host.querySelector('[data-option="python"]') as Element)
  assert.ok(code().every((item) => item.includes('space="col_1"') && item.includes("# reads MIRABASE_API_KEY")))

  log.rows = [{ created_at: new Date().toISOString(), client: "curl" }]
  await until("the first request", () => /Connected\. First request/u.test(text(host)), 200)
  await click(control("Open agent", host))
  assert.deepEqual(calls.opened, [{ keyId: "key_new" }])
  await click(control("Done", host))
  assert.equal(calls.closed, 1)
  assert.equal(`${location.href}${JSON.stringify({ ...localStorage })}${JSON.stringify({ ...sessionStorage })}${said.join("")}`.includes(TOKEN), false)
})

test("replacing a key starts with its settings and leaves it alone", async () => {
  const { host, engine, sent, nameField } = await open({ replace: "key_1" })
  await until("the form", () => nameField()?.value === "ci-docs-sync")
  assert.match(text(host), /The old key works until you revoke it\./u)
  assert.match(text(host), /1 Space of that key could not be found here and is left out\./u)
  assert.match(text(host), /team/u)
  await click(control("Create key", host))
  await until("the key", () => text(host).includes(TOKEN))
  const body = sent()
  assert.deepEqual([body?.["actor_id"], body?.["allowed_space_ids"], body?.["grant_capabilities"], body?.["metadata_scope"]], ["prn_agent", ["col_2"], ["knowledge:read"], { team: ["eng"] }])
  assert.ok(Date.parse(String(body?.["expires_at"])) > Date.now(), "not the old date")
  assert.deepEqual(engine.requests.filter((request) => !request.startsWith("GET ")), ["POST /v2/api-keys"])
  assert.equal(host.querySelectorAll('[data-step="2"] pre').length, 1, "a key that only reads gets no call that writes")
})

test("starting from a key says that key stays; a key that is not there is said", async () => {
  const from = await open({ from: "key_1" })
  await until("the form", () => from.nameField()?.value === "ci-docs-sync")
  assert.match(text(from.host), /which stays as it is/u)
  const gone = await open({ replace: "key_9" })
  await until("the note", () => text(gone.host).includes("This key was not found."))
  assert.equal(gone.host.querySelector("section")?.getAttribute("data-replace"), "key_9")
  assert.equal(gone.nameField().value, "")
  const cut = await open({ replace: "key_9" }, { cut: true })
  await until("the note", () => cut.host.querySelector('[role="status"]') !== null)
  assert.doesNotMatch(text(cut.host), /was not found/u, "only a part of the keys was read")
})

test("a key that could not be read, and Spaces that could not, say why and can be tried again", async () => {
  const { host, engine, nameField } = await open({ replace: "key_1" }, { fail: ["GET /v2/api-keys", "GET /v2/spaces"] })
  await until("both reasons", () => host.querySelectorAll('[role="alert"]').length === 2)
  await type(nameField(), "typed meanwhile")
  engine.routes["GET /v2/spaces"] = () => json({ data: [SPACE, OPS] })
  await click([...host.querySelectorAll("fieldset button")].find((item) => item.textContent === "Retry") as Element)
  await until("the Spaces", () => text(host).includes("Ops"))
  assert.equal(nameField().value, "typed meanwhile")
  engine.routes["GET /v2/api-keys"] = () => json({ data: [OLD] })
  await click(control("Retry", host))
  await until("the key", () => nameField()?.value === "ci-docs-sync")
})

test("showing a key once is offered only where the deployment keeps copies", async () => {
  const without = await open()
  await until("the form", () => without.nameField() !== null)
  assert.equal(text(without.host).includes("Show this key only when it is issued"), false)
  const { host, box, sent, nameField } = await open({}, { features: ["key_reveal"] })
  await until("the form", () => nameField() !== null)
  await click(box("Show this key only when it is issued"))
  await type(nameField(), "once")
  await click(control("Create key", host))
  await until("the key", () => text(host).includes(TOKEN))
  assert.equal(sent()?.["revealable"], false)
})

test("a refusal keeps the form and what was typed", async () => {
  const { host, engine, nameField, calls } = await open()
  engine.routes["POST /v2/api-keys"] = 403
  await until("the form", () => nameField() !== null)
  await type(nameField(), "kept")
  await click(control("Create key", host))
  await until("the reason", () => host.querySelector('[role="alert"]') !== null)
  assert.equal(nameField().value, "kept")
  assert.equal(calls.issued, 0)
})

test("typed text is asked about before the panel closes", async () => {
  const { host, nameField } = await open()
  await until("the form", () => nameField() !== null)
  await type(nameField(), "half")
  await click(control("Close", host))
  await until("the question", () => has("Keep editing", host))
  assert.equal(nameField().value, "half")
})

test("a member is told who can create keys, and nothing is asked", async () => {
  const { host, engine } = await open({ session: { ...SESSION, role: "member" }, replace: "key_1" })
  assert.match(text(host), /An Owner or Admin can create API keys\./u)
  assert.equal(host.querySelector("form") === null, true)
  assert.deepEqual(engine.requests, [])
})
