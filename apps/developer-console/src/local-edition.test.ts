import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { ApiError } from "./api.ts"
import { isCloudOnly, localFetch, localRequest, localRole, PROXY_PREFIX, readLocalPage, TOKEN_HEADER, type LocalPage } from "./edition/local-transport.ts"

// The local edition (`edition/local.tsx`): the console `mirabase web` serves. These pin how it reaches the engine.

const page: LocalPage = { apiUrl: "http://127.0.0.1:4010", token: "page-token" }

type Sent = { readonly url: string; readonly init: RequestInit | undefined }
function recorder(answer: () => Response = () => Response.json({ ok: true })): { readonly sent: Sent[]; readonly send: typeof fetch } {
  const sent: Sent[] = []
  return { sent, send: async (input, init) => { sent.push({ url: String(input), init }); return answer() } }
}

test("a request to the engine goes to the page's own server, with the page's token and without a key or a cookie", async () => {
  const { sent, send } = recorder()
  const fetchLocal = localFetch(page, send)
  await fetchLocal("http://127.0.0.1:4010/v2/spaces?limit=10", { headers: { authorization: "Bearer mb_secret", "content-type": "application/json" }, credentials: "include" })
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.url, `${PROXY_PREFIX}/v2/spaces?limit=10`)
  const headers = new Headers(sent[0]!.init?.headers)
  assert.equal(headers.get(TOKEN_HEADER), "page-token")
  assert.equal(headers.get("authorization"), null)
  assert.equal(headers.get("content-type"), "application/json")
  assert.equal(sent[0]!.init?.credentials, "omit")
})

test("operations only Mirabase Cloud serves are answered 404 here and never sent", async () => {
  const { sent, send } = recorder()
  const fetchLocal = localFetch(page, send)
  for (const path of ["/v2/auth/session", "/v2/billing/balance", "/v2/oauth/settings", "/v2/onboarding", "/v2/team/members?limit=5", "/v2/team"]) {
    assert.equal(isCloudOnly(path), true, path)
    const response = await fetchLocal(`${page.apiUrl}${path}`)
    assert.equal(response.status, 404, path)
    assert.equal(((await response.json()) as { error: { code: string } }).error.code, "not_found")
  }
  assert.equal(sent.length, 0)
  for (const path of ["/v2/whoami", "/v2/api-keys", "/v2/teams", "/v2/authors", "/v2/spaces/s/processing", "/.well-known/mirabase"]) assert.equal(isCloudOnly(path), false, path)
})

test("a request to any other address is refused before it is sent", async () => {
  const { sent, send } = recorder()
  const fetchLocal = localFetch(page, send)
  await assert.rejects(fetchLocal("https://api.mirabase.io/v2/whoami"), TypeError)
  await assert.rejects(fetchLocal("http://127.0.0.1:4010.evil.example/v2/whoami"), TypeError)
  assert.equal(sent.length, 0)
})

test("the serving process's own refusals reach the console in the console's error shape", async () => {
  const refused = (status: number) => () => new Response(JSON.stringify({ error: "The dashboard has no API key." }), { status, headers: { "content-type": "application/json; charset=utf-8" } })
  const noKey = await localFetch(page, recorder(refused(401)).send)(`${page.apiUrl}/v2/whoami`)
  assert.deepEqual(await noKey.json(), { error: { code: "local_key_missing", message: "The dashboard has no API key." } })
  const other = await localFetch(page, recorder(refused(502)).send)(`${page.apiUrl}/v2/whoami`)
  assert.equal(((await other.json()) as { error: { code: string } }).error.code, "local_console")
  // The engine's own errors already have the shape and pass unchanged.
  const engine = () => new Response(JSON.stringify({ error: { code: "forbidden", message: "no" } }), { status: 403, headers: { "content-type": "application/json" } })
  assert.deepEqual(await (await localFetch(page, recorder(engine).send)(`${page.apiUrl}/v2/queue`)).json(), { error: { code: "forbidden", message: "no" } })
})

test("the page's own routes carry the token; an error is the server's sentence", async () => {
  const { sent, send } = recorder(() => Response.json({ connected: true, base_url: "http://127.0.0.1:4010" }))
  assert.deepEqual(await localRequest(page, "/api/status", undefined, send), { connected: true, base_url: "http://127.0.0.1:4010" })
  assert.equal(new Headers(sent[0]!.init?.headers).get(TOKEN_HEADER), "page-token")
  assert.equal(sent[0]!.init?.method, "GET")
  const failing = recorder(() => new Response(JSON.stringify({ error: "role must be viewer, editor or editor_confirm" }), { status: 400 }))
  // The server's sentence stays in the message (for debugging); the error is an ApiError, so the page shows a translated
  // sentence chosen by status.
  await assert.rejects(localRequest(page, "/api/agent-keys", { role: "x" }, failing.send), (error: unknown) =>
    error instanceof ApiError && error.status === 400 && error.code === "local_error" && /role must be/u.test(error.message))
  const plain = recorder(() => new Response("bad gateway", { status: 502 }))
  await assert.rejects(localRequest(page, "/api/status", undefined, plain.send), { status: 502, code: "unexpected_response" })
  // The server is not running: a network failure, as the engine's own requests report it.
  const down: typeof fetch = async () => { throw new TypeError("Failed to fetch") }
  await assert.rejects(localRequest(page, "/api/status", undefined, down), { status: 0, code: "network_error" })
  assert.equal(failing.sent[0]!.init?.method, "POST")
})

test("the engine address and the token are read from the page; without them the page's own origin stands in", () => {
  const metas: Readonly<Record<string, string>> = { "mirabase-api-url": "http://127.0.0.1:4010/", "mirabase-dashboard-token": "abc" }
  const document = { querySelector: (selector: string) => {
    const name = /name="([^"]+)"/u.exec(selector)?.[1] ?? ""
    return name in metas ? { getAttribute: () => metas[name]! } : null
  } }
  assert.deepEqual(readLocalPage(document, "http://127.0.0.1:4011"), { apiUrl: "http://127.0.0.1:4010", token: "abc" })
  assert.deepEqual(readLocalPage(undefined, "http://127.0.0.1:4011"), { apiUrl: "http://127.0.0.1:4011", token: "" })
})

test("the local edition has no page of the account system, and names only pages the router has", () => {
  const source = readFileSync(new URL("./edition/local.tsx", import.meta.url), "utf8")
  const listed = /LOCAL_ROUTES[^=]*= new Set\(\[([^\]]+)\]\)/u.exec(source)?.[1] ?? ""
  const paths = [...listed.matchAll(/"([^"]+)"/gu)].map((match) => match[1])
  assert.deepEqual(paths, ["/", "/quickstart", "/files", "/knowledge", "/memory", "/context", "/keys", "/spaces", "/team", "/reviews", "/usage", "/connections", "/processing", "/logs"])
  for (const cloudOnly of ["/billing"]) assert.ok(!paths.includes(cloudOnly), cloudOnly)
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8")
  for (const path of paths) assert.ok(routes.includes(`path: "${path}"`), path)
  for (const hosted of ["Login", "Invite", "Terms", "Team", "Billing", "Connections", "Consent", "Onboarding", "turnstile", "signup"]) {
    assert.ok(!new RegExp(`from "[^"]*${hosted}[^"]*"`, "u").test(source), hosted)
  }
})

test("the role comes from the key: Owner only for an administrator's key that is not narrowed and may manage", () => {
  const admin = { roles: ["tenant_admin"] }
  const all = ["knowledge:read", "knowledge:write", "knowledge:manage"]
  assert.equal(localRole({ principal: admin, key: {}, effective_capabilities: all }), "owner")
  assert.equal(localRole({ principal: admin, effective_capabilities: all }), "owner")
  assert.equal(localRole({ principal: { roles: ["user", "tenant_admin"] }, key: {}, effective_capabilities: all }), "owner")
  assert.equal(localRole({ principal: { roles: ["agent"] }, key: {}, effective_capabilities: all }), "member")
  assert.equal(localRole({ principal: { roles: [] }, key: {}, effective_capabilities: all }), "member")
  // An engine that reports no roles is not assumed to have given an administrator's key.
  assert.equal(localRole({ principal: {}, key: {}, effective_capabilities: all }), "member")
  assert.equal(localRole({ principal: admin, key: { allowed_space_ids: ["col_1"] }, effective_capabilities: all }), "member")
  assert.equal(localRole({ principal: admin, key: { allowed_space_ids: [] }, effective_capabilities: all }), "member")
  assert.equal(localRole({ principal: admin, key: { metadata_scope: { customer: ["acme"] } }, effective_capabilities: all }), "member")
  // An administrator's key without knowledge:manage would be refused request logs and key issuing.
  assert.equal(localRole({ principal: admin, key: {}, effective_capabilities: ["knowledge:read", "knowledge:write"] }), "member")
  assert.equal(localRole({ principal: admin, key: {} }), "member")
})

test("the shared pages are drawn by the shell, so both editions have them; the hosted edition keeps only the account system's", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8")
  for (const page of ["Home", "Files", "Quickstart", "Knowledge", "Memory", "Usage"]) assert.match(app, new RegExp(`<${page} `, "u"), page)
  // Task records are a folder of Files: no page of their own, and the old address is a redirect.
  assert.doesNotMatch(app, /<Tasks /u)
  const routes = readFileSync(new URL("./routes.ts", import.meta.url), "utf8")
  assert.doesNotMatch(routes, /path: "\/tasks"/u)
  assert.match(routes, /from: "\/tasks"/u)
})

test("the files the local edition reaches include none of the account system", async () => {
  const { localFiles } = await import(new URL("../scripts/local-files.mjs", import.meta.url).href) as {
    localFiles: (root: string) => { files: string[]; tests: string[]; accountSystem: string[] }
  }
  const found = localFiles(new URL("..", import.meta.url).pathname)
  assert.deepEqual(found.accountSystem, [])
  for (const path of ["src/main.tsx", "src/App.tsx", "src/edition/local.tsx", "src/pages/Processing.tsx", "src/local-edition.test.ts", "package-lock.json"]) {
    assert.ok(found.files.includes(path), path)
  }
  assert.ok(!found.files.some((path) => path.startsWith("public/_") || path.endsWith("signin-art.webp")))
})
